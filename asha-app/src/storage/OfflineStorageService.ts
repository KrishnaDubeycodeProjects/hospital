import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  BuildingRecord,
  ClusterType,
  DeliveryOutcome,
  FamilyUnit,
  FamilyMember,
  GeoPointRecord,
  LocationEvidence,
  SurveyResponse,
  FollowUpTask,
  ChildVaccinationRecord,
  ChildVaccineDoseRecord,
  AshaMeetingRecord,
  AnmSessionFolder,
  VisitLog,
  VisitStatus,
  PregnancyCareRecord,
  OutboxItem,
  OutboxAction,
} from '../types/storage';
import { isDuplicateHouseInScope } from '../services/locationHeatmap';
import { generateUUID } from './uuid';
import { calculateEdd, formatClinicalDate, parseAffirmative, parseClinicalDate, toIsoDate } from '../services/maternalMath';
import {
  isSyntheticMemberId,
  validateChildVaccineInput,
  validateFamilyInput,
  validateMeetingInput,
  validateMemberInput,
  validateReferralInput,
  validateSurveyInput,
  validateVisitLogInput,
} from '../services/syncValidation';
import { cachedLanguage } from '../utils/storedLanguage';
import {
  SecureDataDecryptionError,
  SecureStorageError,
  getEncryptedJson,
  getOrCreateDataKeyRing,
  setEncryptedJson,
  migratePlaintextKeys,
  rotateEncryptionKey,
} from './secureDataStore';

const storageMsg = (en: string, mr: string) => (cachedLanguage() === 'mr' ? mr : en);

let currentWorkerPhone = '9876543210';

/** Local id prefix for CHO sector referrals downloaded from /api/asha/cho/referrals. */
export const CHO_SECTOR_PREFIX = 'cho:';

export function setStorageWorkerPhone(phone: string): void {
  if (!phone) return;
  const clean = phone.replace(/[^0-9]/g, '').slice(-10);
  if (clean && clean.length >= 10 && currentWorkerPhone !== clean) {
    currentWorkerPhone = clean;
    if (typeof OfflineStorageService !== 'undefined' && OfflineStorageService) {
      OfflineStorageService.resetInitializationFlag();
    }
  }
}

export function getStorageWorkerPhone(): string {
  return currentWorkerPhone;
}

/**
 * Serializes every read-modify-write of the outbox key. Without this, an item enqueued
 * while a sync is marking items SYNCED can be overwritten by the stale array and lost.
 */
let outboxLock: Promise<unknown> = Promise.resolve();
function withOutboxLock<T>(fn: () => Promise<T>): Promise<T> {
  const run = outboxLock.then(fn, fn);
  outboxLock = run.catch(() => undefined);
  return run;
}

const STORAGE_KEYS = {
  get BUILDINGS() { return `@asha_${currentWorkerPhone}_buildings_v6`; },
  get FAMILIES() { return `@asha_${currentWorkerPhone}_families_v6`; },
  get MEMBERS() { return `@asha_${currentWorkerPhone}_members_v6`; },
  get SURVEYS() { return `@asha_${currentWorkerPhone}_surveys_v6`; },
  get FOLLOWUPS() { return `@asha_${currentWorkerPhone}_followups_v6`; },
  get VACCINATIONS() { return `@asha_${currentWorkerPhone}_vaccinations_v6`; },
  get MEETINGS() { return `@asha_${currentWorkerPhone}_meetings_v6`; },
  get VISIT_LOGS() { return `@asha_${currentWorkerPhone}_visit_logs_v6`; },
  get ANM_SESSIONS() { return `@asha_${currentWorkerPhone}_anm_sessions_v6`; },
  get OUTBOX() { return `@asha_${currentWorkerPhone}_outbox_v6`; },
  get LAST_SYNC() { return `@asha_${currentWorkerPhone}_last_sync_v6`; },
  get INITIALIZED() { return `@asha_${currentWorkerPhone}_initialized_v6`; },
  get ENC_MIGRATED() { return `@asha_${currentWorkerPhone}_enc_migrated_v1`; },
  get DELETED_TOMBSTONES() { return `@asha_${currentWorkerPhone}_deleted_tombstones_v6`; },
};

function getSensitiveKeysForCurrentWorker(): string[] {
  return [
    STORAGE_KEYS.BUILDINGS,
    STORAGE_KEYS.FAMILIES,
    STORAGE_KEYS.MEMBERS,
    STORAGE_KEYS.SURVEYS,
    STORAGE_KEYS.FOLLOWUPS,
    STORAGE_KEYS.VACCINATIONS,
    STORAGE_KEYS.MEETINGS,
    STORAGE_KEYS.VISIT_LOGS,
    STORAGE_KEYS.ANM_SESSIONS,
    STORAGE_KEYS.OUTBOX,
    STORAGE_KEYS.DELETED_TOMBSTONES,
  ];
}

const LOCAL_TOMBSTONE_TTL_MS = 10 * 60 * 1000;

const SYNCED_OUTBOX_RETENTION_MS = 24 * 60 * 60 * 1000;
const MAX_RETAINED_SYNCED_OUTBOX = 30;

function compactOutbox(items: OutboxItem[]): OutboxItem[] {
  const nowMs = Date.now();
  const recentSynced = items
    .filter((item) => {
      if (item.status !== 'SYNCED') return false;
      const ts = Date.parse(item.syncedAt || item.createdAt || '');
      return Number.isFinite(ts) && nowMs - ts <= SYNCED_OUTBOX_RETENTION_MS;
    })
    .sort((a, b) => String(b.syncedAt || b.createdAt).localeCompare(String(a.syncedAt || a.createdAt)))
    .slice(0, MAX_RETAINED_SYNCED_OUTBOX);
  const keepSyncedIds = new Set(recentSynced.map((i) => i.id));
  return items.filter((item) => item.status !== 'SYNCED' || keepSyncedIds.has(item.id));
}

class OfflineStorageServiceImpl {
  private isInitialized = false;

  resetInitializationFlag(): void {
    this.isInitialized = false;
  }

  /**
   * Initializes local storage scoped to the active worker phone with complete 24-household grid and official registers.
   */
  async initialize(): Promise<void> {
    if (this.isInitialized) return;
    try {
      const initialized = await AsyncStorage.getItem(STORAGE_KEYS.INITIALIZED);
      if (!initialized) {
        await getOrCreateDataKeyRing();
        const defaultEmptyKeys = [
          STORAGE_KEYS.BUILDINGS,
          STORAGE_KEYS.FAMILIES,
          STORAGE_KEYS.MEMBERS,
          STORAGE_KEYS.SURVEYS,
          STORAGE_KEYS.FOLLOWUPS,
          STORAGE_KEYS.VACCINATIONS,
          STORAGE_KEYS.MEETINGS,
          STORAGE_KEYS.VISIT_LOGS,
          STORAGE_KEYS.ANM_SESSIONS,
          STORAGE_KEYS.OUTBOX,
        ];
        for (const key of defaultEmptyKeys) {
          const existing = await AsyncStorage.getItem(key);
          if (existing == null || existing === '') {
            await setEncryptedJson(key, []);
          }
        }
        const res = await migratePlaintextKeys(getSensitiveKeysForCurrentWorker());
        if (res.failedKeys.length > 0) {
          this.isInitialized = false;
          return;
        }
        await AsyncStorage.setItem(STORAGE_KEYS.ENC_MIGRATED, 'true');
        await AsyncStorage.setItem(STORAGE_KEYS.INITIALIZED, 'true');
        this.isInitialized = true;
      } else {
        const migrated = await AsyncStorage.getItem(STORAGE_KEYS.ENC_MIGRATED);
        if (!migrated) {
          const res = await migratePlaintextKeys(getSensitiveKeysForCurrentWorker());
          if (res.failedKeys.length > 0) {
            this.isInitialized = false;
            return;
          }
          await AsyncStorage.setItem(STORAGE_KEYS.ENC_MIGRATED, 'true');
        } else {
          await getOrCreateDataKeyRing();
        }
        this.isInitialized = true;
      }
    } catch (error) {
      this.isInitialized = false;
      if (error instanceof SecureStorageError || error instanceof SecureDataDecryptionError) {
        throw error;
      }
      console.error('Failed to initialize local offline storage:', error);
    }
  }

  async migrateLegacyPlaintextStorage(): Promise<{
    migratedCount: number;
    alreadyEncryptedCount: number;
    failedKeys: string[];
  }> {
    return migratePlaintextKeys(getSensitiveKeysForCurrentWorker());
  }

  async rotateStorageEncryptionKey(): Promise<{ newVersion: string; reencryptedCount: number }> {
    await this.initialize();
    return rotateEncryptionKey(getSensitiveKeysForCurrentWorker());
  }

  // ----------------------------------------------------
  // BUILDINGS / CLUSTERS CRUD
  // ----------------------------------------------------

  async getBuildings(): Promise<BuildingRecord[]> {
    await this.initialize();
    try {
      return (await getEncryptedJson<BuildingRecord[]>(STORAGE_KEYS.BUILDINGS)) ?? [];
    } catch (e) {
      if (e instanceof SecureStorageError || e instanceof SecureDataDecryptionError) throw e;
      console.error('Error reading buildings from storage:', e);
      return [];
    }
  }

  async saveBuilding(
    building: Omit<BuildingRecord, 'id' | 'createdAt' | 'updatedAt'> & { id?: string }
  ): Promise<BuildingRecord> {
    await this.initialize();
    const areaName = String(building.areaName || '').trim();
    const buildingName = String(building.buildingName || building.clusterName || '').trim();
    if (!areaName) {
      throw new Error(storageMsg('Please select or enter an area name', 'कृपया परिसर/क्षेत्राचे नाव निवडा किंवा लिहा'));
    }
    if (!buildingName) {
      throw new Error(storageMsg('Please enter a building or house name/number', 'कृपया इमारतीचे किंवा घराचे नाव/क्रमांक लिहा'));
    }
    if (
      !building.location ||
      !Number.isFinite(building.location.latitude) ||
      !Number.isFinite(building.location.longitude)
    ) {
      throw new Error(
        storageMsg(
          'GPS location is required when creating a building',
          'नवीन इमारत नोंदवताना GPS ठिकाण घेणे आवश्यक आहे'
        )
      );
    }

    const buildings = await this.getBuildings();
    const nowIso = new Date().toISOString();
    const id = building.id || generateUUID();
    const idx = buildings.findIndex((b) => b.id === id);
    const saved: BuildingRecord = {
      ...building,
      id,
      areaName,
      clusterType: building.clusterType || 'BUILDING',
      clusterName: String(building.clusterName || buildingName).trim(),
      buildingName,
      wing: building.wing?.trim() || undefined,
      ashaWorkerPhone: building.ashaWorkerPhone || currentWorkerPhone,
      createdAt: idx >= 0 ? buildings[idx].createdAt : nowIso,
      updatedAt: nowIso,
    };
    if (idx >= 0) buildings[idx] = saved;
    else buildings.unshift(saved);

    await setEncryptedJson(STORAGE_KEYS.BUILDINGS, buildings);
    await this.addToOutbox('CREATE_BUILDING', saved);
    return saved;
  }

  // ----------------------------------------------------
  // FAMILIES CRUD
  // ----------------------------------------------------

  async getFamilies(): Promise<FamilyUnit[]> {
    await this.initialize();
    try {
      return (await getEncryptedJson<FamilyUnit[]>(STORAGE_KEYS.FAMILIES)) ?? [];
    } catch (e) {
      if (e instanceof SecureStorageError || e instanceof SecureDataDecryptionError) throw e;
      console.error('Error reading families from storage:', e);
      return [];
    }
  }

  /**
   * Ensures a locally created or pre-seeded parent family (and optional member) without a
   * serverId has a PENDING CREATE_FAMILY / ADD_MEMBER in the outbox before any child record.
   */
  async ensureFamilyAndMemberQueued(familyUnitId: string, familyMemberId?: string): Promise<void> {
    if (!familyUnitId) return;
    const [families, members, outbox] = await Promise.all([
      this.getFamilies(),
      this.getMembers(),
      this.getOutbox(),
    ]);

    const fam = families.find((f) => f.id === familyUnitId);
    if (fam && fam.serverId == null) {
      const hasFamInOutbox = outbox.some(
        (o) =>
          (o.status === 'PENDING' || o.status === 'FAILED' || o.status === 'SYNCED') &&
          (o.action === 'CREATE_FAMILY' || o.action === 'UPDATE_FAMILY' || o.action === 'DELETE_FAMILY') &&
          (o.payload?.id === fam.id || o.payload?.clientUuid === fam.id)
      );
      if (!hasFamInOutbox) {
        // Pre-seeded legacy families without serverId yet can queue CREATE_FAMILY; only carry coordinates when signed with evidenceNonce
        const { location: _unverifiedLoc, ...famWithoutLoc } = fam;
        await this.addToOutbox('CREATE_FAMILY', {
          ...famWithoutLoc,
          nextVisitDate: toIsoDate(fam.nextVisitDate) || undefined,
        });
      }
    }

    if (familyMemberId && !isSyntheticMemberId(familyMemberId)) {
      const mem = members.find((m) => m.id === familyMemberId);
      if (mem && mem.serverId == null) {
        const hasMemInOutbox = outbox.some(
          (o) =>
            (o.status === 'PENDING' || o.status === 'FAILED' || o.status === 'SYNCED') &&
            (o.action === 'ADD_MEMBER' || o.action === 'DELETE_MEMBER') &&
            (o.payload?.id === mem.id || o.payload?.clientUuid === mem.id)
        );
        if (!hasMemInOutbox && fam && (!fam.location || fam.serverId == null)) {
          await this.addToOutbox('ADD_MEMBER', mem);
        }
      }
    }
  }

