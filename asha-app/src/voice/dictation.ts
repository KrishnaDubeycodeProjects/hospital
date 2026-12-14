/**
 * Direct dictation: tap the mic → the device starts listening immediately (no popup, no phrase list).
 * One session at a time; starting a new field's mic ends the previous one.
 *
 * Native events arrive through <DictationEventBridge/> (mounted once in App.tsx) and are routed
 * to the active session only, so every mic button can share a single recognizer.
 */
import { Platform } from 'react-native';
import { ExpoSpeechRecognitionModule, useSpeechRecognitionEvent } from 'expo-speech-recognition';
import { getPreferredServicePackage, getVoicePackState, refreshVoicePack } from './languagePack';
import { promptVoicePack } from './voicePackPrompt';

const OFFLINE_SERVICE_FALLBACKS = [
  'com.google.android.tts',
  'com.google.android.googlequicksearchbox',
  'com.google.android.as',
] as const;

type AttemptConfig = {
  lang: string;
  onDevice: boolean;
  pkg?: string;
  preferOffline: boolean;
};

function attemptKey(a: AttemptConfig): string {
  return `${a.lang.toLowerCase()}|${a.onDevice ? 1 : 0}|${a.pkg || ''}|${a.preferOffline ? 1 : 0}`;
}

/**
 * Selects the initial speech recognizer attempt.
 * Note: ExpoSpeechService.kt ignores `androidRecognitionServicePackage` whenever
 * `requiresOnDeviceRecognition` is true, so Google TTS / Google App offline engines
 * MUST set `requiresOnDeviceRecognition: false` alongside `EXTRA_PREFER_OFFLINE: true`.
 */
export function selectInitialAttempt(
  lang: string,
  pack: string,
  offline: boolean,
  preferredPkg?: string
): AttemptConfig {
  const pkg = Platform.OS === 'android' ? preferredPkg : undefined;
  if (pack === 'ready') {
    if (pkg && pkg !== 'com.google.android.as') {
      return { lang, onDevice: false, pkg, preferOffline: true };
    }
    return { lang, onDevice: true, pkg, preferOffline: true };
  }
  if (offline) {
    const offlinePkg = Platform.OS === 'android' ? pkg || OFFLINE_SERVICE_FALLBACKS[0] : undefined;
    const onDevice = offlinePkg === 'com.google.android.as';
    return { lang, onDevice, pkg: offlinePkg, preferOffline: true };
  }
  return { lang, onDevice: false, pkg: undefined, preferOffline: false };
}

/**
 * Builds deduplicated fallback attempts when a speech engine errors offline or reports
 * `language-not-supported` (covering `mr-IN` -> Google TTS -> Google App -> System On-Device -> `mr`).
 */
export function buildFallbackQueue(
  lang: string,
  offline: boolean,
  initial: AttemptConfig
): AttemptConfig[] {
  const raw: AttemptConfig[] = [];
  const lower = lang.toLowerCase();
  const shortLang = lower.startsWith('mr') ? 'mr' : lower === 'en-in' ? 'en-US' : undefined;

  if (offline || initial.preferOffline || initial.onDevice) {
    raw.push(
      { lang, onDevice: false, pkg: 'com.google.android.tts', preferOffline: true },
      { lang, onDevice: false, pkg: 'com.google.android.googlequicksearchbox', preferOffline: true },
      { lang, onDevice: true, pkg: undefined, preferOffline: true }
    );
    if (shortLang && shortLang.toLowerCase() !== lower) {
      raw.push(
        { lang: shortLang, onDevice: false, pkg: 'com.google.android.tts', preferOffline: true },
        { lang: shortLang, onDevice: false, pkg: 'com.google.android.googlequicksearchbox', preferOffline: true },
        { lang: shortLang, onDevice: false, pkg: undefined, preferOffline: true }
      );
    }
    if (!offline) {
      raw.push({ lang, onDevice: false, pkg: undefined, preferOffline: false });
    }
  } else {
    raw.push({ lang, onDevice: false, pkg: 'com.google.android.tts', preferOffline: false });
    if (shortLang && shortLang.toLowerCase() !== lower) {
      raw.push(
        { lang: shortLang, onDevice: false, pkg: 'com.google.android.tts', preferOffline: false },
        { lang: shortLang, onDevice: false, pkg: undefined, preferOffline: false }
      );
    }
  }

  const seen = new Set<string>([attemptKey(initial)]);
  const queue: AttemptConfig[] = [];
  for (const item of raw) {
    if (Platform.OS !== 'android' && item.pkg) continue;
    const k = attemptKey(item);
    if (!seen.has(k)) {
      seen.add(k);
      queue.push(item);
    }
  }
  return queue;
}

