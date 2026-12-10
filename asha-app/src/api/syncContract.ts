/**
 * Sync contract v2 — pure payload building and acknowledgement handling.
 *
 * Every record sent to POST /api/sync/upload carries:
 *   - outboxId   : the local outbox item id (echoed back by the server)
 *   - clientUuid : the entity's local UUID (bound server-side to client_uuid / offline_id)
 *   - references by client UUID (familyClientUuid / memberClientUuid) plus legacy hints
 *     (familySequentialNumber, memberName) so pre-v2 server rows can be adopted.
 * The server answers with one { outboxId, clientUuid, entity, serverId, status, reason,
 * retryable } result per record. No local id is ever coerced to a number or defaulted to 1.
 */
import {
  FamilyUnit,
  FamilyMember,
  FollowUpTask,
  ChildVaccinationRecord,
  LocationEvidence,
  OutboxItem,
} from '../types/storage';
import { parseAffirmative, toIsoDate } from '../services/maternalMath';

export interface NormalizedLocationEvidence extends LocationEvidence {
  evidenceNonce?: string;
  operationTimestamp?: string;
  captureType?: LocationEvidence['captureType'];
}

export function normalizeLocationEvidence(
  ev: any,
  fallbackGeo?: any,
  fallbackCapturedAt?: string
): NormalizedLocationEvidence | undefined {
  const src = ev && typeof ev === 'object' ? ev : fallbackGeo && typeof fallbackGeo === 'object' ? fallbackGeo : null;
  if (!src) return undefined;
  const lat = Number(src.latitude);
  const lon = Number(src.longitude);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return undefined;

  const rawAcc = src.accuracy ?? src.locationAccuracy ?? fallbackGeo?.accuracy;
  const acc = rawAcc != null && Number.isFinite(Number(rawAcc)) ? Number(rawAcc) : undefined;
  const capturedAtRaw = src.capturedAt ?? src.locationCapturedAt ?? fallbackGeo?.capturedAt ?? fallbackCapturedAt;
  const capturedAt =
    typeof capturedAtRaw === 'string' && capturedAtRaw.trim()
      ? capturedAtRaw.trim()
      : new Date().toISOString();

  return {
    latitude: lat,
    longitude: lon,
    ...(acc != null ? { accuracy: acc } : {}),
    capturedAt,
    ...(src.provider ? { provider: String(src.provider) } : {}),
    ...(src.mocked != null ? { mocked: Boolean(src.mocked) } : {}),
    ...(src.distanceMeters != null && Number.isFinite(Number(src.distanceMeters))
      ? { distanceMeters: Number(src.distanceMeters) }
      : {}),
    ...(src.withinRadius != null ? { withinRadius: Boolean(src.withinRadius) } : {}),
    ...(typeof src.evidenceNonce === 'string' && src.evidenceNonce.trim()
      ? { evidenceNonce: src.evidenceNonce.trim() }
      : {}),
    ...(typeof src.operationTimestamp === 'string' && src.operationTimestamp.trim()
      ? { operationTimestamp: src.operationTimestamp.trim() }
      : {}),
    ...(typeof src.captureType === 'string' &&
    (src.captureType.trim() === 'BASELINE_CAPTURE' || src.captureType.trim() === 'PROXIMITY_VERIFIED')
      ? { captureType: src.captureType.trim() as LocationEvidence['captureType'] }
      : {}),
  };
}

export const MAX_RETRYABLE_ATTEMPTS = 5;
export const MAX_UPLOAD_CHUNK_SIZE = 50;

export interface UploadBody {
  contractVersion: 2;
  buildings: Record<string, any>[];
  families: Record<string, any>[];
  members: Record<string, any>[];
  surveys: Record<string, any>[];
  followUps: Record<string, any>[];
  meetings: Record<string, any>[];
  visitLogs: Record<string, any>[];
  deletedFamilies: Record<string, any>[];
  deletedMembers: Record<string, any>[];
  deletionEvidences: Record<string, any>[];
}