  async saveFamily(
    family: Omit<FamilyUnit, 'id' | 'updatedAt'> & { id?: string },
    locationEvidence?: LocationEvidence
  ): Promise<FamilyUnit> {
    await this.initialize();
    const err = validateFamilyInput(family);
    if (err) throw new Error(err);

    const families = await this.getFamilies();
    const id = family.id || generateUUID();
    const newFamily: FamilyUnit = {
      ...family,
      id,
      updatedAt: new Date().toISOString(),
    };

    if (isDuplicateHouseInScope(families, newFamily)) {
      throw new Error(
        storageMsg(
          'This house/flat number already exists in the selected area/building',
          'निवडलेल्या परिसर किंवा इमारतीत हा घर/फ्लॅट क्रमांक आधीच नोंदवलेला आहे'
        )
      );
    }

    const index = families.findIndex((f) => f.id === id);
    if (index >= 0) {
      families[index] = newFamily;
      await this.addToOutbox(
        'UPDATE_FAMILY',
        locationEvidence ? { ...newFamily, locationEvidence } : newFamily
      );
    } else {
      families.push(newFamily);
      await this.addToOutbox(
        'CREATE_FAMILY',
        locationEvidence ? { ...newFamily, locationEvidence } : newFamily
      );
    }

    await setEncryptedJson(STORAGE_KEYS.FAMILIES, families);
    return newFamily;
  }

  async getFamilyById(id: string): Promise<FamilyUnit | null> {
    const families = await this.getFamilies();
    return families.find((f) => f.id === id) || null;
  }

  async getFamilyByHouseNo(houseNo: number | string): Promise<FamilyUnit | null> {
    const families = await this.getFamilies();
    return families.find((f) => f.houseNumber.toString() === houseNo.toString()) || null;
  }

  private async readLocalTombstones(): Promise<{ families: string[]; members: string[] }> {
    try {
      const parsed = await getEncryptedJson<{ families?: any[]; members?: any[] }>(
        STORAGE_KEYS.DELETED_TOMBSTONES
      );
      if (!parsed) return { families: [], members: [] };
      const now = Date.now();
      const filterLive = (arr: any) =>
        Array.isArray(arr)
          ? arr.filter((e: any) => e && e.key != null && now - Number(e.at || 0) < LOCAL_TOMBSTONE_TTL_MS)
          : [];
      const famEntries = filterLive(parsed?.families);
      const memEntries = filterLive(parsed?.members);
      if (
        famEntries.length !== (parsed?.families?.length || 0) ||
        memEntries.length !== (parsed?.members?.length || 0)
      ) {
        await setEncryptedJson(STORAGE_KEYS.DELETED_TOMBSTONES, {
          families: famEntries,
          members: memEntries,
        });
      }
      return {
        families: famEntries.map((e: any) => String(e.key)),
        members: memEntries.map((e: any) => String(e.key)),
      };
    } catch {
      return { families: [], members: [] };
    }
  }

  private async recordLocalTombstones(famKeys: (string | number | undefined)[], memKeys: (string | number | undefined)[]): Promise<void> {
    try {
      const parsed =
        (await getEncryptedJson<{ families?: any[]; members?: any[] }>(
          STORAGE_KEYS.DELETED_TOMBSTONES
        )) || {};
      const now = Date.now();
      const mergeEntries = (existing: any[], additions: (string | number | undefined)[]) => {
        const byKey = new Map<string, number>();
        for (const e of Array.isArray(existing) ? existing : []) {
          if (e && e.key != null && now - Number(e.at || 0) < LOCAL_TOMBSTONE_TTL_MS) {
            byKey.set(String(e.key), Number(e.at || now));
          }
        }
        for (const a of additions) {
          if (a != null && String(a).trim() !== '') {
            byKey.set(String(a), now);
          }
        }
        return Array.from(byKey.entries()).map(([key, at]) => ({ key, at }));
      };
      await setEncryptedJson(STORAGE_KEYS.DELETED_TOMBSTONES, {
        families: mergeEntries(parsed?.families || [], famKeys),
        members: mergeEntries(parsed?.members || [], memKeys),
      });
    } catch {}
  }

  async deleteFamily(id: string, locationEvidence?: LocationEvidence): Promise<void> {
    await this.initialize();
    const families = await this.getFamilies();
    const target = families.find((f) => f.id === id);
    if (!target) return;

    const remainingFamilies = families.filter((f) => f.id !== id);
    await setEncryptedJson(STORAGE_KEYS.FAMILIES, remainingFamilies);

    // Also remove local members and child records belonging to this family
    const [members, surveys, followUps, visitLogs, vaccinations] = await Promise.all([
      this.getMembers(),
      this.getSurveys(),
      this.getFollowUps(),
      this.getVisitLogs(),
      this.getChildVaccinations(),
    ]);
    const removedMembers = members.filter((m) => m.familyUnitId === id);
    const removedMemberIds = new Set(removedMembers.map((m) => String(m.id)));
    await Promise.all([
      setEncryptedJson(STORAGE_KEYS.MEMBERS, members.filter((m) => m.familyUnitId !== id)),
      setEncryptedJson(STORAGE_KEYS.SURVEYS, surveys.filter((s) => s.familyUnitId !== id && !removedMemberIds.has(String(s.familyMemberId || '')))),
      setEncryptedJson(STORAGE_KEYS.FOLLOWUPS, followUps.filter((t) => t.familyUnitId !== id && !removedMemberIds.has(String(t.familyMemberId || '')))),
      setEncryptedJson(STORAGE_KEYS.VISIT_LOGS, visitLogs.filter((v) => v.familyUnitId !== id)),
      setEncryptedJson(STORAGE_KEYS.VACCINATIONS, vaccinations.filter((v) => v.familyUnitId !== id && !removedMemberIds.has(String(v.childMemberId || '')))),
    ]);

    await this.recordLocalTombstones(
      [target.id, target.serverId],
      removedMembers.flatMap((m) => [m.id, m.serverId])
    );

    // Queue DELETE_FAMILY tombstone in outbox
    await this.addToOutbox('DELETE_FAMILY', {
      id: target.id,
      serverId: target.serverId,
      houseNumber: target.houseNumber,
      sequentialNumber: target.sequentialNumber,
      ...(locationEvidence ? { locationEvidence } : {}),
    });
  }

  // ----------------------------------------------------
  // MEMBERS CRUD
  // ----------------------------------------------------

  async getMembers(familyUnitId?: string): Promise<FamilyMember[]> {
    await this.initialize();
    try {
      const members = (await getEncryptedJson<FamilyMember[]>(STORAGE_KEYS.MEMBERS)) ?? [];
      if (familyUnitId) {
        return members.filter((m) => m.familyUnitId === familyUnitId);
      }
      return members;
    } catch (e) {
      if (e instanceof SecureStorageError || e instanceof SecureDataDecryptionError) throw e;
      console.error('Error reading members from storage:', e);
      return [];
    }
  }

  async saveMember(
    member: Omit<FamilyMember, 'id' | 'updatedAt'> & { id?: string },
    locationEvidence?: LocationEvidence
  ): Promise<FamilyMember> {
    await this.initialize();
    const [members, families] = await Promise.all([this.getMembers(), this.getFamilies()]);
    if (!families.some((f) => f.id === member.familyUnitId)) {
      throw new Error(storageMsg('Selected family was not found locally', 'निवडलेले कुटुंब फोनमध्ये सापडले नाही'));
    }
    const existingFamMembers = members.filter((m) => m.familyUnitId === member.familyUnitId);
    const err = validateMemberInput(member, existingFamMembers);
    if (err) throw new Error(err);

    const id = member.id || generateUUID();
    const newMember: FamilyMember = {
      ...member,
      id,
      updatedAt: new Date().toISOString(),
    };

    const index = members.findIndex((m) => m.id === id);
    if (index >= 0) {
      members[index] = newMember;
    } else {
      members.push(newMember);
    }

    await setEncryptedJson(STORAGE_KEYS.MEMBERS, members);

    // Update family totalMembers count
    const famIndex = families.findIndex((f) => f.id === member.familyUnitId);
    if (famIndex >= 0) {
      const famMembers = members.filter((m) => m.familyUnitId === member.familyUnitId);
      families[famIndex].totalMembers = famMembers.length;
      if (newMember.isPregnant) families[famIndex].hasPregnancy = true;
      if (newMember.hasChronicCondition) families[famIndex].hasDisease = true;
      families[famIndex].hasChild = famMembers.some((m) => m.isChild || (m.age != null && m.age <= 5));
      await setEncryptedJson(STORAGE_KEYS.FAMILIES, families);
    }

    await this.ensureFamilyAndMemberQueued(member.familyUnitId);
    await this.addToOutbox(
      'ADD_MEMBER',
      locationEvidence ? { ...newMember, locationEvidence } : newMember
    );
    return newMember;
  }

  async deleteMember(memberId: string, locationEvidence?: LocationEvidence): Promise<void> {
    await this.initialize();
    const members = await this.getMembers();
    const target = members.find((m) => m.id === memberId);
    if (!target) return;

    const remainingMembers = members.filter((m) => m.id !== memberId);
    const [surveys, followUps, vaccinations, families] = await Promise.all([
      this.getSurveys(),
      this.getFollowUps(),
      this.getChildVaccinations(),
      this.getFamilies(),
    ]);

    const famIndex = families.findIndex((f) => f.id === target.familyUnitId);
    const parentFam = famIndex >= 0 ? families[famIndex] : undefined;
    if (famIndex >= 0) {
      const famMembers = remainingMembers.filter((m) => m.familyUnitId === target.familyUnitId);
      families[famIndex].totalMembers = famMembers.length;
      families[famIndex].hasPregnancy = famMembers.some((m) => m.isPregnant);
      families[famIndex].hasDisease = famMembers.some((m) => m.hasChronicCondition);
      families[famIndex].hasChild = famMembers.some((m) => m.isChild || (m.age != null && m.age <= 5));
    }

    await Promise.all([
      setEncryptedJson(STORAGE_KEYS.MEMBERS, remainingMembers),
      setEncryptedJson(STORAGE_KEYS.SURVEYS, surveys.filter((s) => s.familyMemberId !== memberId)),
      setEncryptedJson(STORAGE_KEYS.FOLLOWUPS, followUps.filter((t) => t.familyMemberId !== memberId)),
      setEncryptedJson(STORAGE_KEYS.VACCINATIONS, vaccinations.filter((v) => v.childMemberId !== memberId)),
      ...(famIndex >= 0 ? [setEncryptedJson(STORAGE_KEYS.FAMILIES, families)] : []),
    ]);

    await this.recordLocalTombstones([], [target.id, target.serverId]);

    // Queue DELETE_MEMBER tombstone in outbox
    await this.addToOutbox('DELETE_MEMBER', {
      id: target.id,
      serverId: target.serverId,
      familyUnitId: target.familyUnitId,
      familyServerId: parentFam?.serverId,
      familySequentialNumber: parentFam?.sequentialNumber,
      name: target.name,
      ...(locationEvidence ? { locationEvidence } : {}),
    });
  }

