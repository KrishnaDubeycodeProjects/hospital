/**
 * Language-pack gate for voice features (Marathi `mr-IN`, English `en-IN`).
 *
 * Speech-to-text and text-to-speech must not fail in the field:
 *  - STT: on-device recognizer model (Android 13+, Google on-device speech service).
 *  - TTS: installed English/Marathi voice in the system TTS engine.
 *
 * STT model state is kept in a small observable store so the UI can:
 *  - ask the worker to download the pack for *their selected language* (never silently),
 *  - show live download status (banner) until the model is confirmed installed,
 *  - keep the mic blocked while the download is still running.
 */
import { Linking, Platform } from 'react-native';
import * as Speech from 'expo-speech';
import { ExpoSpeechRecognitionModule } from 'expo-speech-recognition';

/** Legacy coarse status (kept for older call sites). */
export type PackStatus = 'ready' | 'missing' | 'downloading' | 'unknown';

/**
 * - checking:    not probed yet
 * - ready:       model installed, on-device dictation works offline
 * - missing:     model can be downloaded but is not on the phone
 * - downloading: download started (system dialog on Android 13, background on 14+)
 * - scheduled:   Android queued the download for later (usually waits for Wi-Fi)
 * - failed:      the download reported an error
 * - unsupported: no on-device model API (Android ≤ 12, web, no Google speech service) →
 *                dictation keeps using the normal (online) recognizer, nothing to download
 */
export type VoicePackState = 'checking' | 'ready' | 'missing' | 'downloading' | 'scheduled' | 'failed' | 'unsupported';

const norm = (l: string) => (l || '').replace('_', '-').toLowerCase();
const baseOf = (l: string) => norm(l).split('-')[0];

const isMarathiCode = (l?: string, identifier?: string) => {
  const n = norm(l || '');
  const b = baseOf(l || '');
  if (b === 'mr' || b === 'mar' || n.startsWith('mr-') || n.startsWith('mar-')) return true;
  if (identifier && /(^|[-_])(mr|mar)[-_]?in/i.test(identifier)) return true;
  return false;
};

const matchesRequestedBase = (targetBase: string, lang?: string, identifier?: string) => {
  if (targetBase === 'mr') return isMarathiCode(lang, identifier);
  return baseOf(lang || '') === targetBase;
};

// ---------------------------------------------------------------------------
// STT model store
// ---------------------------------------------------------------------------

const states = new Map<string, VoicePackState>();
const listeners = new Set<() => void>();
const pollers = new Map<string, { timer: ReturnType<typeof setInterval>; startedAt: number }>();

const POLL_MS = 3000;
/** Give up watching an unfinished download after this long (state falls back to `missing`). */
const POLL_LIMIT_MS = 20 * 60 * 1000;

/**
 * Recognition services to ask for installed models. Devices differ: Pixels expose
 * "Android System Intelligence", many others only "Speech Services by Google".
 * `undefined` = the platform's default on-device recognizer.
 */
const SERVICE_CANDIDATES: (string | undefined)[] = [
  undefined,
  'com.google.android.as',
  'com.google.android.tts',
  'com.google.android.googlequicksearchbox',
];

const preferredServicePackages = new Map<string, string>(); // localeKey -> concrete pkg name

export function getPreferredServicePackage(locale: string): string | undefined {
  return preferredServicePackages.get(norm(locale));
}

function setState(key: string, next: VoicePackState) {
  if (states.get(key) === next) return;
  states.set(key, next);
  listeners.forEach((fn) => {
    try {
      fn();
    } catch { }
  });
}

/** Current state for a locale (synchronous; `checking` until first probed). */
export function getVoicePackState(locale: string): VoicePackState {
  return states.get(norm(locale)) ?? 'checking';
}

