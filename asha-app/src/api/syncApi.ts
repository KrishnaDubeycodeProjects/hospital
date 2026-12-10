import { Platform } from 'react-native';
import { OfflineStorageService, getStorageWorkerPhone } from '../storage/OfflineStorageService';
import { OutboxItem } from '../types/storage';
import { parseQrIdentifier } from '../utils/qrScannerHelper';
import { authHeader } from './authSession';
import {
  MAX_RETRYABLE_ATTEMPTS,
  buildUploadChunks,
  planOutcomes,
  collectServerIds,
  OutboxOutcome,
  SyncRecordResult,
} from './syncContract';

const CLOUD_API_URL = 'https://wxqpbmjdodydol5eiz5pcr6s2m0dwjnu.lambda-url.us-east-1.on.aws';

const getBackendBaseUrl = (): string => {
  if (typeof process !== 'undefined' && process.env?.EXPO_PUBLIC_API_URL) {
    return process.env.EXPO_PUBLIC_API_URL;
  }
  if (Platform.OS === 'web' && typeof window !== 'undefined' && (window as any).location?.origin) {
    const origin = window.location.origin;
    const port = window.location.port;
    if (port === '8088' || port === '8080' || port === '8089') {
      return origin;
    }
  }
  return CLOUD_API_URL;
};

export const BACKEND_BASE_URL = getBackendBaseUrl();

/** Row of GET /api/anm/ashas (AshaWorkerDto). */
export interface AnmAshaWorker {
  id?: number;
  phone: string;
  name: string;
  villageName?: string;
}

/** Row of GET /api/anm/data/{ashaPhone}/forms (SurveyResponseDto). */
export interface AnmSurveyForm {
  id: number;
  familyUnitId?: number;
  familyMemberId?: number;
  categoryCode: 'PREGNANCY' | 'DISEASE' | 'CHILD' | 'GENERAL' | string;
  ashaWorkerPhone: string;
  answers?: Record<string, any>;
  syncedAt?: string;
  offlineId?: string;
  createdAt?: string;
  memberName?: string;
  familyHeadName?: string;
}

/** Row of GET /api/asha/cho/workers (ChoReferralService.listSectorWorkers). */
export interface ChoSectorWorker {
  phone: string;
  name: string;
  villageName?: string | null;
  role: 'ASHA' | 'ANM' | string;
  familyCount: number;
  surveyCount: number;
  referralCount: number;
  pendingReferralCount: number;
  // Performance fields (older backends omit them → 0 / null).
  pregnantCount: number;
  ncdCount: number;
  childCount: number;
  surveys7d: number;
  surveys30d: number;
  tasksDone: number;
  tasksOpen: number;
  tasksOverdue: number;
  familiesVisited30d: number;
  lastActive: string | null;
  attendanceStatus?: 'PRESENT' | 'OD' | 'ABSENT' | 'NOT_MARKED' | string;
  attendanceSource?: 'AUTO' | 'MANUAL' | null;
  attendanceNote?: string | null;
  completedFlatsToday?: number;
  visitsLoggedToday?: number;
  firstCheckIn?: string | null;
  latestTimestamp?: string | null;
  totalFieldMinsToday?: number;
  completedDrivesToday?: number;
  completedSurveysToday?: number;
}

export interface ChoDailyVisitRow {
  id: number;
  offlineId?: string;
  buildingName?: string | null;
  wing?: string | null;
  floor?: string | null;
  flatUnitNumber?: string | null;
  headName?: string | null;
  memberName?: string | null;
  startTime?: string | null;
  endTime?: string | null;
  durationMins?: number | null;
  visitStatus: string;
  outcome?: string | null;
  notes?: string | null;
  visitDate: string;
}

export interface ChoDailyVisitsResponse {
  date: string;
  attendance: {
    status: string;
    source?: string | null;
    markedBy?: string | null;
    markedAt?: string | null;
    note?: string | null;
  };
  visits: ChoDailyVisitRow[];
}

/** GET /api/asha/cho/workers/{phone}/activity */
export interface ChoWorkerActivity {
  daily: { date: string; surveys: number; tasksDone: number }[];
  recent: {
    kind: 'SURVEY' | 'TASK';
    category: string;
    memberName?: string | null;
    houseNumber?: string | null;
    villageName?: string | null;
    status?: string | null;
    at: string;
  }[];
}

// Required for ngrok free tier to skip the browser warning interstitial page
const NGROK_HEADERS: Record<string, string> = {
  'ngrok-skip-browser-warning': '1',
};

export interface SyncResult {
  success: boolean;
  mode: 'ONLINE_SYNCED' | 'OFFLINE_QUEUED' | 'QR_PREPARED';
  message: string;
  syncedCount: number;
  qrPayload?: string;
  downloadedTasksCount?: number;
  requiresLogin?: boolean;
  passwordChangeRequired?: boolean;
}

export interface AuthSessionHandlers {
  refreshAccessToken?: () => Promise<boolean>;
  onPasswordChangeRequired?: () => void;
  onSessionExpired?: () => void;
}

let registeredAuthHandlers: AuthSessionHandlers | null = null;

export function registerAuthSessionHandlers(handlers: AuthSessionHandlers | null): void {
  registeredAuthHandlers = handlers;
}

type SyncLang = 'en' | 'mr' | string;
const msg = (lang: SyncLang, en: string, mr: string) => (lang === 'mr' ? mr : en);

/**
 * Auto-sync coordination (shared by heartbeat, NetInfo, browser events and manual taps):
 * - single-flight: concurrent callers share one in-flight run, so the same outbox batch
 *   is never uploaded twice in parallel;
 * - exponential backoff after a failed upload (1s, 2s, 4s ... capped at 5 min) so a
 *   failing server is not hammered every 5 s by the heartbeat.
 */