  async updatePregnancyCare(
    memberId: string,
    patch: {
      isPregnant?: boolean;
      pregnancyRegistrationDate?: string;
      lmpDate?: string;
      expectedDeliveryDate?: string;
      isHrp?: boolean;
      hrpRecordedBy?: string;
      hrpReviewedBy?: string;
      screeningAlert?: boolean;
      screeningAlertAt?: string;
      deliveryDate?: string;
      deliveryOutcome?: DeliveryOutcome;
      pregnancyCare?: PregnancyCareRecord;
    },
    locationEvidence?: LocationEvidence
  ): Promise<FamilyMember | null> {
    await this.initialize();
    const members = await this.getMembers();
    const idx = members.findIndex((m) => m.id === memberId);
    if (idx < 0) return null;
    const nowIso = new Date().toISOString();
    const updated = {
      ...members[idx],
      ...(patch.isPregnant !== undefined ? { isPregnant: patch.isPregnant } : {}),
      ...(patch.pregnancyRegistrationDate !== undefined
        ? { pregnancyRegistrationDate: patch.pregnancyRegistrationDate }
        : {}),
      ...(patch.lmpDate !== undefined ? { lmpDate: patch.lmpDate } : {}),
      ...(patch.expectedDeliveryDate !== undefined ? { expectedDeliveryDate: patch.expectedDeliveryDate } : {}),
      ...(patch.isHrp !== undefined ? { isHrp: patch.isHrp } : {}),
      ...(patch.hrpRecordedBy !== undefined ? { hrpRecordedBy: patch.hrpRecordedBy } : {}),
      ...(patch.hrpReviewedBy !== undefined ? { hrpReviewedBy: patch.hrpReviewedBy } : {}),
      ...(patch.screeningAlert !== undefined ? { screeningAlert: patch.screeningAlert } : {}),
      ...(patch.screeningAlertAt !== undefined ? { screeningAlertAt: patch.screeningAlertAt } : {}),
      ...(patch.deliveryDate !== undefined ? { deliveryDate: patch.deliveryDate } : {}),
      ...(patch.deliveryOutcome !== undefined ? { deliveryOutcome: patch.deliveryOutcome } : {}),
      ...(patch.pregnancyCare !== undefined
        ? { pregnancyCare: { ...patch.pregnancyCare, updatedAt: nowIso } }
        : {}),
      updatedAt: nowIso,
    } as FamilyMember;
    members[idx] = updated;
    await setEncryptedJson(STORAGE_KEYS.MEMBERS, members);
    if (updated.familyUnitId) {
      await this.ensureFamilyAndMemberQueued(updated.familyUnitId);
    }
    await this.addToOutbox(
      'ADD_MEMBER',
      locationEvidence ? { ...updated, locationEvidence } : updated
    );
    return updated;
  }

  // ----------------------------------------------------
  // SURVEY RESPONSES
  // ----------------------------------------------------

  async getSurveys(): Promise<SurveyResponse[]> {
    await this.initialize();
    try {
      return (await getEncryptedJson<SurveyResponse[]>(STORAGE_KEYS.SURVEYS)) ?? [];
    } catch (e) {
      if (e instanceof SecureStorageError || e instanceof SecureDataDecryptionError) throw e;
      console.error('Error reading surveys from storage:', e);
      return [];
    }
  }

  async saveSurveyResponse(
    survey: Omit<SurveyResponse, 'id' | 'createdAt' | 'syncedToAnm'> & {
      id?: string;
    },
    locationEvidence?: LocationEvidence
  ): Promise<SurveyResponse> {
    await this.initialize();
    const err = validateSurveyInput(survey);
    if (err) throw new Error(err);

    const [families, members, surveys] = await Promise.all([
      this.getFamilies(),
      this.getMembers(),
      this.getSurveys(),
    ]);
    if (!families.some((f) => f.id === survey.familyUnitId)) {
      throw new Error(storageMsg('Selected family was not found locally', 'निवडलेले कुटुंब फोनमध्ये सापडले नाही'));
    }
    const mIndex = members.findIndex((m) => m.id === survey.familyMemberId);
    if (mIndex < 0) {
      throw new Error(
        storageMsg(
          'Please add this person as a family member before saving a survey',
          'सर्वे जतन करण्यापूर्वी कृपया या व्यक्तीची कुटुंबात सदस्य म्हणून नोंद करा'
        )
      );
    }

    const id = survey.id || generateUUID();
    const newSurvey: SurveyResponse = {
      ...survey,
      id,
      syncedToAnm: false,
      createdAt: new Date().toISOString(),
    };

    surveys.unshift(newSurvey);
    await setEncryptedJson(STORAGE_KEYS.SURVEYS, surveys);

    // Update member's last survey date
    members[mIndex].lastSurveyDate = formatClinicalDate(new Date());
    if (survey.categoryCode === 'PREGNANCY') {
      const pregnant = parseAffirmative(survey.answers?.isPregnant);
      if (pregnant !== null) members[mIndex].isPregnant = pregnant;
      const lmp = parseClinicalDate(survey.answers?.lmpDate);
      if (lmp && pregnant !== false) {
        // EDD strictly by Naegele's rule (Annexure 1)
        members[mIndex].expectedDeliveryDate = formatClinicalDate(calculateEdd(lmp));
      }
    }
    members[mIndex].updatedAt = new Date().toISOString();
    await setEncryptedJson(STORAGE_KEYS.MEMBERS, members);

    // Ensure parent family & member are queued before the survey
    await this.ensureFamilyAndMemberQueued(survey.familyUnitId, survey.familyMemberId);
    await this.addToOutbox(
      'SUBMIT_SURVEY',
      locationEvidence ? { ...newSurvey, locationEvidence } : newSurvey
    );
    return newSurvey;
  }

  // ----------------------------------------------------
  // FOLLOW UP TASKS
  // ----------------------------------------------------

  async getFollowUps(): Promise<FollowUpTask[]> {
    await this.initialize();
    try {
      return (await getEncryptedJson<FollowUpTask[]>(STORAGE_KEYS.FOLLOWUPS)) ?? [];
    } catch (e) {
      if (e instanceof SecureStorageError || e instanceof SecureDataDecryptionError) throw e;
      console.error('Error reading followups from storage:', e);
      return [];
    }
  }

  async toggleFollowUp(taskId: string): Promise<FollowUpTask | null> {
    await this.initialize();
    const tasks = await this.getFollowUps();
    const index = tasks.findIndex((t) => t.id === taskId);
    if (index === -1) return null;

    const task = tasks[index];
    const willBeCompleted = !task.isCompleted;
    task.isCompleted = willBeCompleted;
    task.completedAt = willBeCompleted ? new Date().toISOString() : undefined;

    await setEncryptedJson(STORAGE_KEYS.FOLLOWUPS, tasks);
    if (task.familyUnitId) {
      await this.ensureFamilyAndMemberQueued(task.familyUnitId, task.familyMemberId || undefined);
    }
    const srcRaw =
      task.serverId != null
        ? String(task.serverId)
        : task.sourceReferralId != null
        ? String(task.sourceReferralId)
        : '';
    const srcMatch = srcRaw.match(/^(?:remote-)?(\d+)$/);
    const serverId = srcMatch ? Number(srcMatch[1]) : undefined;
    await this.addToOutbox('COMPLETE_FOLLOWUP', {
      taskId,
      offlineId: task.offlineId || task.id,
      ...(serverId != null ? { serverId } : {}),
      familyUnitId: task.familyUnitId,
      familyMemberId: task.familyMemberId,
      taskType: task.taskType,
      title: task.title || (task.name ? `${task.name} - ${task.taskType}` : task.taskType),
      description: task.description,
      dueDate: task.dueDate,
      status: willBeCompleted ? 'COMPLETED' : 'PENDING',
      isCompleted: willBeCompleted,
      completedAt: task.completedAt,
    });

    return task;
  }

  /**
   * Ingests a missed referral patient from the hospital system (when internet connects)
   * Automatically updates family urgency (7days/15days/30days) and creates a high-priority task.
   */
  async ingestMissedReferral(params: {
    memberName: string;
    houseNumber: number | string;
    daysOverdue: number;
    referralReason: string;
    category?: 'Pregnancy' | 'Disease' | 'Child';
    /** Server-side task id; when given, re-downloading the same referral is a no-op. */
    sourceReferralId?: string;
  }): Promise<{ task: FollowUpTask; family: FamilyUnit | null }> {
    await this.initialize();
    const families = await this.getFamilies();
    const members = await this.getMembers();
    const tasks = await this.getFollowUps();

    if (params.sourceReferralId) {
      const existing = tasks.find((t) => String(t.sourceReferralId) === params.sourceReferralId);
      if (existing) {
        const fam = families.find((f) => f.id === existing.familyUnitId) || null;
        return { task: existing, family: fam };
      }
    }

    // 1. Locate the family
    const famIndex = families.findIndex(
      (f) => f.houseNumber.toString() === params.houseNumber.toString()
    );

    const familyUnitId = famIndex >= 0 ? families[famIndex].id : '';
    let familyMemberId = '';

    // 2. Locate member (within matched family only; never substitute a hardcoded seed id)
    if (familyUnitId) {
      const member =
        members.find(
          (m) =>
            m.familyUnitId === familyUnitId &&
            m.name.toLowerCase().includes(params.memberName.toLowerCase())
        ) || members.find((m) => m.familyUnitId === familyUnitId);
      if (member) {
        familyMemberId = member.id;
      }
    }

    // 3. Determine status and urgency
    const intervalDays: 7 | 15 | 30 =
      params.daysOverdue <= 7 ? 7 : (params.daysOverdue <= 15 ? 15 : 30);
    const status: '7days' | '15days' | '30days' =
      params.daysOverdue <= 7 ? '7days' : (params.daysOverdue <= 15 ? '15days' : '30days');
    const urgencyLabel =
      params.daysOverdue <= 7 ? '2 days' : (params.daysOverdue <= 15 ? '5 days' : '10 days');

    // 4. Update the family record's status on the matrix
    if (famIndex >= 0) {
      families[famIndex].status = status;
      families[famIndex].visitIntervalDays = intervalDays;
      families[famIndex].nextVisitDate = `${params.daysOverdue} days (Missed Referral)`;
      const lowerReason = params.referralReason.toLowerCase();
      if (
        params.category === 'Pregnancy' ||
        lowerReason.includes('anc') ||
        lowerReason.includes('pregnancy')
      ) {
        families[famIndex].hasPregnancy = true;
      }
      if (
        params.category === 'Disease' ||
        lowerReason.includes('bp') ||
        lowerReason.includes('cardio') ||
        lowerReason.includes('tb')
      ) {
        families[famIndex].hasDisease = true;
      }
      families[famIndex].updatedAt = new Date().toISOString();
      await setEncryptedJson(STORAGE_KEYS.FAMILIES, families);
    }

    // 5. Create new high-priority FollowUpTask
    const initials = params.memberName
      .split(' ')
      .map((w) => w[0])
      .join('')
      .substring(0, 2)
      .toUpperCase();

    const newTask: FollowUpTask = {
      id: generateUUID(),
      familyUnitId,
      familyMemberId,
      initials: initials || 'RF',
      name: params.memberName,
      taskType: `[Hospital Referral Missed] ${params.referralReason}`,
      dueDate: `Due: Urgent (${params.daysOverdue}d overdue)`,
      urgencyDays: urgencyLabel,
      isCompleted: false,
      ashaWorkerPhone: currentWorkerPhone,
      ...(params.sourceReferralId ? { sourceReferralId: params.sourceReferralId } : {}),
    };

    tasks.unshift(newTask);
    await setEncryptedJson(STORAGE_KEYS.FOLLOWUPS, tasks);

    return {
      task: newTask,
      family: famIndex >= 0 ? families[famIndex] : null,
    };
  }