function toStartOptions(a: AttemptConfig) {
  return {
    lang: a.lang,
    interimResults: true,
    maxAlternatives: 5,
    continuous: false,
    requiresOnDeviceRecognition: a.onDevice,
    ...(a.preferOffline || a.onDevice ? { androidIntentOptions: { EXTRA_PREFER_OFFLINE: true } } : {}),
    ...(Platform.OS === 'android' && a.pkg ? { androidRecognitionServicePackage: a.pkg } : {}),
  };
}

async function isDeviceOffline(): Promise<boolean> {
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const NetInfo = require('@react-native-community/netinfo').default;
    const net = await NetInfo.fetch();
    if (!net) return false;
    return net.isConnected === false || net.isInternetReachable === false;
  } catch {
    return false;
  }
}

export interface DictationHandlers {
  /** Live (interim) transcript while the worker is speaking. */
  onPartial?: (transcript: string) => void;
  /** Final transcript; called at most once per session. */
  onFinal: (transcript: string) => void;
  /** Session finished (after onFinal, after an error, or when nothing was heard). */
  onEnd?: (heardSomething: boolean) => void;
  onError?: (code: string) => void;
}

interface Session extends DictationHandlers {
  id: number;
  lang: string;
  latest: string;
  finalSent: boolean;
  ended: boolean;
  started: boolean;
  usedOnDevice: boolean;
  isOffline: boolean;
  servicePackage?: string;
  fallbackQueue: AttemptConfig[];
  retryingFallback: boolean;
  pendingFallbackAttempt?: AttemptConfig;
}

let current: Session | null = null;
let seq = 0;
/** Native 'end' events still owed by sessions we replaced; they must not end the new session. */
let staleEnds = 0;
const subscribers = new Set<(activeId: number | null) => void>();

const notify = () => subscribers.forEach((fn) => fn(current ? current.id : null));

function finish(session: Session) {
  if (session.ended) return;
  session.ended = true;
  if (!session.finalSent && session.latest.trim()) {
    session.finalSent = true;
    session.onFinal(session.latest.trim());
  }
  session.onEnd?.(session.finalSent);
  if (current === session) current = null;
  notify();
}

export const speechLocale = (language: string) =>
  language === 'mr' ? 'mr-IN' : 'en-IN';

export interface DeviceAsrInspection {
  locale: 'en-IN' | 'mr-IN';
  recognitionAvailable: boolean;
  onDeviceSupported: boolean;
  offlineLocaleInstalled: boolean;
  localeSupported: boolean;
  status: 'confirmed_offline' | 'requires_offline_pack' | 'online_only' | 'requires_device_verification' | 'unavailable';
}

/**
 * Inspects real device speech recognition capability via ExpoSpeechRecognitionModule
 * (distinct from the app's offline EN/MR phrase & pronunciation pack).
 */