export interface BuiltUpload {
  body: UploadBody;
  /** Outbox ids included in `body` (expect one server result each). */
  uploadedIds: string[];
  /** Superseded outbox ids keyed by their representative outbox id in `uploadedIds`. */
  coalescedIds: Record<string, string[]>;
  /** SEND_TO_ANM items, dispatched through their own endpoint. */
  anmSends: OutboxItem[];
  /** CHO sector approvals, sent to POST /api/asha/referrals/{id}/approve. */
  choApprovals: OutboxItem[];
  /** Obsolete/unknown actions that can never be uploaded. */
  unsupportedIds: string[];
}

export interface BuiltUploadChunks {
  chunks: BuiltUpload[];
  anmSends: OutboxItem[];
  choApprovals: OutboxItem[];
  unsupportedIds: string[];
}

export interface LocalLedger {
  families: FamilyUnit[];
  members: FamilyMember[];
  followUps: FollowUpTask[];
  vaccinations: ChildVaccinationRecord[];
}

export interface SyncRecordResult {
  outboxId: string | null;
  clientUuid: string | null;
  entity: string;
  serverId: number | null;
  status: 'ACCEPTED' | 'REJECTED';
  reason: string | null;
  retryable: boolean;
}

export type OutboxOutcome =
  | { id: string; outcome: 'SYNCED' }
  | { id: string; outcome: 'RETRY'; error?: string }
  | { id: string; outcome: 'FAILED'; error: string };

const today = () => new Date().toISOString().split('T')[0];

/** Normalizes the survey's pregnancy answer to a boolean (हाँ / होय / true → true). */
function normalizeAnswers(answers: Record<string, any> | undefined): Record<string, any> {
  const out = { ...(answers || {}) };
  if ('isPregnant' in out) {
    const v = parseAffirmative(out.isPregnant);
    if (v !== null) out.isPregnant = v;
  }
  return out;
}

function getCoalesceKey(item: OutboxItem): string | null {
  const p = item.payload || {};
  switch (item.action) {
    case 'CREATE_BUILDING':
      return p.id != null ? `building:${p.id}` : null;
    case 'CREATE_FAMILY':
    case 'UPDATE_FAMILY':
      return p.id != null ? `family:${p.id}` : null;
    case 'DELETE_FAMILY':
      return p.id != null ? `delete-family:${p.id}` : null;
    case 'ADD_MEMBER':
    case 'UPDATE_PREGNANCY_CARE' as any:
      return p.id != null ? `member:${p.id}` : null;
    case 'DELETE_MEMBER':
      return p.id != null ? `delete-member:${p.id}` : null;
    case 'SAVE_MEETING':
      return p.id != null ? `meeting:${p.id}` : null;
    case 'COMPLETE_FOLLOWUP': {
      const taskKey = p.offlineId || p.taskId;
      return taskKey != null ? `followup:${taskKey}` : null;
    }
    case 'UPDATE_CHILD_VACCINE':
      return p.childMemberId != null && p.vaccineName != null
        ? `vaccine:${p.childMemberId}:${p.vaccineName}`
        : null;
    default:
      // Never coalesce distinct SUBMIT_SURVEY or LOG_VISIT items.
      return null;
  }
}

/**
 * Coalesces redundant pending upserts (keeping the latest upsert or trailing delete)
 * while mapping each representative outbox id to the superseded ids it covers.
 */
export function coalesceOutboxItems(pending: OutboxItem[]): {
  activeItems: OutboxItem[];
  coalescedIds: Record<string, string[]>;
} {
  const lastIndexForKey = new Map<string, number>();
  const keys = pending.map((item, idx) => {
    const key = getCoalesceKey(item);
    if (key) lastIndexForKey.set(key, idx);
    return key;
  });

  const supersededByKey = new Map<string, string[]>();
  const activeItems: OutboxItem[] = [];
  const coalescedIds: Record<string, string[]> = {};

  pending.forEach((item, idx) => {
    const key = keys[idx];
    if (!key) {
      activeItems.push(item);
      return;
    }
    if (idx < lastIndexForKey.get(key)!) {
      const list = supersededByKey.get(key) || [];
      list.push(item.id);
      supersededByKey.set(key, list);
    } else {
      activeItems.push(item);
      const list = supersededByKey.get(key);
      if (list && list.length > 0) {
        coalescedIds[item.id] = list;
      }
    }
  });

  return { activeItems, coalescedIds };
}