/** Re-render hook point: called whenever any locale's state changes. */
export function subscribeVoicePacks(fn: () => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

async function queryLocales(): Promise<{ installed: string[]; supported: string[] } | null> {
  const installedSet = new Set<string>();
  const supportedSet = new Set<string>();
  let anySucceeded = false;

  for (const pkg of SERVICE_CANDIDATES) {
    try {
      const res = await ExpoSpeechRecognitionModule.getSupportedLocales(
        pkg ? { androidRecognitionServicePackage: pkg } : {}
      );
      const installed = (res.installedLocales || []).map(norm);
      const supported = (res.locales || []).map(norm);
      if (installed.length > 0 || supported.length > 0) {
        anySucceeded = true;
      }
      for (const l of installed) {
        installedSet.add(l);
        if (pkg) {
          if (!preferredServicePackages.has(l)) preferredServicePackages.set(l, pkg);
          if (isMarathiCode(l) && !preferredServicePackages.has('mr-in')) {
            preferredServicePackages.set('mr-in', pkg);
          }
          if (baseOf(l) === 'en' && !preferredServicePackages.has('en-in')) {
            preferredServicePackages.set('en-in', pkg);
          }
        }
      }
      for (const l of supported) {
        supportedSet.add(l);
      }
    } catch {
      // package not on this phone / service error → try the next one
    }
  }

  if (!anySucceeded) return null;
  return {
    installed: Array.from(installedSet),
    supported: Array.from(supportedSet),
  };
}

const listHas = (list: string[], key: string) => {
  const b = baseOf(key);
  return list.some((item) => norm(item) === key || matchesRequestedBase(b, item));
};

async function probe(key: string): Promise<VoicePackState> {
  if (Platform.OS !== 'android') return 'unsupported';
  let onDevice = false;
  try {
    onDevice = ExpoSpeechRecognitionModule.supportsOnDeviceRecognition();
  } catch { }
  // Always query recognizer service packages (`com.google.android.tts`, `googlequicksearchbox`,
  // `com.google.android.as`, default) first so offline Marathi/English packs in Google Speech Services
  // are discovered even when Android's `supportsOnDeviceRecognition()` reports false (e.g. API < 33 or OEM).
  const locales = await queryLocales();
  if (locales && listHas(locales.installed, key)) return 'ready';
  if (typeof Platform.Version === 'number' && Platform.Version < 33) return 'unsupported';
  if (!onDevice || !locales) return 'unsupported';
  return 'missing';
}

function stopPoll(key: string) {
  const p = pollers.get(key);
  if (p) clearInterval(p.timer);
  pollers.delete(key);
}

/** While a download runs, re-check the installed list until the model shows up. */
function startPoll(key: string) {
  if (pollers.has(key)) return;
  const startedAt = Date.now();
  const timer = setInterval(async () => {
    const next = await probe(key).catch(() => 'missing' as VoicePackState);
    if (next === 'ready') {
      stopPoll(key);
      setState(key, 'ready');
      return;
    }
    if (Date.now() - startedAt > POLL_LIMIT_MS) {
      stopPoll(key);
      // Dialog dismissed / download never finished: let the worker try again.
      setState(key, 'missing');
    }
  }, POLL_MS);
  pollers.set(key, { timer, startedAt });
}

/** Probe the device and update the store. Never triggers a download. */
export async function refreshVoicePack(locale: string): Promise<VoicePackState> {
  const key = norm(locale);
  const before = states.get(key);
  const next = await probe(key).catch(() => 'unsupported' as VoicePackState);
  // A running download is only overridden by a confirmed install.
  if ((before === 'downloading' || before === 'scheduled') && next !== 'ready') return before;
  if (next === 'ready') stopPoll(key);
  setState(key, next);
  return next;
}

/**
 * Start downloading the STT model for one locale (call only after the worker agreed).
 * Resolves quickly with the new state; progress continues in the store.
 */
export async function downloadVoicePack(locale: string): Promise<VoicePackState> {
  const key = norm(locale);
  const now = await refreshVoicePack(key);
  if (now === 'ready' || now === 'unsupported' || now === 'downloading' || now === 'scheduled') return now;

  setState(key, 'downloading');
  startPoll(key);

  // Android 14+ resolves only when the download finishes; don't hold callers on it.
  ExpoSpeechRecognitionModule.androidTriggerOfflineModelDownload({ locale: key })
    .then((res) => {
      if (res.status === 'download_success') {
        stopPoll(key);
        setState(key, 'ready');
      } else if (res.status === 'download_canceled') {
        // Native maps Android's "onScheduled" to this: it will download later (e.g. on Wi-Fi).
        setState(key, 'scheduled');
      }
      // 'opened_dialog' (Android 13): the poll confirms when the model is installed.
    })
    .catch((e: any) => {
      const code = String(e?.code || e?.message || '');
      if (/download_in_progress/i.test(code)) return; // a download is already running; keep polling
      stopPoll(key);
      setState(key, /not_supported/i.test(code) ? 'unsupported' : 'failed');
    });

  return 'downloading';
}

// ---- legacy wrappers ------------------------------------------------------

/** Current STT model state for a locale, without triggering a download. */
export async function sttStatus(locale: string): Promise<PackStatus> {
  const s = await refreshVoicePack(locale);
  return s === 'ready' ? 'ready' : s === 'downloading' || s === 'scheduled' ? 'downloading' : s === 'missing' || s === 'failed' ? 'missing' : 'unknown';
}

/** Kept for compatibility: no longer downloads silently — use downloadVoicePack after asking. */
export async function ensureSttModel(locale: string): Promise<PackStatus> {
  return sttStatus(locale);
}

// ---------------------------------------------------------------------------
// TTS voices
// ---------------------------------------------------------------------------

const ttsVoice = new Map<string, string | null>(); // locale -> voice identifier
let ttsInstallPrompted = false;

const pickBestTtsVoice = (list: Speech.Voice[]): Speech.Voice | undefined =>
  list.find((v) => /local/i.test(v.identifier || '')) ||
  list.find((v) => !/network/i.test(v.identifier || '')) ||
  list[0];

/** Best installed TTS voice for the locale (exact `en-IN`/`mr-IN` + offline `-local` first), or null/undefined. */
export async function findTtsVoice(locale: string): Promise<string | null | undefined> {
  const key = norm(locale);
  const base = baseOf(key);
  if (base !== 'en' && base !== 'mr') return null;

  if (ttsVoice.has(key) && ttsVoice.get(key)) return ttsVoice.get(key);
  let voices: Speech.Voice[] = [];
  try {
    voices = await Speech.getAvailableVoicesAsync();
    if (!voices || voices.length === 0) {
      await new Promise((r) => setTimeout(r, 150));
      voices = await Speech.getAvailableVoicesAsync();
    }
    if (!voices || voices.length === 0) {
      await new Promise((r) => setTimeout(r, 250));
      voices = await Speech.getAvailableVoicesAsync();
    }
  } catch {
    return undefined;
  }
  if (!voices || voices.length === 0) return undefined;

  const exactMatches = voices.filter(
    (v) => v.language && (norm(v.language) === key || (base === 'mr' && norm(v.language) === 'mar-in'))
  );
  const baseMatches = voices.filter(
    (v) =>
      matchesRequestedBase(base, v.language, v.identifier) &&
      !exactMatches.includes(v)
  );
  const chosen = (pickBestTtsVoice(exactMatches) || pickBestTtsVoice(baseMatches))?.identifier ?? null;
  if (chosen) {
    ttsVoice.set(key, chosen);
  }
  return chosen;
}

/**
 * Makes sure a TTS voice for the locale is ready.
 * On Android, if the TTS engine has voices loaded and the device is online, Google TTS can also
 * synthesize `mr-IN` directly by locale even before an offline voice pack is downloaded.
 */
export async function ensureTtsVoice(locale: string): Promise<{ status: PackStatus; voice?: string }> {
  if (Platform.OS === 'web') return { status: 'unknown' };
  const voice = await findTtsVoice(locale);
  if (voice === undefined) return { status: 'unknown' };
  if (voice) return { status: 'ready', voice };

  if (Platform.OS === 'android') {
    let isOnline = false;
    try {
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const NetInfo = require('@react-native-community/netinfo').default;
      const net = await NetInfo.fetch().catch(() => null);
      isOnline = Boolean(net?.isConnected && net?.isInternetReachable !== false);
    } catch {
      isOnline = false;
    }
    if (isOnline) {
      return { status: 'ready' };
    }
    if (!ttsInstallPrompted) {
      ttsInstallPrompted = true;
      try {
        await Linking.sendIntent('android.speech.tts.engine.INSTALL_TTS_DATA');
      } catch {
        try {
          await Linking.sendIntent('com.android.settings.TTS_SETTINGS');
        } catch { }
      }
    }
  }
  return { status: 'missing' };
}

/** Clears cached TTS results (e.g. after the worker returns from the voice installer). */
export function refreshVoiceCache(): void {
  ttsVoice.clear();
}

// ---------------------------------------------------------------------------
// Startup helpers
// ---------------------------------------------------------------------------

/** Startup check for the worker's selected language only. */
export async function checkVoiceModelReadiness(locale: string = 'en-IN'): Promise<{
  needsDownload: boolean;
  state: VoicePackState;
}> {
  const state = await refreshVoicePack(locale);
  return { needsDownload: state === 'missing' || state === 'failed', state };
}

/** Download the selected language's STT model (after the worker agreed). */
  export async function downloadAllVoiceModels(locale: string = 'en-IN'): Promise<void> {
    if (Platform.OS !== 'android') return;
    await downloadVoicePack(locale).catch(() => { });
  }

  /** App start: probe supported languages (English, Marathi) so the UI knows their state. Never downloads. */
  export async function prefetchLanguagePacks(): Promise<void> {
      for (const l of ['en-IN', 'mr-IN']) {
        await refreshVoicePack(l).catch(() => 'unsupported');
        await findTtsVoice(l).catch(() => undefined);
      }
    }