export async function inspectDeviceAsrSupport(language: string): Promise<DeviceAsrInspection> {
  const locale = speechLocale(language) as 'en-IN' | 'mr-IN';
  const base = locale.split('-')[0];
  let recognitionAvailable = false;
  let onDeviceSupported = false;
  let offlineLocaleInstalled = false;
  let localeSupported = false;

  try {
    recognitionAvailable =
      typeof ExpoSpeechRecognitionModule.isRecognitionAvailable === 'function'
        ? Boolean(ExpoSpeechRecognitionModule.isRecognitionAvailable())
        : false;
  } catch {
    recognitionAvailable = false;
  }

  if (!recognitionAvailable) {
    return {
      locale,
      recognitionAvailable: false,
      onDeviceSupported: false,
      offlineLocaleInstalled: false,
      localeSupported: false,
      status: 'unavailable',
    };
  }

  try {
    onDeviceSupported =
      typeof ExpoSpeechRecognitionModule.supportsOnDeviceRecognition === 'function'
        ? Boolean(ExpoSpeechRecognitionModule.supportsOnDeviceRecognition())
        : false;
  } catch {
    onDeviceSupported = false;
  }

  const norm = (l: string) => String(l || '').replace('_', '-').toLowerCase();
  const matches = (list: string[] | undefined) =>
    (list || []).some((item) => {
      const n = norm(item);
      const itemBase = n.split('-')[0];
      if (base === 'mr') {
        return n === 'mr-in' || n === 'mar-in' || itemBase === 'mr' || itemBase === 'mar';
      }
      return n === norm(locale) || itemBase === base;
    });

  for (const pkg of [undefined, 'com.google.android.as', 'com.google.android.tts'] as (string | undefined)[]) {
    try {
      if (typeof ExpoSpeechRecognitionModule.getSupportedLocales === 'function') {
        const res = await ExpoSpeechRecognitionModule.getSupportedLocales(
          pkg ? { androidRecognitionServicePackage: pkg } : {}
        );
        if (matches(res?.installedLocales)) offlineLocaleInstalled = true;
        if (matches(res?.locales) || matches(res?.installedLocales)) localeSupported = true;
      }
    } catch {}
  }

  const status: DeviceAsrInspection['status'] =
    onDeviceSupported && offlineLocaleInstalled
      ? 'confirmed_offline'
      : onDeviceSupported
      ? 'requires_offline_pack'
      : localeSupported
      ? 'online_only'
      : 'requires_device_verification';

  return {
    locale,
    recognitionAvailable,
    onDeviceSupported,
    offlineLocaleInstalled,
    localeSupported,
    status,
  };
}