function dependencyRank(action: OutboxItem['action']): number {
  switch (action) {
    case 'CREATE_BUILDING':
      return -1;
    case 'CREATE_FAMILY':
    case 'UPDATE_FAMILY':
      return 0;
    case 'ADD_MEMBER':
    case 'UPDATE_PREGNANCY_CARE' as any:
      return 1;
    case 'SUBMIT_SURVEY':
    case 'UPDATE_CHILD_VACCINE':
    case 'COMPLETE_FOLLOWUP':
    case 'CREATE_REFERRAL':
    case 'APPROVE_REFERRAL':
    case 'SAVE_MEETING':
    case 'LOG_VISIT':
      return 2;
    case 'DELETE_MEMBER':
      return 3;
    case 'DELETE_FAMILY':
      return 4;
    default:
      return 5;
  }
}

export function buildUploadPayload(pending: OutboxItem[], ledger: LocalLedger): BuiltUpload {
  const { activeItems, coalescedIds } = coalesceOutboxItems(pending);
  const famById = new Map(ledger.families.map((f) => [f.id, f]));
  const memById = new Map(ledger.members.map((m) => [m.id, m]));
  const taskById = new Map(ledger.followUps.map((t) => [t.id, t]));
  const vaxByChild = new Map(ledger.vaccinations.map((v) => [v.childMemberId, v]));
  const famSeq = (familyId?: string) =>
    familyId && famById.get(familyId)?.sequentialNumber != null ? famById.get(familyId)!.sequentialNumber : undefined;
  const famServerId = (familyId?: string) =>
    familyId && famById.get(familyId)?.serverId != null ? famById.get(familyId)!.serverId : undefined;

  const body: UploadBody = {
    contractVersion: 2,
    buildings: [],
    families: [],
    members: [],
    surveys: [],
    followUps: [],
    meetings: [],
    visitLogs: [],
    deletedFamilies: [],
    deletedMembers: [],
    deletionEvidences: [],
  };
  const uploadedIds: string[] = [];
  const anmSends: OutboxItem[] = [];
  const choApprovals: OutboxItem[] = [];
  const unsupportedIds: string[] = [];

  for (const item of activeItems) {
    const p = item.payload || {};
    const base = { outboxId: item.id };

    switch (item.action) {
      case 'CREATE_BUILDING': {
        const loc = p.location || {};
        body.buildings.push({
          ...base,
          clientUuid: p.id,
          areaName: p.areaName || '',
          clusterType: p.clusterType || 'BUILDING',
          clusterName: p.clusterName || p.buildingName || '',
          buildingName: p.buildingName || p.clusterName || '',
          wing: p.wing || null,
          latitude: loc.latitude ?? p.latitude ?? null,
          longitude: loc.longitude ?? p.longitude ?? null,
          locationAccuracy: loc.accuracy ?? p.locationAccuracy ?? null,
          locationCapturedAt: loc.capturedAt ?? p.locationCapturedAt ?? null,
          locationProvider: loc.provider ?? p.locationProvider ?? null,
          locationMocked: loc.mocked ?? p.locationMocked ?? false,
        });
        uploadedIds.push(item.id);
        break;
      }
      case 'CREATE_FAMILY':
      case 'UPDATE_FAMILY': {
        const days = p.visitIntervalDays || (p.status === '7days' ? 7 : p.status === '15days' ? 15 : p.status === '30days' ? 30 : null);
        const famLoc = p.location || {};
        const bldgLoc = p.buildingLocation || {};
        const normalizedFamEv = normalizeLocationEvidence(
          p.locationEvidence,
          {
            latitude: famLoc.latitude ?? p.latitude,
            longitude: famLoc.longitude ?? p.longitude,
            accuracy: famLoc.accuracy ?? p.locationAccuracy,
            capturedAt: famLoc.capturedAt ?? p.locationCapturedAt,
            provider: famLoc.provider ?? p.locationProvider,
            mocked: famLoc.mocked ?? p.locationMocked,
          },
          item.createdAt
        );
        body.families.push({
          ...base,
          clientUuid: p.id,
          serverId: p.serverId ?? famById.get(p.id)?.serverId ?? null,
          primaryPhone: p.primaryPhone || null,
          headName: p.headName || null,
          villageName: p.villageName || null,
          houseNumber: p.houseNumber != null ? String(p.houseNumber) : null,
          buildingName: p.buildingName ?? '',
          wing: p.wing ?? '',
          floor: p.floor ?? '',
          flatUnitNumber: p.flatUnitNumber ?? '',
          areaName: p.areaName ?? p.villageName ?? '',
          clusterType: p.clusterType ?? 'BUILDING',
          clusterName: p.clusterName ?? '',
          buildingId: p.buildingId ?? null,
          latitude: famLoc.latitude ?? p.latitude ?? normalizedFamEv?.latitude ?? null,
          longitude: famLoc.longitude ?? p.longitude ?? normalizedFamEv?.longitude ?? null,
          locationAccuracy: famLoc.accuracy ?? p.locationAccuracy ?? normalizedFamEv?.accuracy ?? null,
          locationCapturedAt: famLoc.capturedAt ?? p.locationCapturedAt ?? normalizedFamEv?.capturedAt ?? null,
          locationProvider: famLoc.provider ?? p.locationProvider ?? normalizedFamEv?.provider ?? null,
          locationMocked: famLoc.mocked ?? p.locationMocked ?? normalizedFamEv?.mocked ?? false,
          buildingLatitude: bldgLoc.latitude ?? p.buildingLatitude ?? null,
          buildingLongitude: bldgLoc.longitude ?? p.buildingLongitude ?? null,
          buildingLocationAccuracy: bldgLoc.accuracy ?? p.buildingLocationAccuracy ?? null,
          buildingLocationCapturedAt: bldgLoc.capturedAt ?? p.buildingLocationCapturedAt ?? null,
          buildingLocationProvider: bldgLoc.provider ?? p.buildingLocationProvider ?? null,
          ...(normalizedFamEv ? { locationEvidence: normalizedFamEv } : {}),
          toiletType: p.toiletType ?? '',
          waterSource: p.waterSource ?? '',
          rationCardType: p.rationCardType ?? '',
          rationCardNumber: p.rationCardNumber ?? '',
          bplCard:
            p.bplCard != null
              ? Boolean(p.bplCard)
              : p.rationCardType
              ? p.rationCardType === 'BPL' || p.rationCardType === 'AAY'
              : null,
          sequentialNumber: p.sequentialNumber ?? null,
          visitIntervalDays: days,
          nextVisitDate:
            toIsoDate(p.nextVisitDate) ||
            (days ? new Date(Date.now() + days * 86400000).toISOString().split('T')[0] : null),
        });
        uploadedIds.push(item.id);
        break;
      }
      case 'ADD_MEMBER':
      case 'UPDATE_PREGNANCY_CARE' as any: {
        const memEv = normalizeLocationEvidence(p.locationEvidence, undefined, item.createdAt);
        body.members.push({
          ...base,
          clientUuid: p.id,
          familyClientUuid: p.familyUnitId,
          familyServerId: famServerId(p.familyUnitId) ?? null,
          familySequentialNumber: famSeq(p.familyUnitId) ?? null,
          name: p.name || null,
          relationship: p.relationship || null,
          dob: toIsoDate(p.dob),
          age: typeof p.age === 'number' ? p.age : p.age != null && p.age !== '' ? Number(p.age) : null,
          gender: p.gender || null,
          phone: p.phone || null,
          isPregnant: parseAffirmative(p.isPregnant),
          expectedDeliveryDate: toIsoDate(p.expectedDeliveryDate),
          lmpDate: toIsoDate(p.lmpDate),
          pregnancyRegistrationDate: toIsoDate(p.pregnancyRegistrationDate),
          deliveryDate: toIsoDate(p.deliveryDate),
          deliveryOutcome: p.deliveryOutcome || null,
          hrpRecordedBy: p.hrpRecordedBy || null,
          isHrp: p.isHrp != null ? parseAffirmative(p.isHrp) : null,
          pregnancyCare: p.pregnancyCare || null,
          childVaccinations: p.childVaccinations || null,
          hasChronicCondition: parseAffirmative(p.hasChronicCondition),
          chronicConditionType: p.chronicConditionType || null,
          ...(memEv ? { locationEvidence: memEv } : {}),
        });
        uploadedIds.push(item.id);
        break;
      }
      case 'DELETE_FAMILY': {
        const delFamEv = normalizeLocationEvidence(p.locationEvidence, undefined, item.createdAt);
        body.deletedFamilies.push({
          ...base,
          clientUuid: p.id,
          serverId: p.serverId ?? null,
          sequentialNumber: p.sequentialNumber ?? null,
          ...(delFamEv ? { locationEvidence: delFamEv } : {}),
        });
        if (delFamEv) {
          body.deletionEvidences.push({
            outboxId: item.id,
            entity: 'DELETE_FAMILY',
            clientUuid: p.id,
            serverId: p.serverId ?? null,
            sequentialNumber: p.sequentialNumber ?? null,
            locationEvidence: delFamEv,
          });
        }
        uploadedIds.push(item.id);
        break;
      }
      case 'DELETE_MEMBER': {
        const delMemEv = normalizeLocationEvidence(p.locationEvidence, undefined, item.createdAt);
        const famSrvId = p.familyServerId ?? famServerId(p.familyUnitId) ?? null;
        const famSeqNum = p.familySequentialNumber ?? famSeq(p.familyUnitId) ?? null;
        body.deletedMembers.push({
          ...base,
          clientUuid: p.id,
          serverId: p.serverId ?? null,
          familyClientUuid: p.familyUnitId ?? null,
          familyServerId: famSrvId,
          familySequentialNumber: famSeqNum,
          name: p.name ?? null,
          ...(delMemEv ? { locationEvidence: delMemEv } : {}),
        });
        if (delMemEv) {
          body.deletionEvidences.push({
            outboxId: item.id,
            entity: 'DELETE_MEMBER',
            clientUuid: p.id,
            serverId: p.serverId ?? null,
            familyClientUuid: p.familyUnitId ?? null,
            familyServerId: famSrvId,
            familySequentialNumber: famSeqNum,
            locationEvidence: delMemEv,
          });
        }
        uploadedIds.push(item.id);
        break;
      }
      case 'SUBMIT_SURVEY': {
        const member = memById.get(p.familyMemberId);
        const srvEv = normalizeLocationEvidence(p.locationEvidence, undefined, item.createdAt);
        body.surveys.push({
          ...base,
          offlineId: String(p.id || item.id).slice(0, 50),
          familyClientUuid: p.familyUnitId,
          familyServerId: famServerId(p.familyUnitId) ?? null,
          familySequentialNumber: famSeq(p.familyUnitId) ?? null,
          memberClientUuid: p.familyMemberId,
          memberName: member?.name || p.answers?.memberName || null,
          categoryCode: p.categoryCode || 'GENERAL',
          answers: normalizeAnswers(p.answers),
          ...(srvEv ? { locationEvidence: srvEv } : {}),
        });
        uploadedIds.push(item.id);
        break;
      }
      case 'UPDATE_CHILD_VACCINE': {
        const child = memById.get(p.childMemberId);
        const familyId = p.familyUnitId || child?.familyUnitId || vaxByChild.get(p.childMemberId)?.familyUnitId;
        const vaxEv = normalizeLocationEvidence(p.locationEvidence, undefined, item.createdAt);
        body.surveys.push({
          ...base,
          offlineId: String(item.id).slice(0, 50),
          familyClientUuid: familyId || null,
          familyServerId: famServerId(familyId) ?? null,
          familySequentialNumber: famSeq(familyId) ?? null,
          memberClientUuid: p.childMemberId,
          memberName: p.childName || child?.name || vaxByChild.get(p.childMemberId)?.childName || null,
          categoryCode: 'CHILD',
          answers: {
            recordType: 'VACCINE_UPDATE',
            vaccineName: p.vaccineName,
            status: p.status,
            updatedAt: item.createdAt,
          },
          ...(vaxEv ? { locationEvidence: vaxEv } : {}),
        });
        uploadedIds.push(item.id);
        break;
      }
      case 'COMPLETE_FOLLOWUP': {
        const taskId = p.offlineId || p.taskId;
        const task = (p.taskId ? taskById.get(p.taskId) : undefined) || taskById.get(taskId);
        const familyId = p.familyUnitId || task?.familyUnitId;
        const rawSource = p.serverId ?? task?.serverId ?? task?.sourceReferralId;
        const sourceMatch = rawSource != null ? String(rawSource).match(/^(?:remote-)?(\d+)$/) : null;
        const serverId = sourceMatch ? Number(sourceMatch[1]) : undefined;
        body.followUps.push({
          ...base,
          offlineId: String(task?.offlineId || taskId).slice(0, 50),
          ...(serverId != null ? { serverId } : {}),
          status: p.isCompleted ? 'COMPLETED' : 'PENDING',
          familyClientUuid: familyId || null,
          familyServerId: famServerId(familyId) ?? null,
          familySequentialNumber: famSeq(familyId) ?? null,
          memberClientUuid: p.familyMemberId || task?.familyMemberId || null,
          memberName: task?.name || null,
          taskType: p.taskType || task?.taskType || null,
          title: p.title || task?.title || task?.taskType || null,
          ...(p.description || task?.description ? { description: p.description || task?.description } : {}),
          dueDate: toIsoDate(p.dueDate || task?.dueDate) || today(),
        });
        uploadedIds.push(item.id);
        break;
      }
      case 'CREATE_REFERRAL': {
        body.followUps.push({
          ...base,
          offlineId: String(p.id || item.id).slice(0, 50),
          status: 'PENDING',
          familyClientUuid: p.familyUnitId || null,
          familyServerId: famServerId(p.familyUnitId) ?? null,
          familySequentialNumber: famSeq(p.familyUnitId) ?? null,
          memberClientUuid: p.familyMemberId || null,
          memberName: p.name || null,
          taskType: 'ASHA_TO_CHO_REFERRAL',
          title: p.referralReason || p.taskType || null,
          description: [p.referralReason, p.vitals].filter(Boolean).join(' • ') || null,
          dueDate: new Date(Date.now() + 7 * 86400000).toISOString().split('T')[0],
        });
        uploadedIds.push(item.id);
        break;
      }
      case 'APPROVE_REFERRAL': {
        const task = taskById.get(p.taskId);
        body.followUps.push({
          ...base,
          offlineId: String(p.taskId).slice(0, 50),
          status: 'COMPLETED',
          note: p.advice ? `CHO: ${p.advice}` : null,
          familyClientUuid: task?.familyUnitId || null,
          familySequentialNumber: famSeq(task?.familyUnitId) ?? null,
          memberClientUuid: task?.familyMemberId || null,
          memberName: task?.name || null,
          taskType: 'ASHA_TO_CHO_REFERRAL',
          title: task?.referralReason || task?.taskType || null,
          dueDate: today(),
        });
        uploadedIds.push(item.id);
        break;
      }
      case 'SAVE_MEETING': {
        const { workerPhone, ...meeting } = p;
        body.meetings.push({
          ...base,
          clientUuid: p.id || item.id,
          meetingDate: toIsoDate(p.meetingDate),
          payload: meeting,
        });
        uploadedIds.push(item.id);
        break;
      }
      case 'LOG_VISIT': {
        const famId = p.familyUnitId || null;
        const visitEv = normalizeLocationEvidence(
          p.locationEvidence,
          {
            latitude: p.latitude,
            longitude: p.longitude,
            accuracy: p.locationAccuracy,
            capturedAt: p.startTime || item.createdAt,
            mocked: p.locationMocked,
            distanceMeters: p.distanceMeters,
          },
          item.createdAt
        );
        body.visitLogs.push({
          ...base,
          clientUuid: p.id || item.id,
          offlineId: p.id || item.id,
          familyClientUuid: famId,
          familyServerId: famServerId(famId ?? undefined) ?? null,
          sequentialNumber: famSeq(famId) ?? null,
          memberClientUuid: p.familyMemberId || null,
          broadcastId: p.broadcastId ?? null,
          buildingName: p.buildingName || null,
          wing: p.wing || null,
          floor: p.floor || null,
          flatUnitNumber: p.flatUnitNumber || null,
          startTime: p.startTime || item.createdAt,
          endTime: p.endTime || item.createdAt,
          durationMins: typeof p.durationMins === 'number' ? p.durationMins : 0,
          visitStatus: p.visitStatus || 'Completed',
          outcome: p.outcome || null,
          notes: p.notes || null,
          visitDate: toIsoDate(p.visitDate) || today(),
          latitude: p.latitude ?? visitEv?.latitude ?? null,
          longitude: p.longitude ?? visitEv?.longitude ?? null,
          locationAccuracy: p.locationAccuracy ?? visitEv?.accuracy ?? null,
          distanceMeters: p.distanceMeters ?? visitEv?.distanceMeters ?? null,
          locationMocked: p.locationMocked ?? visitEv?.mocked ?? false,
          ...(visitEv ? { locationEvidence: visitEv } : {}),
        });
        uploadedIds.push(item.id);
        break;
      }
      case 'SEND_TO_ANM':
        anmSends.push(item);
        break;
      case 'CHO_APPROVE_REFERRAL':
        if (Number.isInteger(p.serverTaskId) && p.serverTaskId > 0) choApprovals.push(item);
        else unsupportedIds.push(item.id);
        break;
      default:
        // e.g. legacy RECORD_TELECONSULT items (teleconsultation is out of scope)
        unsupportedIds.push(item.id);
    }
  }

  return { body, uploadedIds, coalescedIds, anmSends, choApprovals, unsupportedIds };
}