let inFlightSync: Promise<SyncResult> | null = null;
let resyncQueued = false;
let consecutiveFailures = 0;
let nextAttemptAt = 0;
const MAX_BACKOFF_MS = 5 * 60 * 1000;
const UPLOAD_DOWNLOAD_TIMEOUT_MS = 45000;
const ANM_CHO_TIMEOUT_MS = 18000;
const PING_TIMEOUT_MS = 15000;

async function fetchWithTimeout(
  url: string,
  init: RequestInit = {},
  timeoutMs: number = ANM_CHO_TIMEOUT_MS
): Promise<Response> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timeoutId);
  }
}

async function readErrorBodySafe(res: Response): Promise<any> {
  try {
    const target = typeof (res as any).clone === 'function' ? (res as any).clone() : res;
    return await target.json();
  } catch {
    return null;
  }
}

async function fetchWithAuthRecovery(
  url: string,
  buildInit: () => RequestInit,
  timeoutMs: number = ANM_CHO_TIMEOUT_MS
): Promise<{ response: Response; errorBody: any; passwordChangeRequired: boolean }> {
  let response = await fetchWithTimeout(url, buildInit(), timeoutMs);
  if (response.status === 401 && registeredAuthHandlers?.refreshAccessToken) {
    const refreshed = await registeredAuthHandlers.refreshAccessToken().catch(() => false);
    if (refreshed) {
      response = await fetchWithTimeout(url, buildInit(), timeoutMs);
    }
  }
  let errorBody: any = null;
  let passwordChangeRequired = false;
  if (!response.ok) {
    errorBody = await readErrorBodySafe(response);
    if (response.status === 403 && errorBody?.error === 'PASSWORD_CHANGE_REQUIRED') {
      passwordChangeRequired = true;
      registeredAuthHandlers?.onPasswordChangeRequired?.();
    } else if (response.status === 401) {
      registeredAuthHandlers?.onSessionExpired?.();
    }
  }
  return { response, errorBody, passwordChangeRequired };
}

function registerFailure(): void {
  consecutiveFailures += 1;
  const delay = Math.min(1000 * 2 ** (consecutiveFailures - 1), MAX_BACKOFF_MS);
  nextAttemptAt = Date.now() + delay;
}

function registerSuccess(): void {
  consecutiveFailures = 0;
  nextAttemptAt = 0;
}