export const Dictation = {
  /** Start listening for a field. Returns the session id. */
  start(lang: string, handlers: DictationHandlers): number {
    if (current) {
      const prev = current;
      current = null;
      staleEnds++;
      try {
        ExpoSpeechRecognitionModule.abort();
      } catch {
        staleEnds = Math.max(0, staleEnds - 1);
      }
      finish(prev);
    }
    const session: Session = {
      ...handlers,
      id: ++seq,
      lang,
      latest: '',
      finalSent: false,
      ended: false,
      started: false,
      usedOnDevice: false,
      isOffline: false,
      fallbackQueue: [],
      retryingFallback: false,
    };
    current = session;
    notify();

    Promise.resolve()
      .then(async () => {
        if (current !== session) return;
        if (
          typeof ExpoSpeechRecognitionModule.isRecognitionAvailable === 'function' &&
          !ExpoSpeechRecognitionModule.isRecognitionAvailable()
        ) {
          session.onError?.('speech-unsupported');
          finish(session);
          return;
        }

        const perm = await ExpoSpeechRecognitionModule.requestPermissionsAsync();
        if (current !== session) return;
        if (!perm.granted) {
          session.onError?.('not-allowed');
          finish(session);
          return;
        }

        // Probe offline ASR pack status without blocking dictation when online/standard ASR works.
        let pack = getVoicePackState(lang);
        if (pack !== 'downloading' && pack !== 'scheduled' && pack !== 'ready') {
          try {
            pack = await refreshVoicePack(lang);
          } catch {
            pack = 'unsupported';
          }
        }
        if (current !== session) return;

        const offline = Platform.OS !== 'web' ? await isDeviceOffline() : false;
        if (current !== session) return;
        session.isOffline = offline;

        const preferredPkg = Platform.OS === 'android' ? getPreferredServicePackage(lang) : undefined;
        const initialAttempt = selectInitialAttempt(lang, pack, offline, preferredPkg);
        session.servicePackage = initialAttempt.pkg;
        session.fallbackQueue = buildFallbackQueue(lang, offline, initialAttempt);
        session.started = true;
        session.usedOnDevice = initialAttempt.onDevice;

        try {
          ExpoSpeechRecognitionModule.start(toStartOptions(initialAttempt));
        } catch {
          const next = session.fallbackQueue.shift() || {
            lang,
            onDevice: false,
            pkg: undefined,
            preferOffline: offline,
          };
          session.usedOnDevice = next.onDevice;
          session.servicePackage = next.pkg;
          ExpoSpeechRecognitionModule.start(toStartOptions(next));
        }
      })
      .catch((err) => {
        if (current !== session) return;
        session.started = false;
        session.onError?.(err?.message || 'start-failed');
        finish(session);
      });
    return session.id;
  },

  /** Stop listening; the final transcript (if any) is still delivered. */
  stop() {
    if (!current) return;
    if (!current.started) {
      finish(current);
      return;
    }
    try {
      ExpoSpeechRecognitionModule.stop();
    } catch {
      if (current) finish(current);
    }
  },

  /** Cancel without delivering a result (e.g. the field unmounted). */
  cancel(id?: number) {
    if (!current || (id !== undefined && current.id !== id)) return;
    const s = current;
    s.finalSent = true; // suppress delivery
    s.ended = true;
    current = null;
    staleEnds++;
    try {
      ExpoSpeechRecognitionModule.abort();
    } catch {
      staleEnds = Math.max(0, staleEnds - 1);
    }
    s.onEnd?.(false);
    notify();
  },

  activeId(): number | null {
    return current ? current.id : null;
  },

  subscribe(fn: (activeId: number | null) => void): () => void {
    subscribers.add(fn);
    return () => {
      subscribers.delete(fn);
    };
  },

  // ---- event routing (called by DictationEventBridge) ----
  _result(transcript: string, isFinal: boolean) {
    const s = current;
    if (!s || !transcript) return;
    s.latest = transcript;
    s.onPartial?.(transcript);
    if (isFinal && !s.finalSent) {
      s.finalSent = true;
      s.onFinal(transcript.trim());
    }
  },
  _end() {
    if (staleEnds > 0) {
      staleEnds--;
      return;
    }
    if (current && current.retryingFallback) {
      current.retryingFallback = false;
      const nextAttempt = current.pendingFallbackAttempt;
      current.pendingFallbackAttempt = undefined;
      if (nextAttempt) {
        current.usedOnDevice = nextAttempt.onDevice;
        current.servicePackage = nextAttempt.pkg;
        try {
          ExpoSpeechRecognitionModule.start(toStartOptions(nextAttempt));
          return;
        } catch {
          // Try next remaining offline fallback if this start threw synchronously.
          while (current.fallbackQueue.length > 0) {
            const alt = current.fallbackQueue.shift()!;
            try {
              current.usedOnDevice = alt.onDevice;
              current.servicePackage = alt.pkg;
              ExpoSpeechRecognitionModule.start(toStartOptions(alt));
              return;
            } catch {
              // continue cascading
            }
          }
          current.onError?.('language-not-supported');
        }
      }
    }
    if (current) finish(current);
  },
  _error(code: string) {
    const s = current;
    if (!s) return;
    if (code === 'aborted') return;
    if ((code === 'no-speech' || code === 'speech-timeout') && s.latest.trim()) return;
    const retriable =
      code === 'language-not-supported' ||
      code === 'network' ||
      code === 'service-not-allowed' ||
      code === 'service-unavailable' ||
      code === 'client' ||
      code === 'error';
    if (
      Platform.OS !== 'web' &&
      !s.latest.trim() &&
      retriable &&
      s.fallbackQueue.length > 0 &&
      (s.isOffline || s.usedOnDevice || code === 'language-not-supported')
    ) {
      const next = s.fallbackQueue.shift()!;
      s.pendingFallbackAttempt = next;
      s.retryingFallback = true;
      return;
    }
    s.onError?.(code);
    // The recognizer emits 'end' after 'error'; _end() closes the session.
  },
};

/** Mount once near the root: forwards native recognizer events to the active dictation session. */
export function DictationEventBridge(): null {
  useSpeechRecognitionEvent('result', (event) => {
    const primary = event.results?.[0]?.transcript;
    const alt = !primary && Array.isArray(event.results)
      ? event.results.map((r) => r?.transcript).find((t) => typeof t === 'string' && t.trim().length > 0)
      : undefined;
    Dictation._result(primary || alt || '', !!event.isFinal);
  });
  useSpeechRecognitionEvent('end', () => Dictation._end());
  useSpeechRecognitionEvent('error', (event) => Dictation._error(String(event.error || 'error')));
  return null;
}