/**
 * Coalesces pending outbox items, orders uploadable records by dependency
 * (families -> members -> surveys/vaccines/followUps/meetings/visitLogs -> deletes),
 * and partitions them into bounded upload batches so large backlogs sync safely.
 */
export function buildUploadChunks(
  pending: OutboxItem[],
  ledger: LocalLedger,
  chunkSize: number = MAX_UPLOAD_CHUNK_SIZE
): BuiltUploadChunks {
  const { activeItems, coalescedIds } = coalesceOutboxItems(pending);
  const anmSends: OutboxItem[] = [];
  const choApprovals: OutboxItem[] = [];
  const unsupportedIds: string[] = [];
  const uploadable: { item: OutboxItem; index: number }[] = [];

  activeItems.forEach((item, index) => {
    const p = item.payload || {};
    if (item.action === 'SEND_TO_ANM') {
      anmSends.push(item);
    } else if (item.action === 'CHO_APPROVE_REFERRAL') {
      if (Number.isInteger(p.serverTaskId) && p.serverTaskId > 0) choApprovals.push(item);
      else unsupportedIds.push(item.id);
    } else if (dependencyRank(item.action) <= 4) {
      uploadable.push({ item, index });
    } else {
      unsupportedIds.push(item.id);
    }
  });

  uploadable.sort((a, b) => {
    const diff = dependencyRank(a.item.action) - dependencyRank(b.item.action);
    return diff !== 0 ? diff : a.index - b.index;
  });

  const safeSize = Math.max(1, chunkSize);
  const chunks: BuiltUpload[] = [];
  for (let i = 0; i < uploadable.length; i += safeSize) {
    const slice = uploadable.slice(i, i + safeSize).map((entry) => entry.item);
    const built = buildUploadPayload(slice, ledger);
    const chunkCoalesced: Record<string, string[]> = {};
    for (const id of built.uploadedIds) {
      if (coalescedIds[id]?.length) {
        chunkCoalesced[id] = coalescedIds[id];
      }
    }
    chunks.push({ ...built, coalescedIds: chunkCoalesced });
  }

  return { chunks, anmSends, choApprovals, unsupportedIds };
}

