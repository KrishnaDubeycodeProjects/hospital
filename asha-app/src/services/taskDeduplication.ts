/**
 * Pure domain logic for Subtask #5:
 *  - Deterministic task deduplication (`patientId + taskType`) across Today & Follow-Ups
 *  - Hierarchical grouping of allotted urban buildings (`Building -> Wing -> Floor -> Flat`)
 *  - Strict Completed-flat counting (`House Locked` / `Not Available` / `Follow-up Needed` never inflate completed counts)
 *  - `remainingAssignedTodayCount` calculation for the Bottom Navigation `today` badge
 */
import type { FamilyMember, FamilyUnit, FollowUpTask, VisitLog, VisitStatus } from '../types/storage';
import type { Broadcast } from '../api/broadcastApi';

export const todayLocalIso = (now: Date = new Date()): string => {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
};

export interface DeduplicatableTask {
  id: string;
  patientId?: string;
  taskType: string;
  isCompleted?: boolean;
  tone?: string;
  rank?: number;
}

const normalizeKeyPart = (val?: string | null): string =>
  (val || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9\u0900-\u097f]+/g, '_')
    .replace(/^_+|_+$/g, '');

/**
 * Normalizes a task type label so equivalent follow-ups from different sources
 * collapse onto the same `(patientId, taskType)` key.
 */
export function canonicalTaskType(rawType?: string | null): string {
  const norm = normalizeKeyPart(rawType);
  if (!norm) return 'general';
  if (norm.includes('anc') || norm.includes('pregnan') || norm.includes('delivery')) return 'anc';
  if (norm.includes('vaccin') || norm.includes('immun') || norm.includes('child')) return 'vaccine';
  if (norm.includes('ncd') || norm.includes('bp') || norm.includes('diabet') || norm.includes('hyper')) return 'ncd';
  if (norm.includes('refer')) return 'referral';
  return norm;
}

/**
 * Deterministically deduplicates tasks by `patientId + canonicalTaskType`.
 * Open tasks take precedence over completed ones; higher urgency (`red` / lower `rank`) wins ties.
 */
export function deduplicateTasks<T extends DeduplicatableTask>(items: T[]): T[] {
  const best = new Map<string, T>();
  const order: string[] = [];

  for (const item of items) {
    const pid = normalizeKeyPart(item.patientId);
    const key = pid ? `${pid}::${canonicalTaskType(item.taskType)}` : `id::${item.id}`;
    const prev = best.get(key);
    if (!prev) {
      best.set(key, item);
      order.push(key);
      continue;
    }

    const prevCompleted = Boolean(prev.isCompleted);
    const currCompleted = Boolean(item.isCompleted);
    if (prevCompleted && !currCompleted) {
      best.set(key, item);
      continue;
    }
    if (!prevCompleted && currCompleted) continue;

    const prevRank = prev.rank ?? (prev.tone === 'red' ? 0 : 10);
    const currRank = item.rank ?? (item.tone === 'red' ? 0 : 10);
    if (currRank < prevRank) {
      best.set(key, item);
    }
  }

  return order.map((k) => best.get(k)!);
}

export interface FlatUnitSummary {
  family: FamilyUnit;
  flatLabel: string;
  wingLabel: string;
  floorLabel: string;
  members: FamilyMember[];
  latestTodayLog?: VisitLog;
  completedToday: boolean;
}

export interface BuildingGroupSummary {
  buildingName: string;
  totalFlats: number;
  completedTodayFlats: number;
  completionPct: number;
  pregnantCount: number;
  childCount: number;
  ncdCount: number;
  isAllottedToday: boolean;
  allottedTitle?: string;
  broadcastId?: number;
  wings: string[];
  flats: FlatUnitSummary[];
}

export function flatKeyOfFamily(f: FamilyUnit): string {
  return f.id || `${normalizeKeyPart(f.buildingName)}::${normalizeKeyPart(f.wing)}::${normalizeKeyPart(f.flatUnitNumber || String(f.houseNumber))}`;
}

export function isBroadcastActiveForDate(b: Broadcast, dateIso: string): boolean {
  if (b.doneAt) return false;
  const start = b.startDate ? String(b.startDate).slice(0, 10) : null;
  const end = b.endDate ? String(b.endDate).slice(0, 10) : b.dueDate ? String(b.dueDate).slice(0, 10) : null;
  if (start && dateIso < start) return false;
  if (end && dateIso > end) return false;
  return true;
}

/**
 * Groups urban households (`buildingName` set) into Building -> Wing -> Floor -> Flat
 * and matches CHO active initiatives targeting each building today.
 * Only visit logs with `visitStatus === 'Completed'` on `todayDate` count toward `completedTodayFlats`.
 */