export class SyncApi {
  /**
   * Register a newly created ANM QR session with the backend so ASHA workers can transfer records live
   */
  static async registerAnmSession(
    title: string,
    category: string,
    qrCode: string,
    anmPhone: string = '9876543211'
  ): Promise<boolean> {
    try {
      const res = await fetchWithTimeout(`${BACKEND_BASE_URL}/api/anm/session`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-ANM-Phone': anmPhone,
          ...NGROK_HEADERS, ...authHeader(),
        },
        body: JSON.stringify({ title, category, qrCode }),
      }, ANM_CHO_TIMEOUT_MS);
      return res.ok;
    } catch (e) {
      console.warn('Could not register ANM session with backend:', e);
      return false;
    }
  }

  static async getAnmIncomingData(anmPhone: string = '9876543211'): Promise<any[]> {
    try {
      const res = await fetchWithTimeout(`${BACKEND_BASE_URL}/api/anm/data?section=ALL`, {
        headers: { 'X-ANM-Phone': anmPhone, ...NGROK_HEADERS, ...authHeader() },
      }, ANM_CHO_TIMEOUT_MS);
      if (res.ok) return await res.json();
      return [];
    } catch {
      return [];
    }
  }

  /** ASHAs assigned to the signed-in ANM. Throws on network/HTTP failure so callers can show a retry state. */
  static async getAnmAshas(): Promise<AnmAshaWorker[]> {
    const { response: res, errorBody } = await fetchWithAuthRecovery(
      `${BACKEND_BASE_URL}/api/anm/ashas`,
      () => ({ headers: { ...NGROK_HEADERS, ...authHeader() } }),
      ANM_CHO_TIMEOUT_MS
    );
    if (!res.ok) {
      if (res.status === 403 && errorBody?.error === 'PASSWORD_CHANGE_REQUIRED') {
        throw new Error('PASSWORD_CHANGE_REQUIRED');
      }
      throw new Error(`ashas ${res.status}`);
    }
    const data = await res.json();
    return Array.isArray(data) ? data : [];
  }

  /** All forms an ASHA has sent to ANM (newest first). Throws on failure. */
  static async getAnmAshaForms(ashaPhone: string): Promise<AnmSurveyForm[]> {
    const { response: res, errorBody } = await fetchWithAuthRecovery(
      `${BACKEND_BASE_URL}/api/anm/data/${encodeURIComponent(ashaPhone)}/forms`,
      () => ({ headers: { ...NGROK_HEADERS, ...authHeader() } }),
      ANM_CHO_TIMEOUT_MS
    );
    if (!res.ok) {
      if (res.status === 403 && errorBody?.error === 'PASSWORD_CHANGE_REQUIRED') {
        throw new Error('PASSWORD_CHANGE_REQUIRED');
      }
      throw new Error(`forms ${res.status}`);
    }
    const data = await res.json();
    return Array.isArray(data) ? data : [];
  }

  /**
   * Workers in the signed-in CHO's sector with live activity counts.
   * A CHO with no registered workers yet gets 403 NO_SECTOR, which is returned as an empty list.
   * Throws on network/other HTTP failure so callers can show a retry state.
   */
  static async getChoSectorWorkers(): Promise<ChoSectorWorker[]> {
    const { response: res, errorBody } = await fetchWithAuthRecovery(
      `${BACKEND_BASE_URL}/api/asha/cho/workers`,
      () => ({ headers: { ...NGROK_HEADERS, ...authHeader() } }),
      ANM_CHO_TIMEOUT_MS
    );
    if (res.status === 403) {
      if (errorBody?.error === 'PASSWORD_CHANGE_REQUIRED') throw new Error('PASSWORD_CHANGE_REQUIRED');
      if (errorBody && errorBody.error === 'NO_SECTOR') return [];
      throw new Error('cho workers 403');
    }
    if (!res.ok) throw new Error(`cho workers ${res.status}`);
    const data = await res.json();
    return Array.isArray(data)
      ? data.map((w: any) => ({
          ...w,
          familyCount: Number(w.familyCount) || 0,
          surveyCount: Number(w.surveyCount) || 0,
          referralCount: Number(w.referralCount) || 0,
          pendingReferralCount: Number(w.pendingReferralCount) || 0,
          pregnantCount: Number(w.pregnantCount) || 0,
          ncdCount: Number(w.ncdCount) || 0,
          childCount: Number(w.childCount) || 0,
          surveys7d: Number(w.surveys7d) || 0,
          surveys30d: Number(w.surveys30d) || 0,
          tasksDone: Number(w.tasksDone) || 0,
          tasksOpen: Number(w.tasksOpen) || 0,
          tasksOverdue: Number(w.tasksOverdue) || 0,
          familiesVisited30d: Number(w.familiesVisited30d) || 0,
          lastActive: w.lastActive || null,
          attendanceStatus: w.attendanceStatus || 'NOT_MARKED',
          attendanceSource: w.attendanceSource || null,
          attendanceNote: w.attendanceNote || null,
          completedFlatsToday: Number(w.completedFlatsToday) || 0,
          visitsLoggedToday: Number(w.visitsLoggedToday) || 0,
          firstCheckIn: w.firstCheckIn || null,
          latestTimestamp: w.latestTimestamp || null,
          totalFieldMinsToday: Number(w.totalFieldMinsToday) || 0,
          completedDrivesToday: Number(w.completedDrivesToday) || 0,
          completedSurveysToday: Number(w.completedSurveysToday) || 0,
        }))
      : [];
  }

  /** Daily flat-by-flat visit breakdown + attendance record for one worker in the CHO sector. */
  static async getChoWorkerDailyVisits(phone: string, date?: string): Promise<ChoDailyVisitsResponse> {
    const qs = date ? `?date=${encodeURIComponent(date)}` : '';
    const { response: res, errorBody } = await fetchWithAuthRecovery(
      `${BACKEND_BASE_URL}/api/asha/cho/workers/${encodeURIComponent(phone)}/daily-visits${qs}`,
      () => ({ headers: { ...NGROK_HEADERS, ...authHeader() } }),
      ANM_CHO_TIMEOUT_MS
    );
    if (!res.ok) {
      if (res.status === 403 && errorBody?.error === 'PASSWORD_CHANGE_REQUIRED') {
        throw new Error('PASSWORD_CHANGE_REQUIRED');
      }
      throw new Error(`daily visits ${res.status}`);
    }
    return await res.json();
  }

  /** Manual CHO attendance / OD override (PRESENT | OD | ABSENT). */
  static async markChoWorkerAttendance(
    phone: string,
    status: 'PRESENT' | 'OD' | 'ABSENT',
    note?: string,
    date?: string
  ): Promise<boolean> {
    try {
      const { response: res } = await fetchWithAuthRecovery(
        `${BACKEND_BASE_URL}/api/asha/cho/workers/${encodeURIComponent(phone)}/attendance`,
        () => ({
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...NGROK_HEADERS, ...authHeader() },
          body: JSON.stringify({ status, note: note || null, date: date || null }),
        }),
        ANM_CHO_TIMEOUT_MS
      );
      return res.ok;
    } catch {
      return false;
    }
  }

  /** Daily trend (14 days) + recent activity of one sector worker. Throws on failure. */
  static async getChoWorkerActivity(phone: string): Promise<ChoWorkerActivity> {
    const { response: res, errorBody } = await fetchWithAuthRecovery(
      `${BACKEND_BASE_URL}/api/asha/cho/workers/${encodeURIComponent(phone)}/activity`,
      () => ({ headers: { ...NGROK_HEADERS, ...authHeader() } }),
      ANM_CHO_TIMEOUT_MS
    );
    if (!res.ok) {
      if (res.status === 403 && errorBody?.error === 'PASSWORD_CHANGE_REQUIRED') {
        throw new Error('PASSWORD_CHANGE_REQUIRED');
      }
      throw new Error(`worker activity ${res.status}`);
    }
    const data = await res.json();
    return {
      daily: Array.isArray(data?.daily)
        ? data.daily.map((d: any) => ({ date: d.date, surveys: Number(d.surveys) || 0, tasksDone: Number(d.tasksDone) || 0 }))
        : [],
      recent: Array.isArray(data?.recent) ? data.recent : [],
    };
  }

  /**
   * Check if backend cloud server is reachable (internet connectivity check)
   */
  static async pingServer(): Promise<boolean> {
    try {
      const headers: Record<string, string> = {};
      if (BACKEND_BASE_URL.includes('ngrok')) {
        headers['ngrok-skip-browser-warning'] = '1';
      }
      const res = await fetchWithTimeout(
        `${BACKEND_BASE_URL}/actuator/health`,
        {
          method: 'GET',
          ...(Object.keys(headers).length > 0 ? { headers } : {}),
        },
        PING_TIMEOUT_MS
      );
      return res.status >= 200 && res.status < 500;
    } catch {
      return false;
    }
  }

  /**
   * Uploads all pending local outbox records to backend, and downloads remote referral updates.
   * If offline or unreachable, ensures data remains safely persisted in outbox.
   */
  static async syncOutbox(
    ashaPhone: string = getStorageWorkerPhone(),
    sectionFilter: string = 'CHILD_VAX',
    options: { lang?: SyncLang; force?: boolean; role?: string; skipPing?: boolean } = {}
  ): Promise<SyncResult> {
    const lang = options.lang || 'en';
    const role = options.role || 'ASHA';
    if (inFlightSync) return inFlightSync;

    if (!options.force && Date.now() < nextAttemptAt) {
      const pending = await OfflineStorageService.getPendingOutbox();
      return {
        success: false,
        mode: 'OFFLINE_QUEUED',
        message: msg(
          lang,
          `${pending.length} records saved on this device. Will try uploading again soon.`,
          `${pending.length} नोंदी फोनमध्ये सुरक्षित आहेत. लवकरच पुन्हा पाठवण्याचा प्रयत्न होईल.`
        ),
        syncedCount: 0,
      };
    }

    let shouldFollowUp = false;
    inFlightSync = this.runSyncOutbox(ashaPhone, sectionFilter, lang, role, Boolean(options.skipPing))
      .then((res) => {
        if (resyncQueued && !res.requiresLogin) {
          shouldFollowUp = true;
        }
        resyncQueued = false;
        return res;
      })
      .finally(() => {
        inFlightSync = null;
        if (shouldFollowUp) {
          SyncApi.syncOutbox(ashaPhone, sectionFilter, { lang, role, force: false, skipPing: true }).catch(() => {});
        }
      });
    return inFlightSync;
  }

  /**
   * Clears the failure backoff. Called after a new local write: fresh data deserves an
   * immediate attempt instead of waiting out a backoff earned by an older failure.
   */
  static resetBackoff(): void {
    registerSuccess();
    if (inFlightSync !== null) {
      resyncQueued = true;
    }
  }

  /** True while an outbox sync is running (lets callers skip redundant triggers). */
  static isSyncInFlight(): boolean {
    return inFlightSync !== null;
  }

  /** True while failure backoff is active (lets heartbeat skip thrash). */
  static isBackoffActive(): boolean {
    return Date.now() < nextAttemptAt;
  }

  private static async runSyncOutbox(
    ashaPhone: string,
    sectionFilter: string,
    lang: SyncLang,
    role: string,
    skipPing: boolean = false
  ): Promise<SyncResult> {
    const isOnline = skipPing ? true : await this.pingServer();

    if (!isOnline) {
      const pendingItems = await OfflineStorageService.getPendingOutbox();
      const qrPayload = await OfflineStorageService.exportClusterDataJson(sectionFilter);
      return {
        success: true,
        mode: 'OFFLINE_QUEUED',
        message: msg(
          lang,
          `No internet right now. ${pendingItems.length} records are saved safely on this phone and will upload when connected.`,
          `सध्या इंटरनेट नाही. ${pendingItems.length} नोंदी फोनमध्ये सुरक्षित आहेत आणि नेटवर्क मिळताच आपोआप पाठवल्या जातील.`
        ),
        syncedCount: pendingItems.length,
        qrPayload,
      };
    }

    try {
      const pendingItems = await OfflineStorageService.getPendingOutbox();

      // 1. UPLOAD ALL PENDING LOCAL CHANGES TO CLOUD (sync contract v2, coalesced & chunked)
      let uploadedOk = 0;
      let failedCount = 0;
      let retryCount = 0;
      let authRejected = false;
      let passwordChangeRequired = false;
      if (pendingItems.length > 0) {
        const [famList, memList, taskList, vaxList] = await Promise.all([
          OfflineStorageService.getFamilies(),
          OfflineStorageService.getMembers(),
          OfflineStorageService.getFollowUps(),
          OfflineStorageService.getChildVaccinations(),
        ]);
        const builtChunks = buildUploadChunks(pendingItems, {
          families: famList,
          members: memList,
          followUps: taskList,
          vaccinations: vaxList,
        });

        if (builtChunks.unsupportedIds.length > 0) {
          const unsupportedOutcomes: OutboxOutcome[] = builtChunks.unsupportedIds.map((id) => ({
            id,
            outcome: 'FAILED' as const,
            error: 'UNSUPPORTED_ACTION',
          }));
          await OfflineStorageService.applyOutboxOutcomes(unsupportedOutcomes);
          failedCount += unsupportedOutcomes.length;
        }

        let uploadAborted = false;
        for (const chunk of builtChunks.chunks) {
          if (chunk.uploadedIds.length === 0) continue;
          let uploadRes: Response;
          let chunkPasswordChangeReq = false;
          try {
            const recovered = await fetchWithAuthRecovery(
              `${BACKEND_BASE_URL}/api/sync/upload`,
              () => ({
                method: 'POST',
                headers: {
                  'Content-Type': 'application/json',
                  'X-ASHA-Phone': ashaPhone,
                  ...NGROK_HEADERS, ...authHeader(),
                },
                body: JSON.stringify(chunk.body),
              }),
              UPLOAD_DOWNLOAD_TIMEOUT_MS
            );
            uploadRes = recovered.response;
            chunkPasswordChangeReq = recovered.passwordChangeRequired;
          } catch {
            const retryOutcomes = planOutcomes(pendingItems, chunk.uploadedIds, null, chunk.coalescedIds);
            await OfflineStorageService.applyOutboxOutcomes(retryOutcomes);
            retryCount += retryOutcomes.filter((o) => o.outcome === 'RETRY').length;
            uploadAborted = true;
            break;
          }

          let ack: { results?: SyncRecordResult[]; rejected?: number } | null = null;
          if (uploadRes.ok) {
            try {
              ack = await uploadRes.json();
            } catch {
              ack = { rejected: 0 }; // Empty 2xx body from a v1 server: treat as fully accepted.
            }
          }
          if (chunkPasswordChangeReq) {
            passwordChangeRequired = true;
          } else if (uploadRes.status === 401 || uploadRes.status === 403) {
            authRejected = true;
          }
          if (ack?.results) {
            await OfflineStorageService.applyServerIds(collectServerIds(ack.results));
          }
          // Non-2xx → ack stays null → every uploaded item in this chunk is retried.
          const chunkOutcomes = planOutcomes(pendingItems, chunk.uploadedIds, ack, chunk.coalescedIds);
          await OfflineStorageService.applyOutboxOutcomes(chunkOutcomes);
          uploadedOk += chunkOutcomes.filter((o) => o.outcome === 'SYNCED').length;
          failedCount += chunkOutcomes.filter((o) => o.outcome === 'FAILED').length;
          retryCount += chunkOutcomes.filter((o) => o.outcome === 'RETRY').length;

          if (passwordChangeRequired || authRejected || !uploadRes.ok) {
            uploadAborted = !authRejected && !passwordChangeRequired;
            break;
          }
        }

        if (passwordChangeRequired) {
          registerFailure();
          return {
            success: false,
            mode: 'OFFLINE_QUEUED',
            requiresLogin: false,
            passwordChangeRequired: true,
            message: msg(
              lang,
              `Please change your temporary password before uploading. ${retryCount} records are safe on this phone.`,
              `नोंदी पाठवण्यापूर्वी कृपया तुमचा तात्पुरता पासवर्ड बदला. ${retryCount} नोंदी फोनमध्ये सुरक्षित आहेत.`
            ),
            syncedCount: uploadedOk,
          };
        }

        if (authRejected) {
          registerFailure();
          return {
            success: false,
            mode: 'OFFLINE_QUEUED',
            requiresLogin: true,
            message: msg(
              lang,
              `Please sign in again. ${retryCount} records are safe on this phone.`,
              `कृपया पुन्हा साइन इन करा. ${retryCount} नोंदी फोनमध्ये सुरक्षित आहेत.`
            ),
            syncedCount: uploadedOk,
          };
        }

        if (uploadAborted) {
          registerFailure();
          return {
            success: false,
            mode: 'OFFLINE_QUEUED',
            message: msg(
              lang,
              `Could not upload right now. ${retryCount} records are safe and will be retried.`,
              `सध्या माहिती पाठवता आली नाही. ${retryCount} नोंदी सुरक्षित आहेत, पुन्हा प्रयत्न होईल.`
            ),
            syncedCount: uploadedOk,
          };
        }

        const tailOutcomes: OutboxOutcome[] = [];
        // ANM dispatch has its own endpoint; only retire the item when the server confirms it.
        for (const anmItem of builtChunks.anmSends) {
          let outcome: OutboxOutcome;
          try {
            const recovered = await fetchWithAuthRecovery(
              `${BACKEND_BASE_URL}/api/sync/send-to-anm`,
              () => ({
                method: 'POST',
                headers: {
                  'Content-Type': 'application/json',
                  'X-ASHA-Phone': ashaPhone,
                  ...NGROK_HEADERS, ...authHeader(),
                },
                body: JSON.stringify({
                  section: anmItem.payload?.sectionFilter || 'ALL',
                  anmIdentifier: parseQrIdentifier(anmItem.payload?.anmPhoneOrCode || '') || anmItem.payload?.anmPhoneOrCode || '',
                }),
              }),
              ANM_CHO_TIMEOUT_MS
            );
            const res = recovered.response;
            if (res.ok) {
              outcome = { id: anmItem.id, outcome: 'SYNCED' };
            } else if (recovered.passwordChangeRequired) {
              passwordChangeRequired = true;
              outcome = { id: anmItem.id, outcome: 'RETRY', error: 'PASSWORD_CHANGE_REQUIRED' };
            } else if (res.status === 401 || res.status === 403) {
              authRejected = true;
              outcome = { id: anmItem.id, outcome: 'RETRY', error: 'SESSION_EXPIRED' };
            } else if (res.status === 400 || res.status === 422) {
              outcome = { id: anmItem.id, outcome: 'FAILED', error: 'ANM_NOT_FOUND' };
            } else {
              const attempts = (anmItem.retryCount || 0) + 1;
              outcome =
                attempts >= MAX_RETRYABLE_ATTEMPTS
                  ? { id: anmItem.id, outcome: 'FAILED', error: 'ANM_SEND_FAILED' }
                  : { id: anmItem.id, outcome: 'RETRY', error: 'ANM_SEND_FAILED' };
            }
          } catch (anmErr) {
            console.warn('ANM remote sync note:', anmErr);
            const attempts = (anmItem.retryCount || 0) + 1;
            outcome =
              attempts >= MAX_RETRYABLE_ATTEMPTS
                ? { id: anmItem.id, outcome: 'FAILED', error: 'ANM_SEND_FAILED' }
                : { id: anmItem.id, outcome: 'RETRY', error: 'ANM_SEND_FAILED' };
          }
          tailOutcomes.push(outcome);
        }

        // CHO sector validations (physical referral triage / transport sign-off).
        for (const approval of builtChunks.choApprovals) {
          let outcome: OutboxOutcome;
          try {
            const recovered = await fetchWithAuthRecovery(
              `${BACKEND_BASE_URL}/api/asha/referrals/${approval.payload.serverTaskId}/approve`,
              () => ({
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'X-ASHA-Phone': ashaPhone, ...NGROK_HEADERS, ...authHeader() },
                body: JSON.stringify({ note: approval.payload.note || null }),
              }),
              ANM_CHO_TIMEOUT_MS
            );
            const res = recovered.response;
            if (recovered.passwordChangeRequired) {
              passwordChangeRequired = true;
            } else if (res.status === 401 || res.status === 403) {
              authRejected = true;
            }
            const attempts = (approval.retryCount || 0) + 1;
            outcome = res.ok
              ? { id: approval.id, outcome: 'SYNCED' }
              : recovered.passwordChangeRequired
              ? { id: approval.id, outcome: 'RETRY', error: 'PASSWORD_CHANGE_REQUIRED' }
              : res.status === 404 || res.status === 403
              ? { id: approval.id, outcome: 'FAILED', error: res.status === 404 ? 'NOT_IN_SECTOR' : 'NO_SECTOR' }
              : attempts >= MAX_RETRYABLE_ATTEMPTS
              ? { id: approval.id, outcome: 'FAILED', error: 'HTTP_' + res.status }
              : { id: approval.id, outcome: 'RETRY', error: 'HTTP_' + res.status };
          } catch {
            const attempts = (approval.retryCount || 0) + 1;
            outcome =
              attempts >= MAX_RETRYABLE_ATTEMPTS
                ? { id: approval.id, outcome: 'FAILED', error: 'NETWORK' }
                : { id: approval.id, outcome: 'RETRY', error: 'NETWORK' };
          }
          tailOutcomes.push(outcome);
        }

        if (tailOutcomes.length > 0) {
          await OfflineStorageService.applyOutboxOutcomes(tailOutcomes);
          uploadedOk += tailOutcomes.filter((o) => o.outcome === 'SYNCED').length;
          failedCount += tailOutcomes.filter((o) => o.outcome === 'FAILED').length;
          retryCount += tailOutcomes.filter((o) => o.outcome === 'RETRY').length;
        }

        if (passwordChangeRequired) {
          registerFailure();
          return {
            success: false,
            mode: 'OFFLINE_QUEUED',
            requiresLogin: false,
            passwordChangeRequired: true,
            message: msg(
              lang,
              `Please change your temporary password before uploading. ${retryCount} records are safe on this phone.`,
              `नोंदी पाठवण्यापूर्वी कृपया तुमचा तात्पुरता पासवर्ड बदला. ${retryCount} नोंदी फोनमध्ये सुरक्षित आहेत.`
            ),
            syncedCount: uploadedOk,
          };
        }

        if (authRejected) {
          registerFailure();
          return {
            success: false,
            mode: 'OFFLINE_QUEUED',
            requiresLogin: true,
            message: msg(
              lang,
              `Please sign in again. ${retryCount} records are safe on this phone.`,
              `कृपया पुन्हा साइन इन करा. ${retryCount} नोंदी फोनमध्ये सुरक्षित आहेत.`
            ),
            syncedCount: uploadedOk,
          };
        }

        if (retryCount > 0 && uploadedOk === 0) {
          registerFailure();
          return {
            success: false,
            mode: 'OFFLINE_QUEUED',
            message: msg(
              lang,
              `Could not upload right now. ${retryCount} records are safe and will be retried.`,
              `सध्या माहिती पाठवता आली नाही. ${retryCount} नोंदी सुरक्षित आहेत, पुन्हा प्रयत्न होईल.`
            ),
            syncedCount: 0,
          };
        }
      }

      // 2. DOWNLOAD REMOTE REFERRAL & PATIENT UPDATES (delta via stored serverTimestamp)
      let newReferralsCount = 0;
      let downloadAuthRejected = false;
      let downloadPasswordChangeRequired = false;
      let downloadFailed = false;
      try {
        const [lastSync, localFamilies] = await Promise.all([
          OfflineStorageService.getLastSyncTimestamp(),
          OfflineStorageService.getFamilies(),
        ]);
        const sinceParam = localFamilies.length > 0 && lastSync ? lastSync : '1970-01-01T00:00:00Z';
        const recoveredDl = await fetchWithAuthRecovery(
          `${BACKEND_BASE_URL}/api/sync/download?since=${encodeURIComponent(sinceParam)}`,
          () => ({
            headers: { 'X-ASHA-Phone': ashaPhone, ...NGROK_HEADERS, ...authHeader() },
          }),
          UPLOAD_DOWNLOAD_TIMEOUT_MS
        );
        const downloadRes = recoveredDl.response;

        if (recoveredDl.passwordChangeRequired) {
          downloadPasswordChangeRequired = true;
        } else if (downloadRes.status === 401 || downloadRes.status === 403) {
          downloadAuthRejected = true;
        } else if (downloadRes.ok) {
          const remoteData = await downloadRes.json();

          // 🌟 Rehydrate & merge remote buildings, families, members, visit logs, and tombstones into local storage
          if (
            (remoteData.buildings && Array.isArray(remoteData.buildings)) ||
            (remoteData.families && Array.isArray(remoteData.families)) ||
            (remoteData.members && Array.isArray(remoteData.members)) ||
            (remoteData.visitLogs && Array.isArray(remoteData.visitLogs)) ||
            (remoteData.deletedFamilyIds && Array.isArray(remoteData.deletedFamilyIds)) ||
            (remoteData.deletedMemberIds && Array.isArray(remoteData.deletedMemberIds))
          ) {
            await OfflineStorageService.mergeRemoteLedger(
              remoteData.families || [],
              remoteData.members || [],
              [...(remoteData.deletedFamilyIds || []), ...(remoteData.deletedFamilyClientUuids || [])],
              [...(remoteData.deletedMemberIds || []), ...(remoteData.deletedMemberClientUuids || [])],
              remoteData.visitLogs || [],
              remoteData.buildings || []
            );
          }

          if (remoteData.followUps && Array.isArray(remoteData.followUps)) {
            for (const remTask of remoteData.followUps) {
              if (remTask.taskType === 'REFERRAL_MISSED' && remTask.status === 'PENDING') {
                const days = remTask.title?.includes('15')
                  ? 15
                  : remTask.title?.includes('30')
                  ? 30
                  : 7;

                if (remTask.id == null || remTask.houseNumber == null) continue;
                const sourceReferralId = `remote-${remTask.id}`;
                const existingTasks = await OfflineStorageService.getFollowUps();
                if (existingTasks.some((t) => String(t.sourceReferralId) === sourceReferralId)) continue;

                await OfflineStorageService.ingestMissedReferral({
                  memberName: remTask.memberName || msg(lang, 'Beneficiary', 'लाभार्थी'),
                  houseNumber: remTask.houseNumber,
                  daysOverdue: days,
                  referralReason: remTask.title || msg(lang, 'Hospital referral follow-up', 'रुग्णालय संदर्भ पाठपुरावा'),
                  sourceReferralId,
                });
                newReferralsCount++;
              }
            }
            const addedRemoteTasks = await OfflineStorageService.applyRemoteFollowUpStatus(remoteData.followUps);
            newReferralsCount += addedRemoteTasks;
          }

          if (typeof remoteData?.serverTimestamp === 'string' && remoteData.serverTimestamp.trim()) {
            await OfflineStorageService.setLastSyncTimestamp(remoteData.serverTimestamp);
          }
        } else {
          downloadFailed = true;
          console.warn(`Download sync returned HTTP ${downloadRes.status}`);
        }
      } catch (dlErr) {
        downloadFailed = true;
        console.warn('Could not complete download sync:', dlErr);
      }

      if (downloadPasswordChangeRequired) {
        registerFailure();
        return {
          success: false,
          mode: 'OFFLINE_QUEUED',
          requiresLogin: false,
          passwordChangeRequired: true,
          message: msg(
            lang,
            'Please change your temporary password before syncing. Your records are safe on this phone.',
            'सिंक करण्यापूर्वी कृपया तुमचा तात्पुरता पासवर्ड बदला. तुमच्या नोंदी फोनमध्ये सुरक्षित आहेत.'
          ),
          syncedCount: uploadedOk,
        };
      }

      if (downloadAuthRejected) {
        registerFailure();
        return {
          success: false,
          mode: 'OFFLINE_QUEUED',
          requiresLogin: true,
          message: msg(
            lang,
            'Please sign in again. Your records are safe on this phone.',
            'कृपया पुन्हा साइन इन करा. तुमच्या नोंदी फोनमध्ये सुरक्षित आहेत.'
          ),
          syncedCount: uploadedOk,
        };
      }

      // CHO: refresh sector referrals from every ASHA in the sector.
      if (role === 'CHO') {
        try {
          const res = await fetchWithTimeout(
            `${BACKEND_BASE_URL}/api/asha/cho/referrals?scope=all`,
            {
              headers: { 'X-ASHA-Phone': ashaPhone, ...NGROK_HEADERS, ...authHeader() },
            },
            ANM_CHO_TIMEOUT_MS
          );
          if (res.ok) {
            const rows = await res.json();
            if (Array.isArray(rows)) await OfflineStorageService.mergeChoSectorReferrals(rows);
          }
        } catch (choErr) {
          console.warn('CHO sector referrals not refreshed:', choErr);
        }
      }

      if (retryCount > 0 || downloadFailed) registerFailure();
      else registerSuccess();
      const partsMr = [`${uploadedOk} बदल पाठवले.`];
      const partsEn = [`Uploaded ${uploadedOk} changes.`];
      if (downloadFailed) {
        partsMr.push('नवीन अपडेट्स मिळू शकले नाहीत.');
        partsEn.push('Could not fetch latest updates.');
      }
      if (retryCount > 0) {
        partsMr.push(`${retryCount} पाठवणे बाकी.`);
        partsEn.push(`${retryCount} waiting to upload.`);
      }
      if (failedCount > 0) {
        partsMr.push(`${failedCount} नोंदी तपासणे आवश्यक आहे.`);
        partsEn.push(`${failedCount} need review before uploading.`);
      }
      if (newReferralsCount > 0) {
        partsMr.push(`${newReferralsCount} नवीन संदर्भ मिळाले.`);
        partsEn.push(`${newReferralsCount} new referrals received.`);
      }
      return {
        success: failedCount === 0 && retryCount === 0,
        mode: 'ONLINE_SYNCED',
        message: msg(lang, partsEn.join(' '), partsMr.join(' ')),
        syncedCount: uploadedOk,
        downloadedTasksCount: newReferralsCount,
      };
    } catch (err: any) {
      console.warn('Upload paused:', err?.message);
      registerFailure();
      return {
        success: false,
        mode: 'OFFLINE_QUEUED',
        message: msg(
          lang,
          'Could not upload right now. Your records are safe on this phone.',
          'सध्या माहिती पाठवता आली नाही. तुमच्या नोंदी फोनमध्ये सुरक्षित आहेत.'
        ),
        syncedCount: 0,
      };
    }
  }

  /**
   * Simulates an incoming missed referral from the hospital system (e.g. 7 days or 15 days missed)
   * Connects to backend if online, or immediately updates local storage and family matrix dots!
   */
  static async simulateMissedReferral(params: {
    daysOverdue: number; // 7, 15, or 30
    houseNumber: number | string;
    referralReason: string;
    memberName: string;
  }): Promise<{ task: any; family: any; syncedOnline: boolean }> {
    let syncedOnline = false;
    const isOnline = await this.pingServer();

    if (isOnline) {
      try {
        const res = await fetchWithTimeout(
          `${BACKEND_BASE_URL}/api/followups/simulate-missed-referral?daysOverdue=${params.daysOverdue}&houseNumber=${params.houseNumber}&referralReason=${encodeURIComponent(
            params.referralReason
          )}`,
          {
            method: 'POST',
            headers: { 'X-ASHA-Phone': getStorageWorkerPhone(), ...NGROK_HEADERS, ...authHeader() },
          },
          ANM_CHO_TIMEOUT_MS
        );
        if (res.ok) {
          syncedOnline = true;
        }
      } catch (e) {
        console.warn('Backend call failed, applying locally:', e);
      }
    }

    // Always update local storage so changes immediately reflect on mobile UI
    const localResult = await OfflineStorageService.ingestMissedReferral({
      memberName: params.memberName,
      houseNumber: params.houseNumber,
      daysOverdue: params.daysOverdue,
      referralReason: params.referralReason,
    });

    return {
      ...localResult,
      syncedOnline,
    };
  }

  /**
   * Sends designated category surveys to ANM (either via backend or locally marks them)
   */
  static async sendDataToAnm(
    sectionFilter: string = 'ALL',
    anmPhoneOrCode: string,
    ashaPhone: string = getStorageWorkerPhone()
  ): Promise<SyncResult> {
    const isOnline = await this.pingServer();

    if (isOnline) {
      // The server forwards only surveys it already holds. Upload the local outbox FIRST,
      // otherwise forms filled offline never reach the ANM. A second pass catches records
      // written while an already-running background sync was using an older snapshot.
      const isFormItem = (i: OutboxItem) =>
        ['CREATE_FAMILY', 'UPDATE_FAMILY', 'ADD_MEMBER', 'SUBMIT_SURVEY', 'UPDATE_CHILD_VACCINE'].includes(i.action);
      for (let pass = 0; pass < 2; pass++) {
        const pendingForms = (await OfflineStorageService.getPendingOutbox()).filter(isFormItem);
        if (pendingForms.length === 0) break;
        await this.syncOutbox(ashaPhone, sectionFilter, { force: true });
      }
      const stillPending = (await OfflineStorageService.getPendingOutbox()).filter(isFormItem);
      if (stillPending.length > 0) {
        // Forms not on the server yet: queue the hand-off; runSyncOutbox sends SEND_TO_ANM
        // only after the uploads in the same run, so the ANM receives everything.
        const count = await OfflineStorageService.markSurveysSyncedToAnm(anmPhoneOrCode, sectionFilter);
        await OfflineStorageService.addToOutbox('SEND_TO_ANM', {
          sectionFilter,
          anmPhoneOrCode,
          timestamp: new Date().toISOString(),
        });
        return {
          success: true,
          mode: 'OFFLINE_QUEUED',
          message: `Queued to send to ANM (${stillPending.length} records still uploading).`,
          syncedCount: count,
          qrPayload: await OfflineStorageService.exportClusterDataJson(sectionFilter),
        };
      }

      try {
        const recovered = await fetchWithAuthRecovery(
          `${BACKEND_BASE_URL}/api/sync/send-to-anm`,
          () => ({
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'X-ASHA-Phone': ashaPhone,
              ...NGROK_HEADERS, ...authHeader(),
            },
            body: JSON.stringify({
              section: sectionFilter,
              anmIdentifier: parseQrIdentifier(anmPhoneOrCode) || anmPhoneOrCode,
            }),
          }),
          ANM_CHO_TIMEOUT_MS
        );
        const res = recovered.response;
        if (res.status === 422) {
          // Server could not match the code to an ANM and this ASHA has no assigned ANM: nothing is sent.
          return {
            success: false,
            mode: 'ONLINE_SYNCED',
            message: 'ANM_NOT_FOUND',
            syncedCount: 0,
          };
        }
        if (recovered.passwordChangeRequired) {
          return {
            success: false,
            mode: 'ONLINE_SYNCED',
            passwordChangeRequired: true,
            message: 'PASSWORD_CHANGE_REQUIRED',
            syncedCount: 0,
          };
        }
        if (res.status === 401 || res.status === 403) {
          // Session expired: do not pretend the hand-off happened.
          return { success: false, mode: 'ONLINE_SYNCED', requiresLogin: true, message: 'SESSION_EXPIRED', syncedCount: 0 };
        }
        if (res.ok) {
          const sentCount = await OfflineStorageService.markSurveysSyncedToAnm(anmPhoneOrCode, sectionFilter);
          return {
            success: true,
            mode: 'ONLINE_SYNCED',
            message: `Sent to ANM ${anmPhoneOrCode} via server.`,
            syncedCount: sentCount,
          };
        }
      } catch {
        // Fall back to local queue
      }
    }

    // Offline direct send (marks local surveys synced)
    const count = await OfflineStorageService.markSurveysSyncedToAnm(anmPhoneOrCode, sectionFilter);
    await OfflineStorageService.addToOutbox('SEND_TO_ANM', {
      sectionFilter,
      anmPhoneOrCode,
      timestamp: new Date().toISOString(),
    });

    const qrPayload = await OfflineStorageService.exportClusterDataJson(sectionFilter);

    return {
      success: true,
      mode: 'QR_PREPARED',
      message: `Saved offline: ${count} survey forms ready for ANM ${anmPhoneOrCode}.`,
      syncedCount: count,
      qrPayload,
    };
  }
}