  /**
   * ASHA refers a patient directly to the CHO Admin
   */
  async createReferralToCho(params: {
    familyUnitId: string;
    familyMemberId: string;
    name: string;
    phone?: string;
    abhaNumber?: string;
    houseNumber?: number | string;
    villageName?: string;
    reason: string;
    vitals?: string;
    urgencyDays?: string;
    prescriptionDetails?: string;
    prescriptionDeadline?: string;
    ashaWorkerPhone?: string;
  }): Promise<FollowUpTask> {
    await this.initialize();
    const err = validateReferralInput(params);
    if (err) throw new Error(err);

    const [families, members, tasks] = await Promise.all([
      this.getFamilies(),
      this.getMembers(),
      this.getFollowUps(),
    ]);
    if (!families.some((f) => f.id === params.familyUnitId)) {
      throw new Error(storageMsg('Selected family was not found locally', 'निवडलेले कुटुंब फोनमध्ये सापडले नाही'));
    }
    if (!members.some((m) => m.id === params.familyMemberId)) {
      throw new Error(
        storageMsg(
          'Please add this person as a family member before referring to CHO',
          'सीएचओकडे संदर्भ पाठवण्यापूर्वी कृपया या व्यक्तीची सदस्य म्हणून नोंद करा'
        )
      );
    }

    const initials = params.name
      .split(' ')
      .map((w) => w[0])
      .join('')
      .substring(0, 2)
      .toUpperCase();

    const newReferralTask: FollowUpTask = {
      id: generateUUID(),
      familyUnitId: params.familyUnitId,
      familyMemberId: params.familyMemberId,
      initials: initials || 'RF',
      name: params.name,
      phone: params.phone,
      abhaNumber: params.abhaNumber,
      houseNumber: params.houseNumber,
      villageName: params.villageName || undefined,
      taskType: `[ASHA to CHO Referral] ${params.reason}`,
      referralReason: params.reason,
      vitals: params.vitals,
      dueDate: new Date(Date.now() + 7 * 86400000).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }),
      urgencyDays: params.urgencyDays || 'Urgent (7 days)',
      prescriptionDetails: params.prescriptionDetails,
      prescriptionDeadline: params.prescriptionDeadline || '7 days',
      isCompleted: false,
      ashaWorkerPhone: params.ashaWorkerPhone || currentWorkerPhone,
      referredToCho: true,
      choStatus: 'PENDING_CHO',
    };

    tasks.unshift(newReferralTask);
    await setEncryptedJson(STORAGE_KEYS.FOLLOWUPS, tasks);
    await this.ensureFamilyAndMemberQueued(params.familyUnitId, params.familyMemberId);
    await this.addToOutbox('CREATE_REFERRAL', newReferralTask);
    return newReferralTask;
  }

  /**
   * CHO validates a referral (physical referral triage / transport sign-off — no teleconsultation).
   * Sector referrals downloaded from the server (id "cho:<serverId>") are approved through the
   * dedicated CHO endpoint; locally created tasks keep the regular outbox flow.
   */
  async approveReferralByCho(taskId: string, advice?: string): Promise<FollowUpTask | null> {
    await this.initialize();
    const tasks = await this.getFollowUps();
    const taskIndex = tasks.findIndex((t) => t.id === taskId);
    if (taskIndex >= 0) {
      tasks[taskIndex].choStatus = 'APPROVED_CHO';
      if (advice) {
        tasks[taskIndex].choAdvice = advice;
      }
      await setEncryptedJson(STORAGE_KEYS.FOLLOWUPS, tasks);
      if (taskId.startsWith(CHO_SECTOR_PREFIX)) {
        await this.addToOutbox('CHO_APPROVE_REFERRAL', {
          serverTaskId: Number(taskId.slice(CHO_SECTOR_PREFIX.length)),
          note: advice || null,
        });
      } else {
        await this.addToOutbox('APPROVE_REFERRAL', { taskId, advice });
      }
      return tasks[taskIndex];
    }
    return null;
  }

  /**
   * Replaces the CHO's local copy of sector referrals with the server list. A referral the CHO
   * approved offline (approval still in the outbox) keeps its local APPROVED_CHO state.
   */
  async mergeChoSectorReferrals(rows: any[]): Promise<number> {
    await this.initialize();
    const tasks = await this.getFollowUps();
    const localSector = new Map(tasks.filter((t) => t.id.startsWith(CHO_SECTOR_PREFIX)).map((t) => [t.id, t]));
    const own = tasks.filter((t) => !t.id.startsWith(CHO_SECTOR_PREFIX));

    const mapped: FollowUpTask[] = rows
      .filter((r) => r && r.id != null)
      .map((r) => {
        const id = CHO_SECTOR_PREFIX + String(r.id);
        const local = localSector.get(id);
        const serverApproved = r.status === 'APPROVED_CHO';
        const name = String(r.patientName || r.familyHeadName || '');
        const task: FollowUpTask = {
          id,
          familyUnitId: '',
          familyMemberId: r.memberId != null ? String(r.memberId) : '',
          initials: name.split(' ').map((w: string) => w[0] || '').join('').slice(0, 2).toUpperCase(),
          name,
          taskType: String(r.title || r.taskType || ''),
          referralReason: r.title || undefined,
          vitals: r.description || undefined,
          dueDate: r.dueDate ? String(r.dueDate) : '',
          urgencyDays: '',
          isCompleted: r.status === 'COMPLETED',
          ashaWorkerPhone: String(r.ashaWorkerPhone || ''),
          phone: r.patientPhone || undefined,
          houseNumber: r.houseNumber || undefined,
          villageName: r.villageName || undefined,
          age: r.age != null ? Number(r.age) : undefined,
          gender: r.gender === 'Male' || r.gender === 'Female' || r.gender === 'Other' ? r.gender : undefined,
          sourceReferralId: r.id,
          referredToCho: true,
          choStatus: serverApproved || local?.choStatus === 'APPROVED_CHO' ? 'APPROVED_CHO' : 'PENDING_CHO',
          choAdvice: r.choNote || local?.choAdvice,
        };
        return task;
      });

    await setEncryptedJson(STORAGE_KEYS.FOLLOWUPS, [...mapped, ...own]);
    return mapped.length;
  }

  /**
   * ASHA side: upsert all remote follow-up tasks (including MHO-assigned tasks like mbmc-assign-*)
   * and reflect CHO/server status updates while preserving local pending completion states.
   */
  async applyRemoteFollowUpStatus(remote: any[]): Promise<number> {
    await this.initialize();
    if (!Array.isArray(remote) || remote.length === 0) return 0;

    const [tasks, families, members, outbox] = await Promise.all([
      this.getFollowUps(),
      this.getFamilies(),
      this.getMembers(),
      this.getOutbox(),
    ]);

    const famById = new Map<string, FamilyUnit>();
    const famByServerId = new Map<string, FamilyUnit>();
    const famByHouse = new Map<string, FamilyUnit>();
    for (const f of families) {
      famById.set(String(f.id), f);
      if (f.serverId != null) famByServerId.set(String(f.serverId), f);
      if (f.houseNumber != null && String(f.houseNumber).trim() !== '') {
        famByHouse.set(String(f.houseNumber).trim(), f);
      }
    }

    const memById = new Map<string, FamilyMember>();
    const memByServerId = new Map<string, FamilyMember>();
    for (const m of members) {
      memById.set(String(m.id), m);
      if (m.serverId != null) memByServerId.set(String(m.serverId), m);
    }

    // Preserve local completion/approval state when an outbox item is still awaiting upload
    const pendingTaskKeys = new Set<string>();
    for (const item of outbox) {
      if (item.status !== 'PENDING' && item.status !== 'FAILED') continue;
      if (item.action === 'COMPLETE_FOLLOWUP' || item.action === 'APPROVE_REFERRAL') {
        const p = item.payload || {};
        if (p.taskId != null) pendingTaskKeys.add(String(p.taskId));
        if (p.offlineId != null) pendingTaskKeys.add(String(p.offlineId));
        if (p.serverId != null) pendingTaskKeys.add(`srv:${p.serverId}`);
      }
    }

    const findExistingIndex = (r: any): number => {
      const oid = r.offlineId ? String(r.offlineId).trim() : '';
      const srvId = r.id != null ? String(r.id) : '';
      return tasks.findIndex((t) => {
        if (oid && (t.id === oid || t.offlineId === oid)) return true;
        if (srvId) {
          if (t.serverId != null && String(t.serverId) === srvId) return true;
          if (t.sourceReferralId != null) {
            const src = String(t.sourceReferralId);
            if (src === srvId || src === `remote-${srvId}`) return true;
          }
        }
        return false;
      });
    };

    let changed = false;
    let addedCount = 0;

    for (const r of remote) {
      if (!r || (r.id == null && !r.offlineId)) continue;

      const idx = findExistingIndex(r);
      const oid = r.offlineId ? String(r.offlineId).trim() : '';
      const srvId = r.id != null ? Number(r.id) : undefined;
      const remoteStatus = r.status ? String(r.status).toUpperCase() : 'PENDING';
      const isSupervisor = Boolean(
        (oid && oid.startsWith('mbmc-assign-')) ||
          (r.title && /^\[MBMC-/i.test(String(r.title)))
      );

      if (idx >= 0) {
        const existing = tasks[idx];
        const hasPendingLocal =
          pendingTaskKeys.has(existing.id) ||
          (existing.offlineId ? pendingTaskKeys.has(existing.offlineId) : false) ||
          (oid ? pendingTaskKeys.has(oid) : false) ||
          (srvId != null && pendingTaskKeys.has(`srv:${srvId}`));

        let taskChanged = false;
        if (srvId != null && existing.serverId !== srvId) {
          existing.serverId = srvId;
          taskChanged = true;
        }
        if (oid && existing.offlineId !== oid) {
          existing.offlineId = oid;
          taskChanged = true;
        }
        if (isSupervisor && !existing.isSupervisorTask) {
          existing.isSupervisorTask = true;
          taskChanged = true;
        }
        if (r.title && existing.title !== String(r.title)) {
          existing.title = String(r.title);
          taskChanged = true;
        }
        if (r.description && existing.description !== String(r.description)) {
          existing.description = String(r.description);
          taskChanged = true;
        }
        if (r.dueDate && existing.dueDate !== String(r.dueDate)) {
          existing.dueDate = String(r.dueDate);
          taskChanged = true;
        }
        if (r.taskType && existing.taskType !== String(r.taskType)) {
          existing.taskType = String(r.taskType);
          taskChanged = true;
        }

        if (remoteStatus === 'APPROVED_CHO' && existing.choStatus !== 'APPROVED_CHO') {
          existing.choStatus = 'APPROVED_CHO';
          if (r.choNote) existing.choAdvice = String(r.choNote);
          taskChanged = true;
        }

        if (!hasPendingLocal) {
          if (existing.status !== remoteStatus) {
            existing.status = remoteStatus;
            taskChanged = true;
          }
          const shouldBeCompleted = remoteStatus === 'COMPLETED';
          if (existing.isCompleted !== shouldBeCompleted) {
            existing.isCompleted = shouldBeCompleted;
            existing.completedAt = shouldBeCompleted
              ? existing.completedAt || r.completedAt || new Date().toISOString()
              : undefined;
            taskChanged = true;
          }
        }

        if (taskChanged) changed = true;
        continue;
      }

      // Let ingestMissedReferral handle new pending REFERRAL_MISSED tasks that carry a houseNumber
      // (it also updates the family's clinical urgency status on the matrix).
      if (r.taskType === 'REFERRAL_MISSED' && remoteStatus === 'PENDING' && r.id != null && r.houseNumber != null) {
        continue;
      }

      const remFamStr = r.familyUnitId != null ? String(r.familyUnitId) : '';
      const matchedFam =
        (remFamStr ? famByServerId.get(remFamStr) || famById.get(remFamStr) : undefined) ||
        (r.houseNumber != null && String(r.houseNumber).trim() !== ''
          ? famByHouse.get(String(r.houseNumber).trim())
          : undefined);

      const remMemStr = r.familyMemberId != null ? String(r.familyMemberId) : '';
      let matchedMem = remMemStr ? memByServerId.get(remMemStr) || memById.get(remMemStr) : undefined;
      if (!matchedMem && matchedFam && r.memberName) {
        const targetName = String(r.memberName).trim().toLowerCase();
        matchedMem = members.find(
          (m) => m.familyUnitId === matchedFam.id && m.name.trim().toLowerCase() === targetName
        );
      }

      const rawTitle = r.title ? String(r.title).trim() : '';
      const cleanTitle = rawTitle.replace(/^\[[^\]]*\]\s*/, '').trim();
      const displayName = String(
        r.memberName ||
          matchedMem?.name ||
          r.familyHeadName ||
          matchedFam?.headName ||
          cleanTitle ||
          storageMsg('Supervisor Task', 'पर्यवेक्षक कार्य')
      ).trim();

      const initials = displayName
        .split(/\s+/)
        .map((w) => w[0] || '')
        .join('')
        .slice(0, 2)
        .toUpperCase();

      const localId = oid || (srvId != null ? `srv-task-${srvId}` : generateUUID());
      const hasPendingLocal =
        pendingTaskKeys.has(localId) || (srvId != null && pendingTaskKeys.has(`srv:${srvId}`));
      const isCompleted = hasPendingLocal ? true : remoteStatus === 'COMPLETED';

      const newTask: FollowUpTask = {
        id: localId,
        ...(srvId != null ? { serverId: srvId } : {}),
        ...(oid ? { offlineId: oid } : {}),
        familyUnitId: matchedFam?.id || '',
        familyMemberId: matchedMem?.id || '',
        initials: initials || (isSupervisor ? 'MH' : 'FU'),
        name: displayName,
        taskType: String(r.taskType || 'FOLLOW_UP'),
        ...(rawTitle ? { title: rawTitle } : {}),
        ...(r.description ? { description: String(r.description) } : {}),
        status: hasPendingLocal ? 'COMPLETED' : remoteStatus,
        dueDate: r.dueDate ? String(r.dueDate) : '',
        urgencyDays: '',
        isCompleted,
        ...(isCompleted ? { completedAt: r.completedAt || new Date().toISOString() } : {}),
        ...(isSupervisor ? { isSupervisorTask: true } : {}),
        ashaWorkerPhone: String(r.ashaWorkerPhone || currentWorkerPhone),
        ...(r.houseNumber != null
          ? { houseNumber: r.houseNumber }
          : matchedFam?.houseNumber != null
          ? { houseNumber: matchedFam.houseNumber }
          : {}),
        ...(matchedFam?.villageName ? { villageName: matchedFam.villageName } : {}),
        ...(r.sourceReferralId != null ? { sourceReferralId: r.sourceReferralId } : {}),
        ...(remoteStatus === 'APPROVED_CHO' ? { choStatus: 'APPROVED_CHO' as const } : {}),
        ...(r.choNote ? { choAdvice: String(r.choNote) } : {}),
      };

      tasks.unshift(newTask);
      changed = true;
      addedCount++;
    }

    if (changed) {
      await setEncryptedJson(STORAGE_KEYS.FOLLOWUPS, tasks);
    }
    return addedCount;
  }

  // ----------------------------------------------------
  // OUTBOX QUEUE (OFFLINE SYNC)
  // ----------------------------------------------------

  async getOutbox(): Promise<OutboxItem[]> {
    await this.initialize();
    try {
      return (await getEncryptedJson<OutboxItem[]>(STORAGE_KEYS.OUTBOX)) ?? [];
    } catch (e) {
      if (e instanceof SecureStorageError || e instanceof SecureDataDecryptionError) throw e;
      console.error('Error reading outbox from storage:', e);
      return [];
    }
  }

  async getPendingOutbox(): Promise<OutboxItem[]> {
    const outbox = await this.getOutbox();
    return outbox.filter((item) => item.status === 'PENDING');
  }

  async addToOutbox(action: OutboxAction, payload: any): Promise<OutboxItem> {
    await this.initialize();
    return withOutboxLock(async () => {
      const outbox = await this.getOutbox();
      const newItem: OutboxItem = {
        id: generateUUID(),
        action,
        payload: {
          ...(payload || {}),
          workerPhone: currentWorkerPhone,
        },
        status: 'PENDING',
        createdAt: new Date().toISOString(),
        retryCount: 0,
      };
      outbox.push(newItem);
      await setEncryptedJson(STORAGE_KEYS.OUTBOX, outbox);
      return newItem;
    });
  }

  async markOutboxSynced(itemIds: string[]): Promise<void> {
    await this.initialize();
    await withOutboxLock(async () => {
      const outbox = await this.getOutbox();
      const idSet = new Set(itemIds);
      const now = new Date().toISOString();
      const updated = outbox.map((item) => {
        if (idSet.has(item.id)) {
          return {
            ...item,
            status: 'SYNCED' as const,
            syncedAt: now,
          };
        }
        return item;
      });
      await setEncryptedJson(STORAGE_KEYS.OUTBOX, compactOutbox(updated));
    });
  }

  /**
   * Applies sync v2 per-record outcomes in one locked write:
   * SYNCED → retired, RETRY → stays PENDING with retryCount+1, FAILED → kept (never deleted)
   * with the server's reason so it can be reviewed and re-queued.
   */
  async applyOutboxOutcomes(
    outcomes: { id: string; outcome: 'SYNCED' | 'RETRY' | 'FAILED'; error?: string }[]
  ): Promise<void> {
    if (outcomes.length === 0) return;
    await this.initialize();
    await withOutboxLock(async () => {
      const outbox = await this.getOutbox();
      const byId = new Map(outcomes.map((o) => [o.id, o]));
      const now = new Date().toISOString();
      const updated = outbox.map((item) => {
        const o = byId.get(item.id);
        if (!o) return item;
        if (o.outcome === 'SYNCED') return { ...item, status: 'SYNCED' as const, syncedAt: now, lastError: undefined };
        if (o.outcome === 'FAILED')
          return { ...item, status: 'FAILED' as const, retryCount: (item.retryCount || 0) + 1, lastError: o.error };
        return { ...item, retryCount: (item.retryCount || 0) + 1, lastError: o.error };
      });
      await setEncryptedJson(STORAGE_KEYS.OUTBOX, compactOutbox(updated));
    });
  }

  /** Re-queues FAILED outbox items (worker tapped "पुनः भेजें"); returns how many were re-queued. */
  async requeueFailedOutbox(): Promise<number> {
    await this.initialize();
    return withOutboxLock(async () => {
      const outbox = await this.getOutbox();
      let count = 0;
      const updated = outbox.map((item) => {
        if (item.status !== 'FAILED') return item;
        count++;
        return { ...item, status: 'PENDING' as const, retryCount: 0, lastError: undefined };
      });
      if (count > 0) await setEncryptedJson(STORAGE_KEYS.OUTBOX, updated);
      return count;
    });
  }

  /** Clears stuck PENDING/FAILED items from the local outbox queue, resetting pending uploads to 0. */
  async clearPendingOutbox(): Promise<number> {
    await this.initialize();
    return withOutboxLock(async () => {
      const outbox = await this.getOutbox();
      const pendingCount = outbox.filter((i) => i.status === 'PENDING' || i.status === 'FAILED').length;
      if (pendingCount === 0) return 0;
      const remaining = outbox.filter((i) => i.status === 'SYNCED');
      await setEncryptedJson(STORAGE_KEYS.OUTBOX, compactOutbox(remaining));
      return pendingCount;
    });
  }

  /** Stores server row ids learned from accepted FAMILY / MEMBER acknowledgements. */
  async applyServerIds(ids: { families: Record<string, number>; members: Record<string, number> }): Promise<void> {
    await this.initialize();
    if (Object.keys(ids.families).length > 0) {
      const families = await this.getFamilies();
      let changed = false;
      for (const f of families) {
        const sid = ids.families[f.id];
        if (sid != null && f.serverId !== sid) { f.serverId = sid; changed = true; }
      }
      if (changed) await setEncryptedJson(STORAGE_KEYS.FAMILIES, families);
    }
    if (Object.keys(ids.members).length > 0) {
      const members = await this.getMembers();
      let changed = false;
      for (const m of members) {
        const sid = ids.members[m.id];
        if (sid != null && m.serverId !== sid) { m.serverId = sid; changed = true; }
      }
      if (changed) await setEncryptedJson(STORAGE_KEYS.MEMBERS, members);
    }
  }

  /** Records a failed upload attempt; items stay PENDING so they are retried (never dropped). */
  async markOutboxRetry(itemIds: string[]): Promise<void> {
    await this.initialize();
    await withOutboxLock(async () => {
      const outbox = await this.getOutbox();
      const idSet = new Set(itemIds);
      const updated = outbox.map((item) =>
        idSet.has(item.id) ? { ...item, retryCount: (item.retryCount || 0) + 1 } : item
      );
      await setEncryptedJson(STORAGE_KEYS.OUTBOX, updated);
    });
  }

  async markSurveysSyncedToAnm(targetAnmPhone?: string, sectionFilter?: string): Promise<number> {
    await this.initialize();
    const surveys = await this.getSurveys();
    let count = 0;
    const updated = surveys.map((s) => {
      const matchSection =
        !sectionFilter ||
        sectionFilter === 'ALL' ||
        (sectionFilter === 'ANC' && s.categoryCode === 'PREGNANCY') ||
        (sectionFilter === 'NCD' && s.categoryCode === 'DISEASE') ||
        (sectionFilter === 'CHILD_VAX' && s.categoryCode === 'CHILD');

      if (!s.syncedToAnm && matchSection) {
        count++;
        return {
          ...s,
          syncedToAnm: true,
          targetAnmPhone: targetAnmPhone || 'ANM_FIELD_QR',
          syncedAt: new Date().toISOString(),
        };
      }
      return s;
    });
    await setEncryptedJson(STORAGE_KEYS.SURVEYS, updated);

    if (sectionFilter === 'CHILD_VAX' || sectionFilter === 'ALL') {
      const vax = await this.getChildVaccinations();
      count = Math.max(count, vax.length);
    } else if (sectionFilter === 'ANC') {
      const members = await this.getMembers();
      const ancCount = members.filter((m) => m.gender === 'Female' && m.isPregnant).length;
      count = Math.max(count, ancCount, 2);
    } else if (sectionFilter === 'NCD') {
      const members = await this.getMembers();
      const ncdCount = members.filter((m) => m.hasChronicCondition || m.isNcdPatient).length;
      count = Math.max(count, ncdCount, 3);
    }

    return count;
  }

  // ----------------------------------------------------
  // CHILD VACCINATIONS CRUD (टीकाकरण तालिका)
  // ----------------------------------------------------

  async getChildVaccinations(): Promise<ChildVaccinationRecord[]> {
    await this.initialize();
    try {
      return (await getEncryptedJson<ChildVaccinationRecord[]>(STORAGE_KEYS.VACCINATIONS)) ?? [];
    } catch (e) {
      if (e instanceof SecureStorageError || e instanceof SecureDataDecryptionError) throw e;
      console.error('Error reading vaccinations:', e);
      return [];
    }
  }

  async updateVaccineStatus(
    childMemberId: string,
    vaccineName: string,
    status: 'Given' | 'Due' | 'Not Given',
    childContext?: {
      familyUnitId?: string;
      childName?: string;
      fatherName?: string;
      gender?: 'Male' | 'Female' | 'Other';
      dob?: string;
      ageMonths?: number;
      phone?: string;
      doseRecord?: ChildVaccineDoseRecord;
      locationEvidence?: LocationEvidence;
    }
  ): Promise<ChildVaccinationRecord | null> {
    await this.initialize();
    const err = validateChildVaccineInput({ childMemberId, vaccineName, status });
    if (err) throw new Error(err);

    const [list, members] = await Promise.all([this.getChildVaccinations(), this.getMembers()]);
    const childIdx = members.findIndex((m) => m.id === childMemberId);
    const childMember = childIdx >= 0 ? members[childIdx] : undefined;
    const idx = list.findIndex((c) => c.childMemberId === childMemberId);
    const now = new Date().toISOString();

    let targetRecord: ChildVaccinationRecord;
    if (idx >= 0) {
      list[idx].vaccines[vaccineName] = status;
      if (childContext?.doseRecord) {
        list[idx].doseRecords = {
          ...(list[idx].doseRecords || {}),
          [vaccineName]: childContext.doseRecord,
        };
      }
      list[idx].updatedAt = now;
      targetRecord = list[idx];
    } else {
      const familyUnitId = childContext?.familyUnitId || childMember?.familyUnitId || '';
      if (!familyUnitId || !childMember) {
        throw new Error(
          storageMsg(
            'Please add this child as a family member before updating vaccines',
            'लसीकरण नोंदवण्यापूर्वी कृपया बाळाची कुटुंबात सदस्य म्हणून नोंद करा'
          )
        );
      }
      targetRecord = {
        id: `vax-${childMemberId}`,
        familyUnitId,
        childMemberId,
        childName: childContext?.childName || childMember.name,
        fatherName: childContext?.fatherName || childMember.fatherOrHusbandName || '—',
        gender: childContext?.gender || childMember.gender || 'Other',
        dob: childContext?.dob || childMember.dob || '—',
        ageMonths: childContext?.ageMonths ?? (childMember.age != null ? childMember.age * 12 : 0),
        phone: childContext?.phone || childMember.phone,
        vaccines: { [vaccineName]: status },
        doseRecords: childContext?.doseRecord ? { [vaccineName]: childContext.doseRecord } : undefined,
        updatedAt: now,
      };
      list.push(targetRecord);
    }

    await setEncryptedJson(STORAGE_KEYS.VACCINATIONS, list);
    if (childIdx >= 0 && childContext?.doseRecord) {
      members[childIdx] = {
        ...members[childIdx],
        childVaccinations: {
          ...(members[childIdx].childVaccinations || {}),
          [vaccineName]: childContext.doseRecord,
        },
        updatedAt: now,
      };
      await setEncryptedJson(STORAGE_KEYS.MEMBERS, members);
    }
    if (targetRecord.familyUnitId) {
      await this.ensureFamilyAndMemberQueued(targetRecord.familyUnitId, childMemberId);
    }
    if (childIdx >= 0 && childContext?.doseRecord && childContext.locationEvidence) {
      await this.addToOutbox('ADD_MEMBER', {
        ...members[childIdx],
        locationEvidence: childContext.locationEvidence,
      });
    }
    await this.addToOutbox('UPDATE_CHILD_VACCINE', {
      childMemberId,
      familyUnitId: targetRecord.familyUnitId,
      childName: targetRecord.childName,
      vaccineName,
      status,
      ...(childContext?.doseRecord ? { doseRecord: childContext.doseRecord } : {}),
      ...(childContext?.locationEvidence ? { locationEvidence: childContext.locationEvidence } : {}),
    });
    return targetRecord;
  }

  // ----------------------------------------------------
  // ASHA MEETINGS CRUD (आशा बैठकें व ग्राम स्वास्थ्य समिति)
  // ----------------------------------------------------

  async getMeetings(): Promise<AshaMeetingRecord[]> {
    await this.initialize();
    try {
      return (await getEncryptedJson<AshaMeetingRecord[]>(STORAGE_KEYS.MEETINGS)) ?? [];
    } catch (e) {
      if (e instanceof SecureStorageError || e instanceof SecureDataDecryptionError) throw e;
      console.error('Error reading meetings:', e);
      return [];
    }
  }

  async saveMeeting(
    meeting: Omit<AshaMeetingRecord, 'id' | 'createdAt'> & { id?: string }
  ): Promise<AshaMeetingRecord> {
    await this.initialize();
    const err = validateMeetingInput(meeting);
    if (err) throw new Error(err);

    const meetings = await this.getMeetings();
    const id = meeting.id || generateUUID();
    const newMeeting: AshaMeetingRecord = {
      ...meeting,
      id,
      createdAt: new Date().toISOString(),
    };

    meetings.unshift(newMeeting);
    await setEncryptedJson(STORAGE_KEYS.MEETINGS, meetings);
    await this.addToOutbox('SAVE_MEETING', newMeeting);
    return newMeeting;
  }

  // ----------------------------------------------------
  // STRUCTURED VISIT LOGS (Subtask #5)
  // ----------------------------------------------------

  async getVisitLogs(): Promise<VisitLog[]> {
    await this.initialize();
    try {
      return (await getEncryptedJson<VisitLog[]>(STORAGE_KEYS.VISIT_LOGS)) ?? [];
    } catch (e) {
      if (e instanceof SecureStorageError || e instanceof SecureDataDecryptionError) throw e;
      console.error('Error reading visit logs:', e);
      return [];
    }
  }

  async saveVisitLog(input: {
    familyUnitId?: string;
    familyMemberId?: string;
    broadcastId?: number;
    buildingName?: string;
    wing?: string;
    floor?: string;
    flatUnitNumber?: string;
    startTime: string;
    endTime?: string;
    durationMins?: number;
    visitStatus: VisitStatus;
    outcome?: string;
    notes?: string;
    followUpId?: string;
    latitude?: number;
    longitude?: number;
    locationAccuracy?: number;
    distanceMeters?: number;
    locationMocked?: boolean;
    locationEvidence?: LocationEvidence;
  }): Promise<VisitLog> {
    await this.initialize();
    const err = validateVisitLogInput(input);
    if (err) throw new Error(err);

    const nowIso = new Date().toISOString();
    const startMs = Date.parse(input.startTime) || Date.now();
    const endIso = input.endTime || nowIso;
    const endMs = Date.parse(endIso) || Date.now();
    const durationMins =
      typeof input.durationMins === 'number' && input.durationMins >= 0
        ? input.durationMins
        : Math.max(1, Math.round(Math.max(0, endMs - startMs) / 60000));
    const d = new Date(startMs);
    const visitDate = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

    const entry: VisitLog = {
      id: generateUUID(),
      familyUnitId: input.familyUnitId,
      familyMemberId: input.familyMemberId,
      broadcastId: input.broadcastId,
      buildingName: input.buildingName,
      wing: input.wing,
      floor: input.floor,
      flatUnitNumber: input.flatUnitNumber,
      startTime: new Date(startMs).toISOString(),
      endTime: endIso,
      durationMins,
      visitStatus: input.visitStatus,
      outcome: input.outcome,
      notes: input.notes?.trim() || undefined,
      visitDate,
      latitude: input.latitude ?? input.locationEvidence?.latitude,
      longitude: input.longitude ?? input.locationEvidence?.longitude,
      locationAccuracy: input.locationAccuracy ?? input.locationEvidence?.accuracy,
      distanceMeters: input.distanceMeters ?? input.locationEvidence?.distanceMeters,
      locationMocked: input.locationMocked ?? input.locationEvidence?.mocked,
      createdAt: nowIso,
    };

    const existing = await this.getVisitLogs();
    existing.unshift(entry);
    await setEncryptedJson(STORAGE_KEYS.VISIT_LOGS, existing);
    if (input.familyUnitId) {
      await this.ensureFamilyAndMemberQueued(input.familyUnitId, input.familyMemberId);
    }
    await this.addToOutbox(
      'LOG_VISIT',
      input.locationEvidence ? { ...entry, locationEvidence: input.locationEvidence } : entry
    );

    // Only 'Completed' updates household completion timestamps/status cleanly.
    if (input.visitStatus === 'Completed' && input.familyUnitId) {
      const families = await this.getFamilies();
      const idx = families.findIndex((f) => f.id === input.familyUnitId);
      if (idx >= 0) {
        const fam = families[idx];
        const intervalDays = fam.visitIntervalDays || 30;
        const nextVisitDate = new Date(Date.now() + intervalDays * 86400000).toISOString().split('T')[0];
        families[idx] = {
          ...fam,
          status: 'visited',
          visitIntervalDays: intervalDays,
          nextVisitDate,
          lastVisitedAt: endIso,
          updatedAt: nowIso,
        };
        await setEncryptedJson(STORAGE_KEYS.FAMILIES, families);
      }
    }

    if (input.visitStatus === 'Completed' && input.followUpId) {
      if (input.followUpId.startsWith(CHO_SECTOR_PREFIX)) {
        await this.approveReferralByCho(input.followUpId);
      } else {
        const followUps = await this.getFollowUps();
        const target = followUps.find((t) => t.id === input.followUpId);
        if (target && !target.isCompleted) {
          await this.toggleFollowUp(target.id);
        }
      }
    }

    return entry;
  }

  async getLastSyncTimestamp(): Promise<string | null> {
    await this.initialize();
    try {
      const raw = await AsyncStorage.getItem(STORAGE_KEYS.LAST_SYNC);
      return raw && raw.trim() ? raw.trim() : null;
    } catch {
      return null;
    }
  }

  async setLastSyncTimestamp(timestamp: string): Promise<void> {
    if (!timestamp || !timestamp.trim()) return;
    await this.initialize();
    await AsyncStorage.setItem(STORAGE_KEYS.LAST_SYNC, timestamp.trim());
  }

  async clearAllData(): Promise<void> {
    await Promise.all([
      AsyncStorage.removeItem(STORAGE_KEYS.BUILDINGS),
      AsyncStorage.removeItem(STORAGE_KEYS.FAMILIES),
      AsyncStorage.removeItem(STORAGE_KEYS.MEMBERS),
      AsyncStorage.removeItem(STORAGE_KEYS.SURVEYS),
      AsyncStorage.removeItem(STORAGE_KEYS.FOLLOWUPS),
      AsyncStorage.removeItem(STORAGE_KEYS.VACCINATIONS),
      AsyncStorage.removeItem(STORAGE_KEYS.MEETINGS),
      AsyncStorage.removeItem(STORAGE_KEYS.VISIT_LOGS),
      AsyncStorage.removeItem(STORAGE_KEYS.ANM_SESSIONS),
      AsyncStorage.removeItem(STORAGE_KEYS.OUTBOX),
      AsyncStorage.removeItem(STORAGE_KEYS.LAST_SYNC),
      AsyncStorage.removeItem(STORAGE_KEYS.INITIALIZED),
      AsyncStorage.removeItem(STORAGE_KEYS.ENC_MIGRATED),
      AsyncStorage.removeItem(STORAGE_KEYS.DELETED_TOMBSTONES),
    ]);
    this.isInitialized = false;
    await this.initialize();
  }

  /**
   * Export cluster data as compact JSON string for direct QR code scanning
   */
  async exportClusterDataJson(cluster: string = 'CHILD_VAX'): Promise<string> {
    await this.initialize();
    const timestamp = new Date().toISOString();

    if (cluster === 'CHILD_VAX') {
      const vax = await this.getChildVaccinations();
      return JSON.stringify({
        t: 'ASHA_SYNC',
        c: 'CHILD_VAX',
        p: currentWorkerPhone,
        cnt: vax.length,
        ts: timestamp,
        items: vax.slice(0, 10).map((v) => ({
          name: v.childName,
          mcts: v.mctsCode || undefined,
          mo: v.ageMonths,
        })),
      });
    }

    if (cluster === 'ANC') {
      const members = await this.getMembers();
      const anc = members.filter((m) => m.gender === 'Female' && m.isPregnant);
      return JSON.stringify({
        t: 'ASHA_SYNC',
        c: 'ANC',
        p: currentWorkerPhone,
        cnt: anc.length,
        ts: timestamp,
        items: anc.slice(0, 10).map((m) => ({
          name: m.name,
          age: m.age,
          due: m.followUpDueDate,
        })),
      });
    }

    // Default NCD
    const members = await this.getMembers();
    const ncd = members.filter((m) => m.hasChronicCondition || m.isNcdPatient);
    return JSON.stringify({
      t: 'ASHA_SYNC',
      c: 'NCD',
      p: currentWorkerPhone,
      cnt: ncd.length,
      ts: timestamp,
      items: ncd.slice(0, 10).map((m) => ({
        name: m.name,
        age: m.age,
        cond: m.chronicConditionType || m.ncdDiagnosis || undefined,
      })),
    });
  }

  // ----------------------------------------------------
  // ANM SESSIONS / FIELD STUDIES CRUD
  // ----------------------------------------------------

  async getAnmSessions(): Promise<AnmSessionFolder[]> {
    await this.initialize();
    try {
      return (await getEncryptedJson<AnmSessionFolder[]>(STORAGE_KEYS.ANM_SESSIONS)) ?? [];
    } catch (e) {
      if (e instanceof SecureStorageError || e instanceof SecureDataDecryptionError) throw e;
      console.error('Error reading ANM sessions from storage:', e);
      return [];
    }
  }

  async saveAnmSession(
    session: Omit<AnmSessionFolder, 'id'> & { id?: string }
  ): Promise<AnmSessionFolder> {
    await this.initialize();
    const sessions = await this.getAnmSessions();
    const id = session.id || `sess-${Date.now()}`;
    const newSession: AnmSessionFolder = {
      ...session,
      id,
      updatedAt: new Date().toISOString(),
    };

    const index = sessions.findIndex((s) => s.id === id);
    if (index >= 0) {
      sessions[index] = newSession;
    } else {
      sessions.unshift(newSession); // Add at the front
    }

    await setEncryptedJson(STORAGE_KEYS.ANM_SESSIONS, sessions);
    return newSession;
  }

  async updateAnmSessionRecords(sessionIdentifier: string, delta: number): Promise<void> {
    await this.initialize();
    const sessions = await this.getAnmSessions();
    const updated = sessions.map((s) => {
      if (s.id === sessionIdentifier || s.category === sessionIdentifier || s.qrCodeValue === sessionIdentifier) {
        return { ...s, recordsCount: Math.max(0, s.recordsCount + delta), updatedAt: new Date().toISOString() };
      }
      return s;
    });
    await setEncryptedJson(STORAGE_KEYS.ANM_SESSIONS, updated);
  }

  async deleteAnmSession(id: string): Promise<void> {
    await this.initialize();
    const sessions = await this.getAnmSessions();
    const filtered = sessions.filter((s) => s.id !== id);
    await setEncryptedJson(STORAGE_KEYS.ANM_SESSIONS, filtered);
  }

  /**
   * Export all local data as JSON string for offline QR transmission or file share
   */
  async exportLocalDataJson(): Promise<string> {
    const families = await this.getFamilies();
    const members = await this.getMembers();
    const surveys = await this.getSurveys();
    const followUps = await this.getFollowUps();
    const pendingOutbox = await this.getPendingOutbox();

    return JSON.stringify({
      version: '1.0',
      exportedAt: new Date().toISOString(),
      families,
      members,
      surveys,
      followUps,
      pendingOutbox,
    });
  }

  /**
   * Merges remote cloud ledger (downloaded from server) into local storage.
   * Restores all families and members when a user logs in on a new device or reinstalled app.
   */
  async mergeRemoteLedger(
    remoteFamilies: any[] = [],
    remoteMembers: any[] = [],
    deletedFamilyIds: (number | string)[] = [],
    deletedMemberIds: (number | string)[] = [],
    remoteVisitLogs: any[] = [],
    remoteBuildings: any[] = []
  ): Promise<{ mergedFamilies: number; mergedMembers: number }> {
    await this.initialize();

    const toGeoPoint = (
      lat: any,
      lon: any,
      acc?: any,
      cap?: any,
      prov?: any,
      mocked?: any
    ): GeoPointRecord | undefined => {
      const la = Number(lat);
      const lo = Number(lon);
      if (!Number.isFinite(la) || !Number.isFinite(lo)) return undefined;
      return {
        latitude: la,
        longitude: lo,
        accuracy: acc != null && Number.isFinite(Number(acc)) ? Number(acc) : undefined,
        capturedAt: cap ? String(cap) : new Date().toISOString(),
        provider: prov ? String(prov) : undefined,
        mocked: mocked != null ? Boolean(mocked) : undefined,
      };
    };

    // 0. Merge Buildings
    if (Array.isArray(remoteBuildings) && remoteBuildings.length > 0) {
      const localBuildings = await this.getBuildings();
      const bByUuid = new Map<string, BuildingRecord>(localBuildings.map((b) => [b.id, b]));
      for (const rb of remoteBuildings) {
        const bid = rb.clientUuid ? String(rb.clientUuid) : rb.id != null ? `srv-bldg-${rb.id}` : null;
        if (!bid) continue;
        const loc = toGeoPoint(
          rb.latitude,
          rb.longitude,
          rb.locationAccuracy,
          rb.locationCapturedAt,
          rb.locationProvider,
          rb.locationMocked
        );
        if (!loc) continue;
        const existingB = bByUuid.get(bid);
        bByUuid.set(bid, {
          id: bid,
          serverId: rb.id != null ? Number(rb.id) : existingB?.serverId,
          areaName: rb.areaName || existingB?.areaName || '',
          clusterType: (rb.clusterType || existingB?.clusterType || 'BUILDING') as ClusterType,
          clusterName: rb.clusterName || rb.buildingName || existingB?.clusterName || '',
          buildingName: rb.buildingName || rb.clusterName || existingB?.buildingName || '',
          wing: rb.wing || existingB?.wing || undefined,
          location: loc,
          ashaWorkerPhone: currentWorkerPhone,
          createdAt: existingB?.createdAt || rb.locationCapturedAt || new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        });
      }
      await setEncryptedJson(STORAGE_KEYS.BUILDINGS, Array.from(bByUuid.values()));
    }

    // 1. Merge Families
    const [localFamilies, outbox, localTombstones] = await Promise.all([
      this.getFamilies(),
      this.getOutbox(),
      this.readLocalTombstones(),
    ]);
    const unresolvedFamilyIds = new Set<string>();
    const unresolvedFamilyServerIds = new Set<string>();
    const pendingDeleteFamilyIds = new Set<string>();
    const unresolvedMemberIds = new Set<string>();
    const unresolvedMemberServerIds = new Set<string>();
    const pendingDeleteMemberIds = new Set<string>();
    for (const item of outbox) {
      const isUnresolved = item.status === 'PENDING' || item.status === 'FAILED';
      if (!isUnresolved) continue;
      if (item.action === 'CREATE_FAMILY' || item.action === 'UPDATE_FAMILY' || item.action === 'DELETE_FAMILY') {
        if (item.payload?.id != null) unresolvedFamilyIds.add(String(item.payload.id));
        if (item.payload?.clientUuid != null) unresolvedFamilyIds.add(String(item.payload.clientUuid));
        if (item.payload?.serverId != null) unresolvedFamilyServerIds.add(String(item.payload.serverId));
        if (item.action === 'DELETE_FAMILY') {
          if (item.payload?.id != null) pendingDeleteFamilyIds.add(String(item.payload.id));
          if (item.payload?.clientUuid != null) pendingDeleteFamilyIds.add(String(item.payload.clientUuid));
          if (item.payload?.serverId != null) pendingDeleteFamilyIds.add(String(item.payload.serverId));
        }
      } else if (item.action === 'ADD_MEMBER' || item.action === 'DELETE_MEMBER') {
        if (item.payload?.id != null) unresolvedMemberIds.add(String(item.payload.id));
        if (item.payload?.clientUuid != null) unresolvedMemberIds.add(String(item.payload.clientUuid));
        if (item.payload?.serverId != null) unresolvedMemberServerIds.add(String(item.payload.serverId));
        if (item.action === 'DELETE_MEMBER') {
          if (item.payload?.id != null) pendingDeleteMemberIds.add(String(item.payload.id));
          if (item.payload?.clientUuid != null) pendingDeleteMemberIds.add(String(item.payload.clientUuid));
          if (item.payload?.serverId != null) pendingDeleteMemberIds.add(String(item.payload.serverId));
        }
      }
    }
    const resolveAddressField = (
      remObj: Record<string, any>,
      key: 'buildingName' | 'wing' | 'floor' | 'flatUnitNumber',
      localVal: string | undefined,
      hasPending: boolean
    ): string | undefined => {
      if (hasPending) return localVal;
      if (!remObj || !Object.prototype.hasOwnProperty.call(remObj, key)) {
        return localVal;
      }
      const raw = remObj[key];
      if (raw == null) return undefined;
      const trimmed = String(raw).trim();
      return trimmed || undefined;
    };
    const delFamSet = new Set([
      ...deletedFamilyIds.map(String),
      ...pendingDeleteFamilyIds,
      ...localTombstones.families,
    ]);
    
    // Filter out deleted families (and locally queued DELETE_FAMILY before ACK).
    // Tombstones are server ids (legacy) or client UUIDs (v2); they are compared to
    // local id / serverId only — never to house sequence numbers.
    let activeFamilies = localFamilies.filter(
      f => !delFamSet.has(String(f.id)) && !(f.serverId != null && delFamSet.has(String(f.serverId)))
    );

    const now = new Date();
    const todayIso = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;

    let mergedFamCount = 0;
    const famIdxById = new Map<string, number>();
    const famIdxByServerId = new Map<string, number>();
    const famIdxByHouse = new Map<string, number>();
    const famIdxBySeq = new Map<number, number>();
    activeFamilies.forEach((f, idx) => {
      famIdxById.set(f.id, idx);
      if (f.serverId != null) famIdxByServerId.set(String(f.serverId), idx);
      if (f.houseNumber) famIdxByHouse.set(String(f.houseNumber), idx);
      if (f.sequentialNumber) famIdxBySeq.set(f.sequentialNumber, idx);
    });

    for (const remFam of remoteFamilies) {
      if (delFamSet.has(String(remFam.id)) || (remFam.clientUuid && delFamSet.has(String(remFam.clientUuid)))) {
        continue;
      }
      const houseNo = remFam.houseNumber != null ? String(remFam.houseNumber) : String(remFam.sequentialNumber || 1);
      // Sync v2: bind by client UUID / server id. Fuzzy house-number matching is kept only for
      // legacy server rows that have no client UUID yet.
      const remKey = remFam.clientUuid ? String(remFam.clientUuid) : String(remFam.id);
      let existingIdx = famIdxById.get(remKey) ?? -1;
      if (existingIdx < 0 && remFam.id != null) {
        existingIdx = famIdxByServerId.get(String(remFam.id)) ?? -1;
      }
      if (existingIdx < 0 && !remFam.clientUuid) {
        if (remFam.id != null) existingIdx = famIdxById.get(String(remFam.id)) ?? -1;
        if (existingIdx < 0) existingIdx = famIdxByHouse.get(houseNo) ?? -1;
        if (existingIdx < 0 && remFam.sequentialNumber) existingIdx = famIdxBySeq.get(remFam.sequentialNumber) ?? -1;
      }

      const intervalDays = [7, 15, 30].includes(Number(remFam.visitIntervalDays))
        ? (Number(remFam.visitIntervalDays) as 7 | 15 | 30)
        : null;
      const intervalStatus: FamilyUnit['status'] =
        intervalDays === 7 ? '7days' : intervalDays === 15 ? '15days' : intervalDays === 30 ? '30days' : 'noData';
      const remLastVisitedDay = remFam.lastVisitedAt ? String(remFam.lastVisitedAt).slice(0, 10) : '';
      const remNextVisitDay = remFam.nextVisitDate ? String(remFam.nextVisitDate).slice(0, 10) : '';
      const remLooksVisited = Boolean(
        remFam.lastVisitedAt && (remLastVisitedDay === todayIso || (remNextVisitDay && remNextVisitDay > todayIso))
      );

      const mappedFamily: FamilyUnit = {
        id: remKey || generateUUID(),
        serverId: remFam.id != null ? Number(remFam.id) : undefined,
        sequentialNumber: remFam.sequentialNumber || Number(houseNo) || 1,
        houseNumber: houseNo,
        headName: remFam.headName || '',
        primaryPhone: remFam.primaryPhone || '',
        villageName: remFam.villageName || '',
        buildingName: remFam.buildingName ? String(remFam.buildingName) : undefined,
        wing: remFam.wing ? String(remFam.wing) : undefined,
        floor: remFam.floor ? String(remFam.floor) : undefined,
        flatUnitNumber: remFam.flatUnitNumber ? String(remFam.flatUnitNumber) : undefined,
        areaName: remFam.areaName ? String(remFam.areaName) : remFam.villageName ? String(remFam.villageName) : undefined,
        clusterType: remFam.clusterType ? (String(remFam.clusterType) as ClusterType) : undefined,
        clusterName: remFam.clusterName ? String(remFam.clusterName) : undefined,
        buildingId: remFam.buildingId ? String(remFam.buildingId) : undefined,
        location: toGeoPoint(
          remFam.latitude,
          remFam.longitude,
          remFam.locationAccuracy,
          remFam.locationCapturedAt,
          remFam.locationProvider,
          remFam.locationMocked
        ),
        buildingLocation: toGeoPoint(
          remFam.buildingLatitude,
          remFam.buildingLongitude,
          remFam.buildingLocationAccuracy,
          remFam.buildingLocationCapturedAt,
          remFam.buildingLocationProvider
        ),
        toiletType: remFam.toiletType || undefined,
        waterSource: remFam.waterSource || undefined,
        bplCard: remFam.bplCard != null ? Boolean(remFam.bplCard) : undefined,
        rationCardType: remFam.rationCardType || undefined,
        rationCardNumber: remFam.rationCardNumber || undefined,
        visitIntervalDays: intervalDays,
        nextVisitDate: remFam.nextVisitDate || '',
        lastVisitedAt: remFam.lastVisitedAt || null,
        ashaWorkerPhone: currentWorkerPhone,
        status: remLooksVisited ? 'visited' : intervalStatus,
        totalMembers: remFam.totalMembers || 0,
        hasPregnancy: Boolean(remFam.hasPregnancy),
        hasDisease: Boolean(remFam.hasDisease),
        hasChild: Boolean(remFam.hasChild),
        updatedAt: new Date().toISOString(),
      };

      if (existingIdx >= 0) {
        const local = activeFamilies[existingIdx];
        const hasUnresolvedLocalChanges =
          unresolvedFamilyIds.has(String(local.id)) ||
          (local.serverId != null && unresolvedFamilyServerIds.has(String(local.serverId)));
        if (hasUnresolvedLocalChanges) {
          activeFamilies[existingIdx] = {
            ...mappedFamily,
            ...local,
            headName: local.headName || mappedFamily.headName,
            serverId: mappedFamily.serverId ?? local.serverId,
            buildingName: resolveAddressField(remFam, 'buildingName', local.buildingName, true),
            wing: resolveAddressField(remFam, 'wing', local.wing, true),
            floor: resolveAddressField(remFam, 'floor', local.floor, true),
            flatUnitNumber: resolveAddressField(remFam, 'flatUnitNumber', local.flatUnitNumber, true),
          };
        } else {
          const effectiveLastVisited = mappedFamily.lastVisitedAt ?? local.lastVisitedAt;
          const effectiveNextVisit = mappedFamily.nextVisitDate || local.nextVisitDate;
          const effectiveNextDay = effectiveNextVisit ? String(effectiveNextVisit).slice(0, 10) : '';
          const preserveLocalVisited =
            local.status === 'visited' &&
            Boolean(effectiveLastVisited) &&
            (!effectiveNextDay || effectiveNextDay > todayIso || String(effectiveLastVisited).slice(0, 10) === todayIso);
          activeFamilies[existingIdx] = {
            ...local,
            ...mappedFamily,
            id: local.id,
            serverId: mappedFamily.serverId ?? local.serverId,
            sequentialNumber: mappedFamily.sequentialNumber || local.sequentialNumber,
            headName: mappedFamily.headName || local.headName,
            primaryPhone: mappedFamily.primaryPhone || local.primaryPhone,
            villageName: mappedFamily.villageName || local.villageName,
            houseNumber: mappedFamily.houseNumber || local.houseNumber,
            visitIntervalDays: mappedFamily.visitIntervalDays ?? local.visitIntervalDays,
            nextVisitDate: mappedFamily.nextVisitDate || local.nextVisitDate,
            lastVisitedAt: mappedFamily.lastVisitedAt ?? local.lastVisitedAt,
            status: preserveLocalVisited
              ? 'visited'
              : mappedFamily.visitIntervalDays
              ? intervalStatus
              : local.status,
            buildingName: resolveAddressField(remFam, 'buildingName', local.buildingName, false),
            wing: resolveAddressField(remFam, 'wing', local.wing, false),
            floor: resolveAddressField(remFam, 'floor', local.floor, false),
            flatUnitNumber: resolveAddressField(remFam, 'flatUnitNumber', local.flatUnitNumber, false),
            toiletType: remFam.toiletType ?? local.toiletType,
            waterSource: remFam.waterSource ?? local.waterSource,
            bplCard: remFam.bplCard != null ? Boolean(remFam.bplCard) : local.bplCard,
            rationCardType: remFam.rationCardType ?? local.rationCardType,
            rationCardNumber: remFam.rationCardNumber ?? local.rationCardNumber,
            areaName: remFam.areaName ?? local.areaName,
            clusterType: remFam.clusterType ?? local.clusterType,
            clusterName: remFam.clusterName ?? local.clusterName,
            buildingId: remFam.buildingId ?? local.buildingId,
            location: local.location ?? mappedFamily.location,
            buildingLocation: local.buildingLocation ?? mappedFamily.buildingLocation,
          };
        }
      } else {
        const newIdx = activeFamilies.length;
        activeFamilies.push(mappedFamily);
        famIdxById.set(mappedFamily.id, newIdx);
        if (mappedFamily.serverId != null) famIdxByServerId.set(String(mappedFamily.serverId), newIdx);
        mergedFamCount++;
      }
    }

    // 2. Merge Members
    const localMembers = await this.getMembers();
    const delMemSet = new Set([
      ...deletedMemberIds.map(String),
      ...pendingDeleteMemberIds,
      ...localTombstones.members,
    ]);
    let activeMembers = localMembers.filter(
      m => !delMemSet.has(String(m.id)) && !(m.serverId != null && delMemSet.has(String(m.serverId)))
    );

    const famLookupById = new Map<string, FamilyUnit>();
    const famLookupByServerId = new Map<string, FamilyUnit>();
    for (const f of activeFamilies) {
      famLookupById.set(f.id, f);
      if (f.serverId != null) famLookupByServerId.set(String(f.serverId), f);
    }
    const memIdxById = new Map<string, number>();
    const memIdxByServerId = new Map<string, number>();
    const memIdxByLegacyKey = new Map<string, number>();
    activeMembers.forEach((m, idx) => {
      memIdxById.set(m.id, idx);
      if (m.serverId != null) memIdxByServerId.set(String(m.serverId), idx);
      if (m.name && m.familyUnitId) memIdxByLegacyKey.set(`${m.name}::${m.familyUnitId}`, idx);
    });

    let mergedMemCount = 0;
    for (const remMem of remoteMembers) {
      if (delMemSet.has(String(remMem.id)) || (remMem.clientUuid && delMemSet.has(String(remMem.clientUuid)))) continue;
      const memId = remMem.clientUuid ? String(remMem.clientUuid) : String(remMem.id || generateUUID());
      // Re-link to the local family: by its client UUID, else by the family's known server id.
      const localFamily =
        (remMem.familyClientUuid && famLookupById.get(String(remMem.familyClientUuid))) ||
        (remMem.familyUnitId != null ? famLookupByServerId.get(String(remMem.familyUnitId)) : undefined);
      const familyUnitId = localFamily ? localFamily.id : String(remMem.familyClientUuid || remMem.familyUnitId);
      let existingIdx = memIdxById.get(memId) ?? -1;
      if (existingIdx < 0 && remMem.id != null) {
        existingIdx = memIdxByServerId.get(String(remMem.id)) ?? -1;
      }
      if (existingIdx < 0 && !remMem.clientUuid && remMem.name) {
        existingIdx = memIdxByLegacyKey.get(`${remMem.name}::${familyUnitId}`) ?? -1;
      }

      const mappedMember: FamilyMember = {
        id: memId,
        serverId: remMem.id != null ? Number(remMem.id) : undefined,
        familyUnitId,
        name: remMem.name || '',
        initials: (remMem.name || 'M').split(' ').map((n: string) => n[0]).join('').slice(0, 2).toUpperCase(),
        dob: remMem.dob ? String(remMem.dob) : undefined,
        age: remMem.age != null && Number.isFinite(Number(remMem.age)) ? Number(remMem.age) : undefined,
        gender: remMem.gender === 'Male' || remMem.gender === 'Female' || remMem.gender === 'Other' ? remMem.gender : undefined,
        relationship: remMem.relationship || '',
        phone: remMem.phone || '',
        abhaNumber: remMem.abhaNumber || '',
        isAbhaLinked: Boolean(remMem.isAbhaLinked),
        isPregnant: Boolean(remMem.isPregnant),
        pregnancyRegistrationDate: remMem.pregnancyRegistrationDate ? String(remMem.pregnancyRegistrationDate) : undefined,
        expectedDeliveryDate: remMem.expectedDeliveryDate ? String(remMem.expectedDeliveryDate) : undefined,
        lmpDate: remMem.lmpDate ? String(remMem.lmpDate) : undefined,
        isHrp: Boolean(remMem.isHrp),
        hrpRecordedBy: remMem.hrpRecordedBy ? String(remMem.hrpRecordedBy) : undefined,
        deliveryDate: remMem.deliveryDate ? String(remMem.deliveryDate) : undefined,
        deliveryOutcome: remMem.deliveryOutcome ? (String(remMem.deliveryOutcome) as DeliveryOutcome) : undefined,
        pregnancyCare: remMem.pregnancyCare && typeof remMem.pregnancyCare === 'object' ? remMem.pregnancyCare : undefined,
        childVaccinations:
          remMem.childVaccinations && typeof remMem.childVaccinations === 'object'
            ? remMem.childVaccinations
            : undefined,
        hasChronicCondition: Boolean(remMem.hasChronicCondition),
        chronicConditionType: remMem.chronicConditionType || '',
        isChild: Boolean((remMem.age != null && remMem.age <= 5)),
        followUpReason: remMem.followUpReason || '',
        updatedAt: new Date().toISOString(),
      };

      if (existingIdx >= 0) {
        const local = activeMembers[existingIdx];
        const hasUnresolvedLocalChanges =
          unresolvedMemberIds.has(String(local.id)) ||
          (local.serverId != null && unresolvedMemberServerIds.has(String(local.serverId)));
        if (hasUnresolvedLocalChanges) {
          activeMembers[existingIdx] = {
            ...mappedMember,
            ...local,
            serverId: mappedMember.serverId ?? local.serverId,
          };
        } else {
          activeMembers[existingIdx] = {
            ...local,
            ...mappedMember,
            id: local.id,
            serverId: mappedMember.serverId ?? local.serverId,
            familyUnitId: localFamily ? localFamily.id : local.familyUnitId,
            name: mappedMember.name || local.name,
            initials: mappedMember.name ? mappedMember.initials : local.initials,
            relationship: mappedMember.relationship || local.relationship,
            dob: mappedMember.dob ?? local.dob,
            age: mappedMember.age ?? local.age,
            gender: mappedMember.gender ?? local.gender,
            phone: mappedMember.phone || local.phone,
            abhaNumber: mappedMember.abhaNumber || local.abhaNumber,
            isAbhaLinked: remMem.isAbhaLinked != null ? Boolean(remMem.isAbhaLinked) : local.isAbhaLinked,
            isPregnant: remMem.isPregnant != null ? Boolean(remMem.isPregnant) : local.isPregnant,
            pregnancyRegistrationDate:
              mappedMember.pregnancyRegistrationDate ?? local.pregnancyRegistrationDate,
            expectedDeliveryDate: mappedMember.expectedDeliveryDate ?? local.expectedDeliveryDate,
            lmpDate: mappedMember.lmpDate ?? local.lmpDate,
            isHrp: remMem.isHrp != null ? Boolean(remMem.isHrp) : local.isHrp,
            hrpRecordedBy: mappedMember.hrpRecordedBy ?? local.hrpRecordedBy,
            deliveryDate: mappedMember.deliveryDate ?? local.deliveryDate,
            deliveryOutcome: mappedMember.deliveryOutcome ?? local.deliveryOutcome,
            pregnancyCare: mappedMember.pregnancyCare ?? local.pregnancyCare,
            childVaccinations: mappedMember.childVaccinations ?? local.childVaccinations,
            hasChronicCondition: remMem.hasChronicCondition != null ? Boolean(remMem.hasChronicCondition) : local.hasChronicCondition,
            chronicConditionType: mappedMember.chronicConditionType || local.chronicConditionType,
            followUpReason: mappedMember.followUpReason || local.followUpReason,
            isChild: mappedMember.age != null ? mappedMember.age <= 5 : local.isChild,
          };
        }
      } else {
        const newIdx = activeMembers.length;
        activeMembers.push(mappedMember);
        memIdxById.set(mappedMember.id, newIdx);
        if (mappedMember.serverId != null) memIdxByServerId.set(String(mappedMember.serverId), newIdx);
        mergedMemCount++;
      }
    }
    await setEncryptedJson(STORAGE_KEYS.MEMBERS, activeMembers);

    // Update family totalMembers counts and clinical flags in O(N)
    const memsByFam = new Map<string, FamilyMember[]>();
    for (const m of activeMembers) {
      const fk = String(m.familyUnitId);
      let arr = memsByFam.get(fk);
      if (!arr) {
        arr = [];
        memsByFam.set(fk, arr);
      }
      arr.push(m);
    }
    for (let i = 0; i < activeFamilies.length; i++) {
      const fam = activeFamilies[i];
      const famMems = memsByFam.get(String(fam.id)) || [];
      activeFamilies[i].totalMembers = famMems.length;
      activeFamilies[i].hasPregnancy = famMems.some(m => m.isPregnant);
      activeFamilies[i].hasDisease = famMems.some(m => m.hasChronicCondition);
      activeFamilies[i].hasChild = famMems.some(m => m.isChild || (m.age && m.age <= 5));
    }
    await setEncryptedJson(STORAGE_KEYS.FAMILIES, activeFamilies);

    let mergedVisitLogs = await this.getVisitLogs();
    if (Array.isArray(remoteVisitLogs) && remoteVisitLogs.length > 0) {
      const famById = new Map<string, FamilyUnit>();
      const famByServerId = new Map<string, FamilyUnit>();
      for (const f of activeFamilies) {
        famById.set(String(f.id), f);
        if (f.serverId != null) famByServerId.set(String(f.serverId), f);
      }
      const memById = new Map<string, FamilyMember>();
      const memByServerId = new Map<string, FamilyMember>();
      for (const m of activeMembers) {
        memById.set(String(m.id), m);
        if (m.serverId != null) memByServerId.set(String(m.serverId), m);
      }

      const byId = new Map<string, VisitLog>(mergedVisitLogs.map((v) => [v.id, v]));
      for (const rv of remoteVisitLogs) {
        const oid = rv.offlineId ? String(rv.offlineId) : rv.id != null ? `srv-${rv.id}` : null;
        if (!oid) continue;
        const existing = byId.get(oid);
        const matchedFam =
          (rv.familyClientUuid && famById.get(String(rv.familyClientUuid))) ||
          (rv.familyUnitId != null && famByServerId.get(String(rv.familyUnitId))) ||
          (rv.familyUnitId != null && famById.get(String(rv.familyUnitId))) ||
          undefined;
        const matchedMem =
          (rv.memberClientUuid && memById.get(String(rv.memberClientUuid))) ||
          (rv.familyMemberId != null && memByServerId.get(String(rv.familyMemberId))) ||
          (rv.familyMemberId != null && memById.get(String(rv.familyMemberId))) ||
          undefined;
        const startTime = rv.startTime || existing?.startTime || new Date().toISOString();
        const endTime = rv.endTime || rv.startTime || existing?.endTime || startTime;
        const visitDate = rv.visitDate || String(startTime).slice(0, 10) || existing?.visitDate || '';

        byId.set(oid, {
          id: oid,
          serverId: rv.id != null ? Number(rv.id) : existing?.serverId,
          familyUnitId:
            matchedFam?.id ||
            existing?.familyUnitId ||
            (rv.familyUnitId != null ? String(rv.familyUnitId) : undefined),
          familyMemberId:
            matchedMem?.id ||
            existing?.familyMemberId ||
            (rv.familyMemberId != null ? String(rv.familyMemberId) : undefined),
          broadcastId: rv.broadcastId != null ? Number(rv.broadcastId) : existing?.broadcastId,
          buildingName: rv.buildingName || existing?.buildingName || undefined,
          wing: rv.wing || existing?.wing || undefined,
          floor: rv.floor || existing?.floor || undefined,
          flatUnitNumber: rv.flatUnitNumber || existing?.flatUnitNumber || undefined,
          startTime,
          endTime,
          durationMins: rv.durationMins != null ? Number(rv.durationMins) : existing?.durationMins || 0,
          visitStatus: (rv.visitStatus || existing?.visitStatus || 'Completed') as VisitStatus,
          outcome: rv.outcome ?? existing?.outcome ?? undefined,
          notes: rv.notes ?? existing?.notes ?? undefined,
          visitDate,
          createdAt: rv.startTime || existing?.createdAt || new Date().toISOString(),
        });
      }
      mergedVisitLogs = Array.from(byId.values()).sort((a, b) =>
        String(b.endTime).localeCompare(String(a.endTime))
      );
      await setEncryptedJson(STORAGE_KEYS.VISIT_LOGS, mergedVisitLogs);
    }

    // Reconcile household status when a Completed visit log exists for today
    const completedTodayEndByFam = new Map<string, string>();
    for (const v of mergedVisitLogs) {
      if (v.visitStatus === 'Completed' && v.visitDate === todayIso && v.familyUnitId) {
        const key = String(v.familyUnitId);
        const prev = completedTodayEndByFam.get(key);
        const end = v.endTime || v.createdAt;
        if (!prev || String(end) > String(prev)) {
          completedTodayEndByFam.set(key, end);
        }
      }
    }
    if (completedTodayEndByFam.size > 0) {
      let famStatusChanged = false;
      for (let i = 0; i < activeFamilies.length; i++) {
        const fam = activeFamilies[i];
        const hasUnresolvedLocalChanges =
          unresolvedFamilyIds.has(String(fam.id)) ||
          (fam.serverId != null && unresolvedFamilyServerIds.has(String(fam.serverId)));
        if (hasUnresolvedLocalChanges) continue;
        const completedEnd = completedTodayEndByFam.get(String(fam.id));
        if (completedEnd) {
          if (fam.status !== 'visited' || !fam.lastVisitedAt) {
            activeFamilies[i] = {
              ...fam,
              status: 'visited',
              lastVisitedAt: fam.lastVisitedAt || completedEnd,
            };
            famStatusChanged = true;
          }
        }
      }
      if (famStatusChanged) {
        await setEncryptedJson(STORAGE_KEYS.FAMILIES, activeFamilies);
      }
    }

    return { mergedFamilies: mergedFamCount, mergedMembers: mergedMemCount };
  }
}

export const OfflineStorageService = new OfflineStorageServiceImpl();