function pushOutcomeWithCoalesced(
  outcomes: OutboxOutcome[],
  repOutcome: OutboxOutcome,
  coalescedIds?: Record<string, string[]>
): void {
  outcomes.push(repOutcome);
  const superseded = coalescedIds?.[repOutcome.id];
  if (!superseded || superseded.length === 0) return;
  for (const supId of superseded) {
    if (repOutcome.outcome === 'SYNCED') {
      outcomes.push({ id: supId, outcome: 'SYNCED' });
    } else if (repOutcome.outcome === 'FAILED') {
      outcomes.push({ id: supId, outcome: 'FAILED', error: repOutcome.error });
    } else {
      outcomes.push({ id: supId, outcome: 'RETRY', error: repOutcome.error });
    }
  }
}

/**
 * Turns the server response into per-item outbox outcomes.
 * - v2 server: ACCEPTED → SYNCED; retryable REJECTED → RETRY (FAILED after
 *   MAX_RETRYABLE_ATTEMPTS); non-retryable REJECTED → FAILED; missing result → RETRY.
 * - v1 server (no `results`): all SYNCED when nothing rejected, otherwise all RETRY.
 */
export function planOutcomes(
  pending: OutboxItem[],
  uploadedIds: string[],
  response: { results?: SyncRecordResult[]; rejected?: number } | null,
  coalescedIds?: Record<string, string[]>
): OutboxOutcome[] {
  const byId = new Map(pending.map((i) => [i.id, i]));
  const outcomes: OutboxOutcome[] = [];

  if (!response || !Array.isArray(response.results)) {
    const allOk = response != null && !(Number(response.rejected) > 0);
    for (const id of uploadedIds) {
      pushOutcomeWithCoalesced(outcomes, allOk ? { id, outcome: 'SYNCED' } : { id, outcome: 'RETRY' }, coalescedIds);
    }
    return outcomes;
  }

  const resultsByOutbox = new Map<string, SyncRecordResult>();
  for (const r of response.results) {
    if (r && r.outboxId) resultsByOutbox.set(r.outboxId, r);
  }

  for (const id of uploadedIds) {
    const r = resultsByOutbox.get(id);
    let repOutcome: OutboxOutcome;
    if (!r) {
      repOutcome = { id, outcome: 'RETRY', error: 'NO_ACK' };
    } else if (r.status === 'ACCEPTED') {
      repOutcome = { id, outcome: 'SYNCED' };
    } else if (r.retryable) {
      const attempts = (byId.get(id)?.retryCount || 0) + 1;
      repOutcome =
        attempts >= MAX_RETRYABLE_ATTEMPTS
          ? { id, outcome: 'FAILED', error: r.reason || 'REJECTED' }
          : { id, outcome: 'RETRY', error: r.reason || undefined };
    } else {
      repOutcome = { id, outcome: 'FAILED', error: r.reason || 'REJECTED' };
    }
    pushOutcomeWithCoalesced(outcomes, repOutcome, coalescedIds);
  }
  return outcomes;
}

/** Server ids learned from accepted FAMILY / MEMBER results, keyed by client UUID. */
export function collectServerIds(results: SyncRecordResult[] | undefined): {
  families: Record<string, number>;
  members: Record<string, number>;
} {
  const families: Record<string, number> = {};
  const members: Record<string, number> = {};
  for (const r of results || []) {
    if (r.status !== 'ACCEPTED' || r.serverId == null || !r.clientUuid) continue;
    if (r.entity === 'FAMILY') families[r.clientUuid] = r.serverId;
    else if (r.entity === 'MEMBER') members[r.clientUuid] = r.serverId;
  }
  return { families, members };
}