export function buildAllottedBuildings(
  families: FamilyUnit[],
  members: FamilyMember[],
  visitLogs: VisitLog[],
  broadcasts: Broadcast[],
  todayDate: string = todayLocalIso()
): BuildingGroupSummary[] {
  const membersByFam = new Map<string, FamilyMember[]>();
  for (const m of members) {
    const list = membersByFam.get(m.familyUnitId) || [];
    list.push(m);
    membersByFam.set(m.familyUnitId, list);
  }

  const latestTodayByFamily = new Map<string, VisitLog>();
  const completedTodayByFamily = new Set<string>();
  for (const log of visitLogs) {
    if (log.visitDate !== todayDate) continue;
    const key = log.familyUnitId || '';
    if (!key) continue;
    const prev = latestTodayByFamily.get(key);
    if (!prev || String(log.endTime) > String(prev.endTime)) {
      latestTodayByFamily.set(key, log);
    }
    if (log.visitStatus === 'Completed') {
      completedTodayByFamily.add(key);
    }
  }

  const allottedBuildingMap = new Map<string, Broadcast>();
  for (const b of broadcasts) {
    if (!isBroadcastActiveForDate(b, todayDate)) continue;
    for (const rawName of b.targetBuildings || []) {
      const k = rawName.trim().toLowerCase();
      if (k && !allottedBuildingMap.has(k)) {
        allottedBuildingMap.set(k, b);
      }
    }
  }

  const byBuilding = new Map<string, { display: string; families: FamilyUnit[] }>();
  for (const f of families) {
    const bName = (f.buildingName || '').trim();
    if (!bName) continue;
    const k = bName.toLowerCase();
    const bucket = byBuilding.get(k) || { display: bName, families: [] };
    bucket.families.push(f);
    byBuilding.set(k, bucket);
  }

  const groups: BuildingGroupSummary[] = [];
  for (const [bKey, { display, families: bFams }] of byBuilding.entries()) {
    const initiative = allottedBuildingMap.get(bKey);
    const wingsSet = new Set<string>();
    const flats: FlatUnitSummary[] = [];
    let completedTodayFlats = 0;
    let pregnantCount = 0;
    let childCount = 0;
    let ncdCount = 0;

    for (const f of bFams) {
      const fMembers = membersByFam.get(f.id) || [];
      const wingLabel = (f.wing || '').trim() || 'Main';
      const floorLabel = (f.floor || '').trim() || 'G';
      const flatLabel = (f.flatUnitNumber || '').trim() || String(f.houseNumber || f.sequentialNumber);
      wingsSet.add(wingLabel);

      const log = latestTodayByFamily.get(f.id);
      const completedToday = completedTodayByFamily.has(f.id);
      if (completedToday) completedTodayFlats++;

      pregnantCount += fMembers.filter((m) => m.isPregnant).length || (f.hasPregnancy ? 1 : 0);
      childCount += fMembers.filter((m) => m.isChild || (m.age != null && m.age <= 5)).length || (f.hasChild ? 1 : 0);
      ncdCount += fMembers.filter((m) => m.hasChronicCondition || m.isNcdPatient).length || (f.hasDisease ? 1 : 0);

      flats.push({
        family: f,
        flatLabel,
        wingLabel,
        floorLabel,
        members: fMembers,
        latestTodayLog: log,
        completedToday,
      });
    }

    flats.sort((a, b) => {
      const wCmp = a.wingLabel.localeCompare(b.wingLabel, undefined, { numeric: true });
      if (wCmp !== 0) return wCmp;
      const flCmp = a.floorLabel.localeCompare(b.floorLabel, undefined, { numeric: true });
      if (flCmp !== 0) return flCmp;
      return a.flatLabel.localeCompare(b.flatLabel, undefined, { numeric: true });
    });

    const totalFlats = flats.length;
    groups.push({
      buildingName: display,
      totalFlats,
      completedTodayFlats,
      completionPct: totalFlats > 0 ? Math.round((completedTodayFlats / totalFlats) * 100) : 0,
      pregnantCount,
      childCount,
      ncdCount,
      isAllottedToday: Boolean(initiative),
      allottedTitle: initiative?.title,
      broadcastId: initiative?.id,
      wings: Array.from(wingsSet).sort((a, b) => a.localeCompare(b, undefined, { numeric: true })),
      flats,
    });
  }

  return groups.sort((a, b) => {
    if (a.isAllottedToday !== b.isAllottedToday) return a.isAllottedToday ? -1 : 1;
    return a.buildingName.localeCompare(b.buildingName);
  });
}

/**
 * Binds the Bottom Navigation `today` badge to remaining work today:
 * - Remaining flats in Today's Allotted Buildings (if any allotted initiatives target buildings today), OR all remaining urban flats if no specific CHO initiative
 * - Plus open deduplicated follow-up / priority tasks assigned today.
 */
export function countRemainingAssignedToday(params: {
  families: FamilyUnit[];
  members: FamilyMember[];
  followUps: FollowUpTask[];
  visitLogs: VisitLog[];
  broadcasts?: Broadcast[];
  todayDate?: string;
}): number {
  const todayDate = params.todayDate || todayLocalIso();
  const buildings = buildAllottedBuildings(
    params.families,
    params.members,
    params.visitLogs,
    params.broadcasts || [],
    todayDate
  );

  const allotted = buildings.filter((b) => b.isAllottedToday);
  const remainingFlats = allotted.reduce(
    (sum, b) => sum + Math.max(0, b.totalFlats - b.completedTodayFlats),
    0
  );

  const openFollowUps = deduplicateTasks(
    params.followUps
      .filter((f) => !f.isCompleted)
      .map((f) => ({
        id: f.id,
        patientId: f.familyMemberId || f.familyUnitId,
        taskType: f.taskType,
        isCompleted: f.isCompleted,
        tone: f.urgencyDays?.includes('2') ? ('red' as const) : ('amber' as const),
      }))
  ).length;

  return remainingFlats + openFollowUps;
}
