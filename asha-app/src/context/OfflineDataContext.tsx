import React, { createContext, useContext, useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { AppState, Platform } from 'react-native';
import NetInfo from '@react-native-community/netinfo';
import { useAuth } from './AuthContext';
import { useLanguage } from './LanguageContext';
import { computeMyPriorities, PriorityWorkItem } from '../services/clinicalPriority';
import {
  BuildingRecord,
  ChildVaccineDoseRecord,
  DeliveryOutcome,
  FamilyUnit,
  FamilyMember,
  LocationEvidence,
  SurveyResponse,
  FollowUpTask,
  ChildVaccinationRecord,
  AshaMeetingRecord,
  AnmSessionFolder,
  VisitLog,
  VisitStatus,
  PregnancyCareRecord,
  OutboxItem,
} from '../types/storage';
import { OfflineStorageService, setStorageWorkerPhone } from '../storage/OfflineStorageService';
import { SyncApi, SyncResult } from '../api/syncApi';
import { warmUpLocationCache } from '../services/locationService';

interface OfflineDataContextType {
  buildings: BuildingRecord[];
  families: FamilyUnit[];
  members: FamilyMember[];
  followUps: FollowUpTask[];
  surveys: SurveyResponse[];
  childVaccinations: ChildVaccinationRecord[];
  meetings: AshaMeetingRecord[];
  visitLogs: VisitLog[];
  anmSessions: AnmSessionFolder[];
  outbox: OutboxItem[];
  priorities: PriorityWorkItem[];
  urgentAndDueCount: number;
  pendingSyncCount: number;
  lastSyncedAt: string | null;
  /** Outbox records the server rejected (kept locally, never deleted). */
  failedSyncCount: number;
  /** Re-queue every failed record and sync immediately. */
  retryFailedRecords: () => Promise<SyncResult | null>;
  /** Clears stuck pending/failed items from the local upload queue so pending count resets to 0. */
  clearPendingUploads: () => Promise<number>;
  isLoading: boolean;
  isSyncing: boolean;
  isOnline: boolean;
  lastSyncResult: SyncResult | null;
  refreshData: () => Promise<void>;
  addBuilding: (building: Omit<BuildingRecord, 'id' | 'createdAt' | 'updatedAt'> & { id?: string }) => Promise<BuildingRecord>;
  addFamily: (
    family: Omit<FamilyUnit, 'id' | 'updatedAt'>,
    locationEvidence?: LocationEvidence
  ) => Promise<FamilyUnit>;
  updateFamily: (family: FamilyUnit, locationEvidence?: LocationEvidence) => Promise<FamilyUnit>;
  deleteFamily: (id: string, locationEvidence?: LocationEvidence) => Promise<void>;
  addMember: (
    member: Omit<FamilyMember, 'id' | 'updatedAt'>,
    locationEvidence?: LocationEvidence
  ) => Promise<FamilyMember>;
  updatePregnancyCare: (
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
  ) => Promise<void>;
  deleteMember: (memberId: string, locationEvidence?: LocationEvidence) => Promise<void>;
  submitSurvey: (
    survey: Omit<SurveyResponse, 'id' | 'createdAt' | 'syncedToAnm'>,
    locationEvidence?: LocationEvidence
  ) => Promise<SurveyResponse>;
  updateChildVaccine: (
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
  ) => Promise<void>;
  saveMeeting: (
    meeting: Omit<AshaMeetingRecord, 'id' | 'createdAt'>
  ) => Promise<AshaMeetingRecord>;
  createAnmSession: (data: {
    title: string;
    category: 'CHILD_VAX' | 'ANC' | 'NCD';
    notes?: string;
    studyType?: string;
    location?: string;
    date?: string;
    qrCodeValue?: string;
  }) => Promise<AnmSessionFolder>;
  receiveRecordsInAnmSession: (sessionIdentifier: string, count: number) => Promise<void>;
  deleteAnmSession: (id: string) => Promise<void>;
  toggleFollowUp: (id: string) => Promise<void>;
  triggerSync: () => Promise<SyncResult>;
  simulateMissedReferral: (
    daysOverdue?: number,
    houseNumber?: number | string,
    reason?: string,
    memberName?: string
  ) => Promise<{ task: any; family: any; syncedOnline: boolean }>;
  markFamilyVisited: (
    familyId: string,
    priority: '7days' | '15days' | '30days',
    locationEvidence?: LocationEvidence
  ) => Promise<void>;
  logVisit: (input: {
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
  }) => Promise<VisitLog>;
  sendToAnm: (sectionFilter: string, anmCode: string) => Promise<SyncResult>;
  createReferralToCho: (params: {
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
  }) => Promise<FollowUpTask>;
  approveReferralByCho: (taskId: string, advice?: string) => Promise<FollowUpTask | null>;
  resetToDefaults: () => Promise<void>;
}

const OfflineDataContext = createContext<OfflineDataContextType | undefined>(undefined);

export const OfflineDataProvider: React.FC<{ children: React.ReactNode }> = ({
  children,
}) => {
  const { user, token } = useAuth();
  const [buildings, setBuildings] = useState<BuildingRecord[]>([]);
  const [families, setFamilies] = useState<FamilyUnit[]>([]);
  const [members, setMembers] = useState<FamilyMember[]>([]);
  const [followUps, setFollowUps] = useState<FollowUpTask[]>([]);
  const [surveys, setSurveys] = useState<SurveyResponse[]>([]);
  const [childVaccinations, setChildVaccinations] = useState<ChildVaccinationRecord[]>([]);
  const [meetings, setMeetings] = useState<AshaMeetingRecord[]>([]);
  const [visitLogs, setVisitLogs] = useState<VisitLog[]>([]);
  const [anmSessions, setAnmSessions] = useState<AnmSessionFolder[]>([]);
  const [outbox, setOutbox] = useState<OutboxItem[]>([]);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isSyncing, setIsSyncing] = useState(false);
  const [isOnline, setIsOnline] = useState(false);
  const [lastSyncResult, setLastSyncResult] = useState<SyncResult | null>(null);

  const prevOnlineRef = useRef(false);
  const netInfoConnectedRef = useRef<boolean | null>(null);
  const lastHealthPingAtRef = useRef(0);
  const authBlockedRef = useRef(false);
  const syncDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const { language } = useLanguage();
  const languageRef = useRef(language);
  languageRef.current = language;

  // Synchronize storage partition & reset online edge detector whenever active worker or token changes
  useEffect(() => {
    if (user?.phone) {
      setStorageWorkerPhone(user.phone);
    }
    prevOnlineRef.current = false;
    authBlockedRef.current = false;
    SyncApi.resetBackoff();
  }, [user?.phone, token]);

  const refreshData = useCallback(async () => {
    try {
      if (user?.phone) {
        setStorageWorkerPhone(user.phone);
      }
      await OfflineStorageService.initialize();
      const [bldgs, fams, mems, flws, srvs, vaxs, mtgs, vLogs, anmSess, obox, lastSync] = await Promise.all([
        OfflineStorageService.getBuildings(),
        OfflineStorageService.getFamilies(),
        OfflineStorageService.getMembers(),
        OfflineStorageService.getFollowUps(),
        OfflineStorageService.getSurveys(),
        OfflineStorageService.getChildVaccinations(),
        OfflineStorageService.getMeetings(),
        OfflineStorageService.getVisitLogs(),
        OfflineStorageService.getAnmSessions(),
        OfflineStorageService.getOutbox(),
        OfflineStorageService.getLastSyncTimestamp(),
      ]);
      setBuildings(bldgs);
      setFamilies(fams);
      setMembers(mems);
      setFollowUps(flws);
      setSurveys(srvs);
      setChildVaccinations(vaxs);
      setMeetings(mtgs);
      setVisitLogs(vLogs);
      setAnmSessions(anmSess);
      setOutbox(obox);
      setLastSyncedAt(lastSync);
    } catch (e) {
      console.error('Error refreshing offline data:', e);
    } finally {
      setIsLoading(false);
    }
  }, [user?.phone]);

  /**
   * Core sync runner. `force` bypasses the failure backoff (used for manual taps);
   * automatic triggers respect it. Never syncs before a worker is logged in, so records
   * are never uploaded/downloaded under a placeholder phone.
   */
  const runSync = useCallback(
    async (force: boolean, skipPing: boolean = false): Promise<SyncResult> => {
      const cleanPhone = user?.phone ? user.phone.replace(/[^0-9]/g, '').slice(-10) : '';
      if (cleanPhone.length !== 10) {
        return {
          success: false,
          mode: 'OFFLINE_QUEUED',
          message: languageRef.current === 'mr' ? 'लॉगिननंतर सिंक होईल' : 'Will sync after login',
          syncedCount: 0,
        };
      }
      if (!force && authBlockedRef.current) {
        return {
          success: false,
          mode: 'OFFLINE_QUEUED',
          requiresLogin: true,
          message:
            languageRef.current === 'mr'
              ? 'सत्र संपले — पुन्हा लॉगिन करा. डेटा फोनमध्ये सुरक्षित आहे.'
              : 'Session expired — please log in again. Data is safe on the phone.',
          syncedCount: 0,
        };
      }
      if (!force && SyncApi.isBackoffActive()) {
        return SyncApi.syncOutbox(cleanPhone, 'CHILD_VAX', {
          lang: languageRef.current,
          force: false,
          role: user?.role,
          skipPing,
        });
      }
      setIsSyncing(true);
      try {
        const result = await SyncApi.syncOutbox(cleanPhone, 'CHILD_VAX', {
          lang: languageRef.current,
          force,
          role: user?.role,
          skipPing,
        });
        if (result.requiresLogin) {
          authBlockedRef.current = true;
        } else if (result.success || result.syncedCount > 0) {
          authBlockedRef.current = false;
        }
        setLastSyncResult(result);
        await refreshData();
        return result;
      } finally {
        setIsSyncing(SyncApi.isSyncInFlight());
      }
    },
    [user?.phone, user?.role, refreshData]
  );

  // Manual sync (header button, Send Data screen) — always attempts immediately.
  const triggerSync = useCallback(() => runSync(true, false), [runSync]);
  // Automatic sync (heartbeat, reconnect, after local writes) — respects backoff.
  const autoSync = useCallback((skipPing: boolean = false) => runSync(false, skipPing), [runSync]);

  // Helper to immediately push changes to the cloud without blocking on a 10s /actuator/health cold-start ping
  const syncIfOnline = useCallback(async () => {
    try {
      if (authBlockedRef.current || netInfoConnectedRef.current === false) return;
      // Every caller just wrote a new record: retry now rather than after an old backoff.
      SyncApi.resetBackoff();
      setIsOnline(true);
      await autoSync(true);
    } catch (e) {
      console.warn('Sync check failed:', e);
    }
  }, [autoSync]);

  const scheduleSyncIfOnline = useCallback(() => {
    if (syncDebounceRef.current) clearTimeout(syncDebounceRef.current);
    syncDebounceRef.current = setTimeout(() => {
      syncDebounceRef.current = null;
      syncIfOnline().catch(() => {});
    }, 600);
  }, [syncIfOnline]);

  // Network connectivity listener and auto-synchronization:
  // Immediately synchronizes queued operations as soon as the device/browser reconnects to the internet!
  useEffect(() => {
    refreshData();

    let isChecking = false;

    const performConnectivityCheck = async (forcePing: boolean = false) => {
      if (isChecking) return;
      if (!forcePing && netInfoConnectedRef.current === false) {
        setIsOnline(false);
        prevOnlineRef.current = false;
        return;
      }
      if (!forcePing && prevOnlineRef.current && Date.now() - lastHealthPingAtRef.current < 15000) {
        return;
      }
      isChecking = true;
      try {
        lastHealthPingAtRef.current = Date.now();
        const online = await SyncApi.pingServer();
        setIsOnline(online);

        const activeDigits = user?.phone ? user.phone.replace(/[^0-9]/g, '').slice(-10) : '';
        if (online && activeDigits.length === 10 && !authBlockedRef.current && !SyncApi.isSyncInFlight() && !SyncApi.isBackoffActive()) {
          // When transition from offline/login -> online OR when online with pending outbox records OR empty local cache
          const [pendingItems, localFamilies] = await Promise.all([
            OfflineStorageService.getPendingOutbox(),
            OfflineStorageService.getFamilies(),
          ]);
          const hasPending = pendingItems.length > 0;
          if (!prevOnlineRef.current || hasPending || localFamilies.length === 0) {
            await autoSync(true);
          }
          prevOnlineRef.current = true;
        } else if (!online) {
          prevOnlineRef.current = false;
        }
      } catch {
        setIsOnline(false);
      } finally {
        isChecking = false;
      }
    };

    performConnectivityCheck(true);
    warmUpLocationCache(true).catch(() => {});

    // Fast instantaneous detection on modern browsers / webview
    const handleOnlineEvent = () => {
      setIsOnline(true);
      if (!authBlockedRef.current) SyncApi.resetBackoff();
      performConnectivityCheck(true);
    };

    const handleOfflineEvent = () => {
      setIsOnline(false);
      prevOnlineRef.current = false;
    };

    // Native mobile connectivity listener via NetInfo (only offline -> online resets backoff & syncs)
    const unsubscribeNetInfo = NetInfo.addEventListener((state) => {
      const isConnected = Boolean(state.isConnected && state.isInternetReachable !== false);
      const wasConnected = netInfoConnectedRef.current;
      netInfoConnectedRef.current = isConnected;
      setIsOnline(isConnected);
      if (isConnected && wasConnected === false) {
        if (!authBlockedRef.current) SyncApi.resetBackoff();
        performConnectivityCheck(true);
      } else if (!isConnected) {
        prevOnlineRef.current = false;
      }
    });

    // AppState foreground listener (throttled so modal/permission returns never spam pings)
    const appStateSub = AppState?.addEventListener?.('change', (nextState) => {
      if (nextState === 'active') {
        performConnectivityCheck(false);
        warmUpLocationCache(true).catch(() => {});
      }
    });

    // Web browser fallback event listener
    if (Platform.OS === 'web' && typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('online', handleOnlineEvent);
      window.addEventListener('offline', handleOfflineEvent);
    }

    // Background connectivity & pending-outbox check every 30 seconds (no 5s ping storm)
    const interval = setInterval(() => performConnectivityCheck(false), 30000);

    return () => {
      unsubscribeNetInfo();
      appStateSub?.remove?.();
      clearInterval(interval);
      if (Platform.OS === 'web' && typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
        window.removeEventListener('online', handleOnlineEvent);
        window.removeEventListener('offline', handleOfflineEvent);
      }
    };
  }, [refreshData, autoSync]);

  const addBuilding = async (
    building: Omit<BuildingRecord, 'id' | 'createdAt' | 'updatedAt'> & { id?: string }
  ): Promise<BuildingRecord> => {
    const created = await OfflineStorageService.saveBuilding(building);
    await refreshData();
    syncIfOnline().catch(() => {});
    return created;
  };

  const addFamily = async (
    family: Omit<FamilyUnit, 'id' | 'updatedAt'>,
    locationEvidence?: LocationEvidence
  ): Promise<FamilyUnit> => {
    const created = await OfflineStorageService.saveFamily(family, locationEvidence);
    await refreshData();
    syncIfOnline().catch(() => {});
    return created;
  };

  const updateFamily = async (
    family: FamilyUnit,
    locationEvidence?: LocationEvidence
  ): Promise<FamilyUnit> => {
    const updated = await OfflineStorageService.saveFamily(family, locationEvidence);
    await refreshData();
    syncIfOnline().catch(() => {});
    return updated;
  };

  const deleteFamily = async (id: string, locationEvidence?: LocationEvidence): Promise<void> => {
    const storageWithEvidence = OfflineStorageService as typeof OfflineStorageService & {
      deleteFamily: (famId: string, evidence?: LocationEvidence) => Promise<void>;
    };
    await storageWithEvidence.deleteFamily(id, locationEvidence);
    await refreshData();
    syncIfOnline().catch(() => {});
  };

  const addMember = async (
    member: Omit<FamilyMember, 'id' | 'updatedAt'>,
    locationEvidence?: LocationEvidence
  ): Promise<FamilyMember> => {
    const created = await OfflineStorageService.saveMember(member, locationEvidence);
    await refreshData();
    syncIfOnline().catch(() => {});
    return created;
  };

  const deleteMember = async (memberId: string, locationEvidence?: LocationEvidence): Promise<void> => {
    const storageWithEvidence = OfflineStorageService as typeof OfflineStorageService & {
      deleteMember: (mId: string, evidence?: LocationEvidence) => Promise<void>;
    };
    await storageWithEvidence.deleteMember(memberId, locationEvidence);
    await refreshData();
    syncIfOnline().catch(() => {});
  };

  const submitSurvey = async (
    survey: Omit<SurveyResponse, 'id' | 'createdAt' | 'syncedToAnm'>,
    locationEvidence?: LocationEvidence
  ): Promise<SurveyResponse> => {
    const created = await OfflineStorageService.saveSurveyResponse(survey, locationEvidence);
    await refreshData();
    syncIfOnline().catch(() => {});
    return created;
  };

  const toggleFollowUp = async (id: string) => {
    await OfflineStorageService.toggleFollowUp(id);
    await refreshData();
    syncIfOnline().catch(() => {});
  };

  const simulateMissedReferral = async (
    daysOverdue: number = 7,
    houseNumber: number | string = 12,
    reason: string = 'High-Risk ANC Checkup',
    memberName: string = 'Suman Verma'
  ) => {
    setIsSyncing(true);
    try {
      const res = await SyncApi.simulateMissedReferral({
        daysOverdue,
        houseNumber,
        referralReason: reason,
        memberName,
      });
      await refreshData();
      return res;
    } finally {
      setIsSyncing(false);
    }
  };

  const updateChildVaccine = async (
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
  ) => {
    const nowIso = new Date().toISOString();
    setChildVaccinations((prev) => {
      const idx = prev.findIndex((c) => c.childMemberId === childMemberId);
      if (idx >= 0) {
        const next = prev.slice();
        next[idx] = {
          ...next[idx],
          vaccines: { ...(next[idx].vaccines || {}), [vaccineName]: status },
          ...(childContext?.doseRecord
            ? { doseRecords: { ...(next[idx].doseRecords || {}), [vaccineName]: childContext.doseRecord } }
            : {}),
          updatedAt: nowIso,
        };
        return next;
      }
      const childMember = members.find((m) => m.id === childMemberId);
      const famId = childContext?.familyUnitId || childMember?.familyUnitId || '';
      if (!famId || !childMember) return prev;
      return [
        ...prev,
        {
          id: `vax-${childMemberId}`,
          familyUnitId: famId,
          childMemberId,
          childName: childContext?.childName || childMember.name,
          fatherName: childContext?.fatherName || childMember.fatherOrHusbandName || '—',
          gender: childContext?.gender || childMember.gender || 'Other',
          dob: childContext?.dob || childMember.dob || '—',
          ageMonths: childContext?.ageMonths ?? (childMember.age != null ? childMember.age * 12 : 0),
          phone: childContext?.phone || childMember.phone,
          vaccines: { [vaccineName]: status },
          doseRecords: childContext?.doseRecord ? { [vaccineName]: childContext.doseRecord } : undefined,
          updatedAt: nowIso,
        },
      ];
    });
    if (childContext?.doseRecord) {
      setMembers((prev) =>
        prev.map((m) =>
          m.id === childMemberId
            ? {
                ...m,
                childVaccinations: { ...(m.childVaccinations || {}), [vaccineName]: childContext.doseRecord! },
                updatedAt: nowIso,
              }
            : m
        )
      );
    }
    await OfflineStorageService.updateVaccineStatus(childMemberId, vaccineName, status, childContext);
    scheduleSyncIfOnline();
  };

  const updatePregnancyCare = async (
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
  ) => {
    const nowIso = new Date().toISOString();
    setMembers((prev) =>
      prev.map((m) =>
        m.id === memberId
          ? {
              ...m,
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
            }
          : m
      )
    );
    await OfflineStorageService.updatePregnancyCare(memberId, patch, locationEvidence);
    scheduleSyncIfOnline();
  };

  const saveMeeting = async (
    meeting: Omit<AshaMeetingRecord, 'id' | 'createdAt'>
  ): Promise<AshaMeetingRecord> => {
    const created = await OfflineStorageService.saveMeeting(meeting);
    await refreshData();
    syncIfOnline().catch(() => {});
    return created;
  };

  const sendToAnm = async (
    sectionFilter: string = 'ALL',
    anmCode: string
  ): Promise<SyncResult> => {
    setIsSyncing(true);
    try {
      const result = await SyncApi.sendDataToAnm(sectionFilter, anmCode);
      setLastSyncResult(result);
      await refreshData();
      return result;
    } finally {
      setIsSyncing(false);
    }
  };

  const markFamilyVisited = async (
    familyId: string,
    priority: '7days' | '15days' | '30days',
    locationEvidence?: LocationEvidence
  ) => {
    const existingFamily = families.find((f) => f.id === familyId);
    if (!existingFamily) return;

    const intervalDays = priority === '7days' ? 7 : priority === '15days' ? 15 : 30;
    const nextDateFormatted = new Date(Date.now() + intervalDays * 86400000).toISOString().split('T')[0];

    const updated: FamilyUnit = {
      ...existingFamily,
      status: 'visited',
      visitIntervalDays: intervalDays,
      nextVisitDate: nextDateFormatted,
      lastVisitedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    await OfflineStorageService.saveFamily(updated, locationEvidence);
    await refreshData();
    syncIfOnline().catch(() => {});
  };

  const logVisit = async (input: {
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
  }): Promise<VisitLog> => {
    const saved = await OfflineStorageService.saveVisitLog(input);
    await refreshData();
    syncIfOnline().catch(() => {});
    return saved;
  };

  const createReferralToCho = async (params: {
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
  }) => {
    const task = await OfflineStorageService.createReferralToCho(params);
    await refreshData();
    syncIfOnline().catch(() => {});
    return task;
  };

  const approveReferralByCho = async (taskId: string, advice?: string) => {
    const updated = await OfflineStorageService.approveReferralByCho(taskId, advice);
    await refreshData();
    syncIfOnline().catch(() => {});
    return updated;
  };

  const createAnmSession = async (data: {
    title: string;
    category: 'CHILD_VAX' | 'ANC' | 'NCD';
    notes?: string;
    studyType?: string;
    location?: string;
    date?: string;
    qrCodeValue?: string;
  }): Promise<AnmSessionFolder> => {
    const codeSuffix =
      data.category === 'CHILD_VAX' ? 'VAX' : data.category === 'ANC' ? 'ANC' : 'NCD';
    const newSession: AnmSessionFolder = {
      id: `sess-${Date.now()}`,
      title: data.title.trim(),
      category: data.category,
      date: data.date || new Date().toLocaleDateString('en-GB'),
      qrCodeValue:
        data.qrCodeValue || `ANM-QR-${codeSuffix}-${Math.floor(1000 + Math.random() * 9000)}`,
      recordsCount: 0,
      studyType: data.studyType || `${data.category} Field Study`,
      notes: data.notes || '',
      location: data.location || '',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    const saved = await OfflineStorageService.saveAnmSession(newSession);
    // Asynchronously register QR session with backend cloud API so ASHA can transfer records live
    SyncApi.registerAnmSession(newSession.title, newSession.category, newSession.qrCodeValue, '9876543211').catch(e => {
      console.warn('Backend session registration note:', e);
    });
    await refreshData();
    return saved;
  };

  const receiveRecordsInAnmSession = async (sessionIdentifier: string, count: number) => {
    await OfflineStorageService.updateAnmSessionRecords(sessionIdentifier, count);
    await refreshData();
  };

  const deleteAnmSession = async (id: string) => {
    await OfflineStorageService.deleteAnmSession(id);
    await refreshData();
  };

  const resetToDefaults = async () => {
    setIsLoading(true);
    await OfflineStorageService.clearAllData();
    await refreshData();
  };

  const priorities = useMemo(
    () => computeMyPriorities({ families, members, followUps, childVaccinations, visitLogs }),
    [families, members, followUps, childVaccinations, visitLogs]
  );

  const urgentAndDueCount = useMemo(
    () => priorities.filter((p) => p.priorityLevel === 'Urgent' || p.priorityLevel === 'Due').length,
    [priorities]
  );

  const pendingSyncCount = outbox.filter((i) => i.status === 'PENDING').length;
  const failedSyncCount = outbox.filter((i) => i.status === 'FAILED').length;

  const retryFailedRecords = async (): Promise<SyncResult | null> => {
    const requeued = await OfflineStorageService.requeueFailedOutbox();
    await refreshData();
    if (requeued === 0) return null;
    return triggerSync();
  };

  const clearPendingUploads = async (): Promise<number> => {
    const cleared = await OfflineStorageService.clearPendingOutbox();
    await refreshData();
    setLastSyncResult(null);
    return cleared;
  };

  return (
    <OfflineDataContext.Provider
      value={{
        buildings,
        families,
        members,
        followUps,
        surveys,
        childVaccinations,
        meetings,
        visitLogs,
        anmSessions,
        outbox,
        priorities,
        urgentAndDueCount,
        pendingSyncCount,
        lastSyncedAt,
        failedSyncCount,
        retryFailedRecords,
        clearPendingUploads,
        isLoading,
        isSyncing,
        isOnline,
        lastSyncResult,
        refreshData,
        addBuilding,
        addFamily,
        updateFamily,
        deleteFamily,
        addMember,
        updatePregnancyCare,
        deleteMember,
        submitSurvey,
        updateChildVaccine,
        saveMeeting,
        createAnmSession,
        receiveRecordsInAnmSession,
        deleteAnmSession,
        toggleFollowUp,
        triggerSync,
        simulateMissedReferral,
        markFamilyVisited,
        logVisit,
        sendToAnm,
        createReferralToCho,
        approveReferralByCho,
        resetToDefaults,
      }}
    >
      {children}
    </OfflineDataContext.Provider>
  );
};

export const useOfflineData = () => {
  const context = useContext(OfflineDataContext);
  if (!context) {
    throw new Error('useOfflineData must be used within an OfflineDataProvider');
  }
  return context;
};

export const useOptionalOfflineData = () => useContext(OfflineDataContext);
