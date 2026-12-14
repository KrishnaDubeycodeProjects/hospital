/**
 * Independent English (`en`) and Marathi (`mr`) offline phrase & pronunciation lexicon
 * pack downloader, verifier, and device speech-settings store.
 *
 * Truthful capability model:
 *  - The downloadable bundle is an **offline phrase & pronunciation lexicon + verification pack**
 *    (JSON lexicon, clinical abbreviation expansions, sample phrase, and offline corpus).
 *  - Actual speech output (TTS) and voice typing (STT) run on the **device OS speech engine**
 *    and installed device TTS/STT voices (`expo-speech` / `expo-speech-recognition`).
 *  - Real byte-level progress (`bytesDownloaded / totalBytes`) throttled cleanly
 *  - Temporary `.part` file + file check (`Checking downloaded language files`) + atomic move
 *  - Resumable downloads (pause/resume/retry without re-downloading completed packs)
 *  - Free storage, connectivity, HTTP status, and permission diagnostics
 *  - Usable device TTS voice discovery (EN/MR only — never Hindi, never hard-codes unavailable voices)
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import NetInfo from '@react-native-community/netinfo';
import * as Speech from 'expo-speech';
import { AppState, Linking, Platform } from 'react-native';
import { BACKEND_BASE_URL } from '../api/syncApi';
import { downloadVoicePack, refreshVoiceCache } from './languagePack';

export type VoiceModelLang = 'en' | 'mr';

export type VoiceModelStatus =
  | 'not_downloaded'
  | 'pending'
  | 'downloading'
  | 'paused'
  | 'failed'
  | 'downloaded'
  | 'installing'
  | 'ready'
  | 'unavailable';

export type VoiceModelErrorCode =
  | 'insufficient_storage'
  | 'no_internet'
  | 'interrupted'
  | 'permission_denied'
  | 'corrupted'
  | 'unsupported'
  | 'server_unavailable';

export type VoiceErrorAction = 'retry' | 'open_settings' | 'check_storage' | 'cancel';

export interface VoiceModelState {
  lang: VoiceModelLang;
  locale: 'en-IN' | 'mr-IN';
  status: VoiceModelStatus;
  bytesDownloaded: number;
  totalBytes: number;
  percent: number;
  version: string;
  /** Truthful capability descriptor: downloadable pack is a phrase & pronunciation lexicon, not an acoustic ASR model. */
  packKind: 'offline_phrase_lexicon';
  packSummaryEn: string;
  packSummaryMr: string;
  speechEngineNoteEn: string;
  speechEngineNoteMr: string;
  statusDetailEn: string;
  statusDetailMr: string;
  installedPath?: string;
  installedAt?: string;
  sha256?: string;
  errorCode?: VoiceModelErrorCode;
  errorAction?: VoiceErrorAction;
  errorMessage?: string;
  osTtsVoices: Speech.Voice[];
  selectedVoiceId: string | null;
  sampleSentence?: string;
  lexicon?: Record<string, string>;
}

export type DeviceAsrAvailability =
  | 'confirmed_offline'
  | 'requires_offline_pack'
  | 'online_only'
  | 'requires_device_verification'
  | 'unavailable';

export interface DeviceSpeechRecognitionState {
  lang: VoiceModelLang;
  locale: 'en-IN' | 'mr-IN';
  recognitionAvailable: boolean;
  onDeviceSupported: boolean;
  offlineLocaleInstalled: boolean;
  localeSupported: boolean;
  availability: DeviceAsrAvailability;
  servicePackages: string[];
  statusLabelEn: string;
  statusLabelMr: string;
  detailEn: string;
  detailMr: string;
  checkedAt?: string;
}

const META_KEY = (lang: VoiceModelLang) => `@asha_voice_model_meta_v2_${lang}`;
const RESUME_KEY = (lang: VoiceModelLang) => `@asha_voice_model_resume_v2_${lang}`;
const VOICE_PREF_KEY = (lang: VoiceModelLang) => `@asha_voice_selected_id_v2_${lang}`;
const SPEECH_RATE_KEY = '@asha_voice_speech_rate_v2';

const DEFAULT_MODEL_BYTES = 270_000;
const PROGRESS_THROTTLE_MS = 140;

function getFileSystem(): typeof import('expo-file-system') | null {
  if (Platform.OS === 'web') return null;
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    return require('expo-file-system');
  } catch {
    return null;
  }
}

const norm = (l: string) => (l || '').replace('_', '-').toLowerCase();
const baseOf = (l: string) => norm(l).split('-')[0];
const isMarathiTag = (l?: string, id?: string) => {
  const n = norm(l || '');
  const b = baseOf(l || '');
  if (b === 'mr' || b === 'mar' || n.startsWith('mr-') || n.startsWith('mar-')) return true;
  if (id && /(^|[-_])(mr|mar)[-_]?in/i.test(id)) return true;
  return false;
};
const isVoiceForLang = (lang: VoiceModelLang, vLang?: string, vId?: string) =>
  lang === 'mr' ? isMarathiTag(vLang, vId) : baseOf(vLang || '') === lang;

export function getVoicePackStatusLabel(status: VoiceModelStatus, uiLang: VoiceModelLang): string {
  const mr = uiLang === 'mr';
  switch (status) {
    case 'ready':
      return mr
        ? 'शब्दसंग्रह पॅक तयार (फोनचे आवाज इंजिन वापरते)'
        : 'Phrase pack ready (uses device speech engine)';
    case 'installing':
    case 'downloaded':
      return mr ? 'डाउनलोड केलेल्या भाषा फाइल्स तपासत आहे' : 'Checking downloaded language files';
    case 'downloading':
      return mr ? 'भाषा फाइल्स डाउनलोड होत आहेत' : 'Downloading language files';
    case 'pending':
      return mr ? 'डाउनलोड सुरू होत आहे…' : 'Preparing download…';
    case 'paused':
      return mr ? 'डाउनलोड थांबवले' : 'Download paused';
    case 'failed':
      return mr ? 'डाउनलोड पूर्ण झाले नाही' : 'Download did not finish';
    case 'unavailable':
      return mr ? 'या फोनवर समर्थित नाही' : 'Not supported on this device';
    case 'not_downloaded':
    default:
      return mr ? 'डाउनलोड केलेले नाही' : 'Not downloaded';
  }
}

function initialModelState(lang: VoiceModelLang): VoiceModelState {
  return {
    lang,
    locale: lang === 'mr' ? 'mr-IN' : 'en-IN',
    status: 'not_downloaded',
    bytesDownloaded: 0,
    totalBytes: DEFAULT_MODEL_BYTES,
    percent: 0,
    version: '2.0.0',
    packKind: 'offline_phrase_lexicon',
    packSummaryEn: 'Offline phrase & pronunciation lexicon + verification pack',
    packSummaryMr: 'ऑफलाइन शब्दसंग्रह व उच्चार पॅक (तपासणीसह)',
    speechEngineNoteEn: 'Speech output and voice typing use the device OS speech engine and installed system voices.',
    speechEngineNoteMr: 'आवाज वाचन आणि बोलून लिहिणे तुमच्या फोनच्या सिस्टीम स्पीच इंजिनद्वारे चालते.',
    statusDetailEn: getVoicePackStatusLabel('not_downloaded', 'en'),
    statusDetailMr: getVoicePackStatusLabel('not_downloaded', 'mr'),
    osTtsVoices: [],
    selectedVoiceId: null,
  };
}

const store: Record<VoiceModelLang, VoiceModelState> = {
  en: initialModelState('en'),
  mr: initialModelState('mr'),
};

function initialAsrState(lang: VoiceModelLang): DeviceSpeechRecognitionState {
  const locale = lang === 'mr' ? 'mr-IN' : 'en-IN';
  const langLabelEn = lang === 'mr' ? 'Marathi' : 'English';
  const langLabelMr = lang === 'mr' ? 'मराठी' : 'इंग्रजी';
  return {
    lang,
    locale,
    recognitionAvailable: false,
    onDeviceSupported: false,
    offlineLocaleInstalled: false,
    localeSupported: false,
    availability: 'requires_device_verification',
    servicePackages: [],
    statusLabelEn: 'Requires Device Verification',
    statusLabelMr: 'डिव्हाइस तपासणी आवश्यक',
    detailEn: `On-device offline ${langLabelEn} (${locale}) ASR is not yet verified on this device. Requires Android offline speech pack and physical device verification.`,
    detailMr: `या फोनवर ऑफलाइन ${langLabelMr} (${locale}) बोलून लिहिण्याची सुविधा अद्याप तपासलेली नाही. Android ऑफलाइन स्पीच पॅक व प्रत्यक्ष फोनवर तपासणी आवश्यक आहे.`,
  };
}

const asrStore: Record<VoiceModelLang, DeviceSpeechRecognitionState> = {
  en: initialAsrState('en'),
  mr: initialAsrState('mr'),
};

let speechRate = 0.9;
const listeners = new Set<() => void>();
const activeResumables = new Map<VoiceModelLang, any>();
const activeWebControllers = new Map<VoiceModelLang, AbortController>();
let lastProgressEmit: Record<VoiceModelLang, number> = { en: 0, mr: 0 };

function emit(force = true, lang?: VoiceModelLang) {
  if (!force && lang) {
    const now = Date.now();
    if (now - lastProgressEmit[lang] < PROGRESS_THROTTLE_MS) return;
    lastProgressEmit[lang] = now;
  }
  listeners.forEach((fn) => {
    try {
      fn();
    } catch {}
  });
}

function setModelState(lang: VoiceModelLang, patch: Partial<VoiceModelState>, forceEmit = true) {
  const nextStatus = patch.status ?? store[lang].status;
  store[lang] = {
    ...store[lang],
    ...patch,
    statusDetailEn: patch.statusDetailEn ?? getVoicePackStatusLabel(nextStatus, 'en'),
    statusDetailMr: patch.statusDetailMr ?? getVoicePackStatusLabel(nextStatus, 'mr'),
  };
  emit(forceEmit, lang);
}

export function getVoiceModelState(lang: VoiceModelLang): VoiceModelState {
  return store[lang];
}

export function getDeviceSpeechRecognitionState(lang: VoiceModelLang): DeviceSpeechRecognitionState {
  return asrStore[lang];
}

export function lookupVoicePackPhrase(lang: VoiceModelLang, term: string): string | null {
  const lexicon = store[lang]?.lexicon;
  if (!lexicon || !term) return null;
  if (Object.prototype.hasOwnProperty.call(lexicon, term)) return lexicon[term];
  const lower = term.trim().toLowerCase();
  for (const [k, v] of Object.entries(lexicon)) {
    if (k.toLowerCase() === lower) return v;
  }
  return null;
}

function getSpeechRecognitionModule(): typeof import('expo-speech-recognition').ExpoSpeechRecognitionModule | null {
  if (Platform.OS === 'web') return null;
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    return require('expo-speech-recognition')?.ExpoSpeechRecognitionModule || null;
  } catch {
    return null;
  }
}

export async function refreshDeviceSpeechRecognition(
  targetLang?: VoiceModelLang
): Promise<DeviceSpeechRecognitionState> {
  const langs: VoiceModelLang[] = targetLang ? [targetLang] : ['mr', 'en'];
  const checkedAt = new Date().toISOString();

  if (Platform.OS === 'web') {
    const webRec =
      typeof window !== 'undefined' &&
      ('SpeechRecognition' in window || 'webkitSpeechRecognition' in window);
    for (const lang of langs) {
      const locale = lang === 'mr' ? 'mr-IN' : 'en-IN';
      const langLabelEn = lang === 'mr' ? 'Marathi' : 'English';
      const langLabelMr = lang === 'mr' ? 'मराठी' : 'इंग्रजी';
      asrStore[lang] = {
        lang,
        locale,
        recognitionAvailable: webRec,
        onDeviceSupported: false,
        offlineLocaleInstalled: false,
        localeSupported: webRec,
        availability: webRec ? 'requires_device_verification' : 'unavailable',
        servicePackages: [],
        statusLabelEn: webRec ? 'Web Speech Only (Offline Unverified)' : 'Unavailable in Browser',
        statusLabelMr: webRec ? 'फक्त वेब स्पीच (ऑफलाइन तपासणी नाही)' : 'ब्राउझरमध्ये उपलब्ध नाही',
        detailEn: webRec
          ? `Browser dictation uses web speech services, not Android offline ASR. Offline ${langLabelEn} (${locale}) ASR requires Android offline speech pack + physical device verification.`
          : `Speech recognition is unavailable in this browser. Offline ${langLabelEn} (${locale}) ASR requires Android offline speech pack + physical device verification.`,
        detailMr: webRec
          ? `ब्राउझरमधील बोलून लिहिणे वेब सेवेवर चालते. ऑफलाइन ${langLabelMr} (${locale}) ASR साठी Android ऑफलाइन स्पीच पॅक व प्रत्यक्ष फोनवर तपासणी आवश्यक आहे.`
          : `या ब्राउझरमध्ये बोलून लिहिण्याची सेवा उपलब्ध नाही. ऑफलाइन ${langLabelMr} (${locale}) ASR साठी Android ऑफलाइन स्पीच पॅक आवश्यक आहे.`,
        checkedAt,
      };
    }
    emit(true);
    return asrStore[langs[0]];
  }

  const mod = getSpeechRecognitionModule();
  let recognitionAvailable = false;
  let onDeviceSupported = false;
  let servicePackages: string[] = [];
  const installedSet = new Set<string>();
  const supportedSet = new Set<string>();

  if (mod) {
    try {
      recognitionAvailable =
        typeof mod.isRecognitionAvailable === 'function' ? Boolean(mod.isRecognitionAvailable()) : false;
    } catch {
      recognitionAvailable = false;
    }
    try {
      onDeviceSupported =
        typeof mod.supportsOnDeviceRecognition === 'function'
          ? Boolean(mod.supportsOnDeviceRecognition())
          : false;
    } catch {
      onDeviceSupported = false;
    }
    try {
      if (typeof mod.getSpeechRecognitionServices === 'function') {
        servicePackages = (mod.getSpeechRecognitionServices() || []).map((s: string) => String(s));
      }
    } catch {}
    const candidates: (string | undefined)[] = [
      undefined,
      'com.google.android.as',
      'com.google.android.tts',
      'com.google.android.googlequicksearchbox',
    ];
    for (const pkg of candidates) {
      try {
        if (typeof mod.getSupportedLocales === 'function') {
          const res = await mod.getSupportedLocales(pkg ? { androidRecognitionServicePackage: pkg } : {});
          for (const l of res?.installedLocales || []) installedSet.add(norm(l));
          for (const l of res?.locales || []) supportedSet.add(norm(l));
        }
      } catch {}
    }
  }

  const hasLocale = (set: Set<string>, lang: VoiceModelLang) =>
    lang === 'mr'
      ? set.has('mr-in') || set.has('mar-in') || Array.from(set).some((item) => isMarathiTag(item))
      : set.has(`${lang}-in`) || Array.from(set).some((item) => baseOf(item) === lang);

  for (const lang of langs) {
    const locale = lang === 'mr' ? 'mr-IN' : 'en-IN';
    const langLabelEn = lang === 'mr' ? 'Marathi' : 'English';
    const langLabelMr = lang === 'mr' ? 'मराठी' : 'इंग्रजी';
    const offlineLocaleInstalled = hasLocale(installedSet, lang);
    const localeSupported = offlineLocaleInstalled || hasLocale(supportedSet, lang);

    let availability: DeviceAsrAvailability;
    let statusLabelEn: string;
    let statusLabelMr: string;
    let detailEn: string;
    let detailMr: string;

    if (!mod || !recognitionAvailable) {
      availability = 'unavailable';
      statusLabelEn = 'Unavailable';
      statusLabelMr = 'उपलब्ध नाही';
      detailEn = `Device speech recognition service is unavailable on this device for ${langLabelEn} (${locale}).`;
      detailMr = `या फोनवर ${langLabelMr} (${locale}) साठी बोलून लिहिण्याची सेवा उपलब्ध नाही.`;
    } else if (offlineLocaleInstalled) {
      availability = 'confirmed_offline';
      statusLabelEn = 'Confirmed Available (Offline)';
      statusLabelMr = 'ऑफलाइन उपलब्ध (पडताळलेले)';
      detailEn = `Offline ${langLabelEn} (${locale}) speech recognition is confirmed installed and ready on this device.`;
      detailMr = `या फोनवर ऑफलाइन ${langLabelMr} (${locale}) बोलून लिहिणे उपलब्ध व स्थापित असल्याचे निश्चित झाले आहे.`;
    } else if (onDeviceSupported && !offlineLocaleInstalled) {
      availability = 'requires_offline_pack';
      statusLabelEn = 'Android Offline Pack Required';
      statusLabelMr = 'Android ऑफलाइन पॅक आवश्यक';
      detailEn = `On-device offline ${langLabelEn} (${locale}) ASR is not installed yet. Requires Android offline speech pack download + physical device verification.`;
      detailMr = `ऑफलाइन ${langLabelMr} (${locale}) स्पीच पॅक अद्याप स्थापित नाही. Android ऑफलाइन स्पीच पॅक डाउनलोड करून प्रत्यक्ष फोनवर तपासणे आवश्यक आहे.`;
    } else if (localeSupported) {
      availability = 'online_only';
      statusLabelEn = 'Ready (Online Speech)';
      statusLabelMr = 'तयार (ऑनलाइन स्पीच)';
      detailEn = `${langLabelEn} (${locale}) voice typing works now. Offline speech pack is optional via Android Voice Settings.`;
      detailMr = `${langLabelMr} (${locale}) बोलून लिहिणे आत्ता सुरू आहे. ऑफलाइन स्पीच पॅक सेटिंग्जमधून डाउनलोड करू शकता.`;
    } else {
      availability = 'requires_device_verification';
      statusLabelEn = 'Unavailable / Needs Device Verification';
      statusLabelMr = 'उपलब्ध नाही / डिव्हाइस तपासणी आवश्यक';
      detailEn = `On-device offline ${langLabelEn} (${locale}) ASR could not be confirmed; requires Android offline speech pack + physical device verification.`;
      detailMr = `ऑफलाइन ${langLabelMr} (${locale}) ASR निश्चित होऊ शकले नाही; Android ऑफलाइन स्पीच पॅक व प्रत्यक्ष डिव्हाइस तपासणी आवश्यक आहे.`;
    }

    asrStore[lang] = {
      lang,
      locale,
      recognitionAvailable,
      onDeviceSupported,
      offlineLocaleInstalled,
      localeSupported,
      availability,
      servicePackages,
      statusLabelEn,
      statusLabelMr,
      detailEn,
      detailMr,
      checkedAt,
    };
  }

  emit(true);
  return asrStore[langs[0]];
}

export function getSpeechRate(): number {
  return speechRate;
}

export async function setSpeechRate(nextRate: number): Promise<void> {
  const clamped = Math.max(0.65, Math.min(1.35, Number(nextRate) || 0.9));
  speechRate = Number(clamped.toFixed(2));
  await AsyncStorage.setItem(SPEECH_RATE_KEY, String(speechRate)).catch(() => {});
  emit(true);
}

export function subscribeVoiceModels(fn: () => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

export function formatBytesCompact(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 MB';
  const mb = bytes / (1024 * 1024);
  if (mb >= 0.1) return `${mb.toFixed(mb >= 10 ? 0 : 1)} MB`;
  const kb = Math.max(1, Math.round(bytes / 1024));
  return `${kb} KB`;
}

export function getVoiceModelErrorDetails(
  code: VoiceModelErrorCode,
  uiLang: VoiceModelLang
): { message: string; action: VoiceErrorAction } {
  const mr = uiLang === 'mr';
  switch (code) {
    case 'insufficient_storage':
      return {
        action: 'check_storage',
        message: mr
          ? 'पुरेशी स्टोरेज जागा उपलब्ध नाही. थोडी जागा मोकळी करून पुन्हा प्रयत्न करा.'
          : 'Not enough storage available. Free up space and try again.',
      };
    case 'no_internet':
      return {
        action: 'retry',
        message: mr
          ? 'इंटरनेट कनेक्शन उपलब्ध नाही. कनेक्ट करून पुन्हा प्रयत्न करा.'
          : 'Internet connection unavailable. Connect and retry.',
      };
    case 'permission_denied':
      return {
        action: 'open_settings',
        message: mr
          ? 'आवश्यक स्टोरेज परवानगी उपलब्ध नाही. परवानगी देण्यासाठी सेटिंग्ज उघडा.'
          : 'Required storage access is unavailable. Open settings to grant permission.',
      };
    case 'corrupted':
      return {
        action: 'retry',
        message: mr
          ? 'डाउनलोड केलेल्या भाषा फाइल्स तपासता आल्या नाहीत. कृपया पुन्हा डाउनलोड करा.'
          : 'The downloaded language files could not be verified. Please download them again.',
      };
    case 'unsupported':
      return {
        action: 'open_settings',
        message: mr
          ? 'हा भाषा पॅक या डिव्हाइसवर समर्थित नाही.'
          : 'This language pack is not supported on this device.',
      };
    case 'server_unavailable':
      return {
        action: 'retry',
        message: mr
          ? 'भाषा पॅक डाउनलोड सेवा सध्या उपलब्ध नाही. कृपया थोड्या वेळाने प्रयत्न करा.'
          : 'Language pack download is temporarily unavailable. Try again later.',
      };
    case 'interrupted':
    default:
      return {
        action: 'retry',
        message: mr
          ? 'डाउनलोड मध्येच थांबले. कृपया पुन्हा प्रयत्न करा.'
          : 'Download interrupted. Please retry.',
      };
  }
}

export async function refreshUsableOsVoices(lang: VoiceModelLang): Promise<Speech.Voice[]> {
  if (Platform.OS === 'web') {
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      const all = window.speechSynthesis.getVoices() || [];
      const matching = all
        .filter((v) => v.lang && baseOf(v.lang) === lang)
        .map((v) => ({
          identifier: v.name,
          name: v.name,
          language: v.lang,
          quality: v.localService ? Speech.VoiceQuality.Enhanced : Speech.VoiceQuality.Default,
        }));
      const savedId = await AsyncStorage.getItem(VOICE_PREF_KEY(lang)).catch(() => null);
      const validSaved = savedId && matching.some((v) => v.identifier === savedId) ? savedId : matching[0]?.identifier ?? null;
      setModelState(lang, { osTtsVoices: matching, selectedVoiceId: validSaved }, true);
      return matching;
    }
    return [];
  }

  try {
    let voices = await Speech.getAvailableVoicesAsync();
    if (!voices || voices.length === 0) {
      await new Promise((r) => setTimeout(r, 150));
      voices = await Speech.getAvailableVoicesAsync();
    }
    if (!voices || voices.length === 0) {
      await new Promise((r) => setTimeout(r, 250));
      voices = await Speech.getAvailableVoicesAsync();
    }
    const matching = (voices || []).filter((v) => isVoiceForLang(lang, v.language, v.identifier));
    // Prefer local offline voices first, exact locale before generic
    matching.sort((a, b) => {
      const aExact = norm(a.language) === `${lang}-in` || (lang === 'mr' && norm(a.language) === 'mar-in') ? 0 : 1;
      const bExact = norm(b.language) === `${lang}-in` || (lang === 'mr' && norm(b.language) === 'mar-in') ? 0 : 1;
      if (aExact !== bExact) return aExact - bExact;
      const aLocal = /local/i.test(a.identifier || '') ? 0 : 1;
      const bLocal = /local/i.test(b.identifier || '') ? 0 : 1;
      return aLocal - bLocal;
    });

    const savedId = await AsyncStorage.getItem(VOICE_PREF_KEY(lang)).catch(() => null);
    const validSaved = savedId && matching.some((v) => v.identifier === savedId) ? savedId : matching[0]?.identifier ?? null;
    setModelState(lang, { osTtsVoices: matching, selectedVoiceId: validSaved }, true);
    return matching;
  } catch {
    return [];
  }
}

export async function selectPreferredVoice(lang: VoiceModelLang, voiceId: string): Promise<void> {
  const usable = store[lang].osTtsVoices;
  if (!usable.some((v) => v.identifier === voiceId)) return;
  await AsyncStorage.setItem(VOICE_PREF_KEY(lang), voiceId).catch(() => {});
  setModelState(lang, { selectedVoiceId: voiceId }, true);
}

let appStateHooked = false;

export async function initializeVoiceModels(): Promise<void> {
  if (!appStateHooked && Platform.OS !== 'web' && typeof AppState?.addEventListener === 'function') {
    appStateHooked = true;
    AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active') {
        refreshVoiceCache();
        refreshUsableOsVoices('mr').catch(() => {});
        refreshUsableOsVoices('en').catch(() => {});
        refreshDeviceSpeechRecognition().catch(() => {});
      }
    });
  }
  try {
    const rateStr = await AsyncStorage.getItem(SPEECH_RATE_KEY).catch(() => null);
    if (rateStr) {
      const parsed = Number(rateStr);
      if (Number.isFinite(parsed) && parsed >= 0.65 && parsed <= 1.35) {
        speechRate = parsed;
      }
    }
  } catch {}

  const fs = getFileSystem();
  for (const lang of ['en', 'mr'] as const) {
    try {
      const metaRaw = await AsyncStorage.getItem(META_KEY(lang));
      if (metaRaw) {
        const meta = JSON.parse(metaRaw);
        if (fs && meta?.installedPath) {
          const info = await fs.getInfoAsync(meta.installedPath);
          if (info.exists && (info.size || 0) > 100) {
            setModelState(lang, {
              status: 'ready',
              bytesDownloaded: info.size || meta.totalBytes || DEFAULT_MODEL_BYTES,
              totalBytes: meta.totalBytes || info.size || DEFAULT_MODEL_BYTES,
              percent: 100,
              version: meta.version || '2.0.0',
              installedPath: meta.installedPath,
              installedAt: meta.installedAt,
              sha256: meta.sha256,
              sampleSentence: meta.sampleSentence,
              lexicon: meta.lexicon,
              errorCode: undefined,
              errorMessage: undefined,
              errorAction: undefined,
            });
          } else {
            await AsyncStorage.removeItem(META_KEY(lang));
          }
        } else if (Platform.OS === 'web' && meta?.status === 'ready') {
          setModelState(lang, {
            status: 'ready',
            bytesDownloaded: meta.totalBytes || DEFAULT_MODEL_BYTES,
            totalBytes: meta.totalBytes || DEFAULT_MODEL_BYTES,
            percent: 100,
            version: meta.version || '2.0.0',
            installedAt: meta.installedAt,
            sha256: meta.sha256,
            sampleSentence: meta.sampleSentence,
            lexicon: meta.lexicon,
          });
        }
      } else {
        const resumeRaw = await AsyncStorage.getItem(RESUME_KEY(lang));
        if (resumeRaw) {
          const r = JSON.parse(resumeRaw);
          if (r?.totalBytes > 0 && r?.bytesDownloaded > 0) {
            setModelState(lang, {
              status: 'paused',
              bytesDownloaded: r.bytesDownloaded,
              totalBytes: r.totalBytes,
              percent: Math.min(99, Math.round((r.bytesDownloaded / r.totalBytes) * 1000) / 10),
            });
          }
        }
      }
    } catch {}
    await refreshUsableOsVoices(lang);
  }
  await refreshDeviceSpeechRecognition().catch(() => {});
}

async function fetchManifestModel(lang: VoiceModelLang): Promise<{
  downloadUrl: string;
  sizeBytes: number;
  sha256?: string;
  version: string;
  minAndroidApi?: number;
}> {
  const manifestRes = await fetch(`${BACKEND_BASE_URL}/api/asha/voice-models/manifest`, {
    headers: { 'ngrok-skip-browser-warning': '1' },
  });
  if (!manifestRes.ok) {
    throw { code: 'server_unavailable' as VoiceModelErrorCode };
  }
  const manifest = await manifestRes.json();
  const entry = manifest?.models?.[lang];
  if (!entry || !entry.downloadPath) {
    throw { code: 'server_unavailable' as VoiceModelErrorCode };
  }
  if (
    Platform.OS === 'android' &&
    typeof Platform.Version === 'number' &&
    entry.minAndroidApi &&
    Platform.Version < Number(entry.minAndroidApi)
  ) {
    throw { code: 'unsupported' as VoiceModelErrorCode };
  }
  const path = String(entry.downloadPath);
  const downloadUrl = path.startsWith('http') ? path : `${BACKEND_BASE_URL}${path}`;
  return {
    downloadUrl,
    sizeBytes: Number(entry.sizeBytes) || DEFAULT_MODEL_BYTES,
    sha256: entry.sha256 ? String(entry.sha256) : undefined,
    version: String(entry.version || '2.0.0'),
    minAndroidApi: entry.minAndroidApi ? Number(entry.minAndroidApi) : undefined,
  };
}

function validateBundleJson(raw: string, expectedLang: VoiceModelLang): any {
  const parsed = JSON.parse(raw);
  if (
    !parsed ||
    parsed.schema !== 'aarogyaflow-voice-pack-v2' ||
    parsed.language !== expectedLang ||
    !parsed.lexicon
  ) {
    throw { code: 'corrupted' as VoiceModelErrorCode };
  }
  return parsed;
}

export async function downloadVoiceModel(lang: VoiceModelLang, uiLang: VoiceModelLang = lang): Promise<void> {
  if (lang !== 'en' && lang !== 'mr') {
    return;
  }
  const cur = store[lang];
  if (cur.status === 'downloading' || cur.status === 'installing' || cur.status === 'pending') return;
  if (cur.status === 'ready') return;

  const net = await NetInfo.fetch().catch(() => null);
  if (net && net.isConnected === false) {
    const err = getVoiceModelErrorDetails('no_internet', uiLang);
    setModelState(lang, {
      status: 'failed',
      errorCode: 'no_internet',
      errorAction: err.action,
      errorMessage: err.message,
    });
    return;
  }

  setModelState(lang, {
    status: 'pending',
    errorCode: undefined,
    errorAction: undefined,
    errorMessage: undefined,
  });

  if (Platform.OS === 'android') {
    downloadVoicePack(lang === 'mr' ? 'mr-IN' : 'en-IN').catch(() => {});
  }

  try {
    const meta = await fetchManifestModel(lang);
    const fs = getFileSystem();

    if (!fs) {
      // Web / non-native streaming byte progress + integrity check
      const controller = new AbortController();
      activeWebControllers.set(lang, controller);
      setModelState(lang, {
        status: 'downloading',
        bytesDownloaded: 0,
        totalBytes: meta.sizeBytes,
        percent: 0,
        version: meta.version,
        sha256: meta.sha256,
      });

      const res = await fetch(meta.downloadUrl, {
        headers: { 'ngrok-skip-browser-warning': '1' },
        signal: controller.signal,
      });
      if (!res.ok) throw { code: 'server_unavailable' as VoiceModelErrorCode };

      const contentLen = Number(res.headers.get('content-length')) || meta.sizeBytes;
      let received = 0;
      let textContent = '';

      if (res.body && typeof res.body.getReader === 'function') {
        const reader = res.body.getReader();
        const chunks: Uint8Array[] = [];
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (value) {
            chunks.push(value);
            received += value.byteLength;
            const pct = contentLen > 0 ? Math.min(100, Math.round((received / contentLen) * 1000) / 10) : 0;
            setModelState(
              lang,
              { status: 'downloading', bytesDownloaded: received, totalBytes: contentLen, percent: pct },
              false
            );
          }
        }
        const merged = new Uint8Array(received);
        let offset = 0;
        for (const c of chunks) {
          merged.set(c, offset);
          offset += c.byteLength;
        }
        textContent = new TextDecoder().decode(merged);
      } else {
        textContent = await res.text();
        received = textContent.length;
      }

      activeWebControllers.delete(lang);
      setModelState(lang, {
        status: 'downloaded',
        bytesDownloaded: received,
        totalBytes: contentLen,
        percent: 100,
      });

      setModelState(lang, { status: 'installing' });
      const bundle = validateBundleJson(textContent, lang);
      const installedAt = new Date().toISOString();
      await AsyncStorage.setItem(
        META_KEY(lang),
        JSON.stringify({
          status: 'ready',
          totalBytes: received,
          version: meta.version,
          sha256: meta.sha256,
          installedAt,
          sampleSentence: bundle.sampleSentence,
          lexicon: bundle.lexicon,
        })
      );
      setModelState(lang, {
        status: 'ready',
        bytesDownloaded: received,
        totalBytes: received,
        percent: 100,
        installedAt,
        sampleSentence: bundle.sampleSentence,
        lexicon: bundle.lexicon,
      });
      refreshVoiceCache();
      await refreshUsableOsVoices(lang);
      await refreshDeviceSpeechRecognition(lang).catch(() => {});
      return;
    }

    // Native Android/iOS: storage check -> temp .part file -> resumable download -> verify -> atomic move
    const baseDir = fs.documentDirectory;
    if (!baseDir) throw { code: 'permission_denied' as VoiceModelErrorCode };

    try {
      const freeBytes = await fs.getFreeDiskStorageAsync();
      if (freeBytes < meta.sizeBytes * 2 + 5 * 1024 * 1024) {
        throw { code: 'insufficient_storage' as VoiceModelErrorCode };
      }
    } catch (storageErr: any) {
      if (storageErr?.code === 'insufficient_storage') throw storageErr;
    }

    const tmpDir = `${baseDir}voice_models/tmp/`;
    const finalDir = `${baseDir}voice_models/${lang}/`;
    const tmpFile = `${tmpDir}${lang}.pack.part`;
    const finalFile = `${finalDir}model.pack`;

    await fs.makeDirectoryAsync(tmpDir, { intermediates: true });
    await fs.makeDirectoryAsync(finalDir, { intermediates: true });

    let resumeData: string | undefined;
    try {
      const savedResume = await AsyncStorage.getItem(RESUME_KEY(lang));
      if (savedResume) {
        const parsedResume = JSON.parse(savedResume);
        if (parsedResume?.saveState) resumeData = parsedResume.saveState;
      }
    } catch {}

    setModelState(lang, {
      status: 'downloading',
      totalBytes: meta.sizeBytes,
      version: meta.version,
      sha256: meta.sha256,
    });

    const downloadResumable = fs.createDownloadResumable(
      meta.downloadUrl,
      tmpFile,
      { headers: { 'ngrok-skip-browser-warning': '1' } },
      (prog) => {
        const written = prog.totalBytesWritten || 0;
        const expected = prog.totalBytesExpectedToWrite > 0 ? prog.totalBytesExpectedToWrite : meta.sizeBytes;
        const pct = expected > 0 ? Math.min(99.9, Math.round((written / expected) * 1000) / 10) : 0;
        setModelState(
          lang,
          {
            status: 'downloading',
            bytesDownloaded: written,
            totalBytes: expected,
            percent: pct,
          },
          false
        );
      },
      resumeData
    );

    activeResumables.set(lang, downloadResumable);
    const dlResult = await downloadResumable.downloadAsync();
    activeResumables.delete(lang);

    // If paused explicitly while downloading, stop here cleanly
    if (store[lang].status === 'paused') return;

    if (!dlResult || (dlResult.status && dlResult.status >= 400)) {
      throw { code: dlResult?.status && dlResult.status >= 500 ? 'server_unavailable' : 'interrupted' };
    }

    const tmpInfo = await fs.getInfoAsync(tmpFile);
    const actualSize = tmpInfo.exists ? tmpInfo.size || 0 : 0;
    setModelState(lang, {
      status: 'downloaded',
      bytesDownloaded: actualSize,
      totalBytes: meta.sizeBytes,
      percent: 100,
    });

    // Verify integrity before atomic install
    setModelState(lang, { status: 'installing' });
    if (!tmpInfo.exists || actualSize < Math.max(100, meta.sizeBytes * 0.9)) {
      await fs.deleteAsync(tmpFile, { idempotent: true }).catch(() => {});
      throw { code: 'corrupted' as VoiceModelErrorCode };
    }

    const rawText = await fs.readAsStringAsync(tmpFile);
    const bundle = validateBundleJson(rawText, lang);

    // Atomic install: remove any stale target, move verified temp file into place
    await fs.deleteAsync(finalFile, { idempotent: true }).catch(() => {});
    await fs.moveAsync({ from: tmpFile, to: finalFile });
    await AsyncStorage.removeItem(RESUME_KEY(lang)).catch(() => {});

    const installedAt = new Date().toISOString();
    await AsyncStorage.setItem(
      META_KEY(lang),
      JSON.stringify({
        status: 'ready',
        installedPath: finalFile,
        totalBytes: actualSize,
        version: meta.version,
        sha256: meta.sha256,
        installedAt,
        sampleSentence: bundle.sampleSentence,
        lexicon: bundle.lexicon,
      })
    );

    setModelState(lang, {
      status: 'ready',
      bytesDownloaded: actualSize,
      totalBytes: actualSize,
      percent: 100,
      installedPath: finalFile,
      installedAt,
      sampleSentence: bundle.sampleSentence,
      lexicon: bundle.lexicon,
      errorCode: undefined,
      errorAction: undefined,
      errorMessage: undefined,
    });
    refreshVoiceCache();
    await refreshUsableOsVoices(lang);
    await refreshDeviceSpeechRecognition(lang).catch(() => {});
  } catch (e: any) {
    activeResumables.delete(lang);
    activeWebControllers.delete(lang);
    if (store[lang].status === 'paused' || store[lang].status === 'not_downloaded') {
      return;
    }
    const rawMsg = String(e?.message || '');
    const code: VoiceModelErrorCode =
      e?.code ||
      (/EACCES|permission/i.test(rawMsg)
        ? 'permission_denied'
        : /ENOSPC|space|disk/i.test(rawMsg)
        ? 'insufficient_storage'
        : /network|abort|timeout/i.test(rawMsg)
        ? 'interrupted'
        : 'server_unavailable');
    const err = getVoiceModelErrorDetails(code, uiLang);
    console.warn(`Voice model download diagnostic [${lang}]:`, code, rawMsg);
    setModelState(lang, {
      status: code === 'unsupported' ? 'unavailable' : 'failed',
      errorCode: code,
      errorAction: err.action,
      errorMessage: err.message,
    });
  }
}

export async function pauseVoiceModelDownload(lang: VoiceModelLang): Promise<void> {
  const resumable = activeResumables.get(lang);
  if (resumable && typeof resumable.pauseAsync === 'function') {
    setModelState(lang, { status: 'paused' });
    try {
      const snap = await resumable.pauseAsync();
      await AsyncStorage.setItem(
        RESUME_KEY(lang),
        JSON.stringify({
          saveState: snap,
          bytesDownloaded: store[lang].bytesDownloaded,
          totalBytes: store[lang].totalBytes,
        })
      );
    } catch {}
    return;
  }
  const webCtrl = activeWebControllers.get(lang);
  if (webCtrl) {
    setModelState(lang, { status: 'paused' });
    webCtrl.abort();
    activeWebControllers.delete(lang);
  }
}

export async function cancelVoiceModelDownload(lang: VoiceModelLang): Promise<void> {
  setModelState(lang, { status: 'not_downloaded', bytesDownloaded: 0, percent: 0, errorCode: undefined, errorMessage: undefined });
  const resumable = activeResumables.get(lang);
  if (resumable && typeof resumable.pauseAsync === 'function') {
    await resumable.pauseAsync().catch(() => {});
    activeResumables.delete(lang);
  }
  const webCtrl = activeWebControllers.get(lang);
  if (webCtrl) {
    webCtrl.abort();
    activeWebControllers.delete(lang);
  }
  const fs = getFileSystem();
  if (fs?.documentDirectory) {
    await fs.deleteAsync(`${fs.documentDirectory}voice_models/tmp/${lang}.pack.part`, { idempotent: true }).catch(() => {});
  }
  await AsyncStorage.removeItem(RESUME_KEY(lang)).catch(() => {});
}

/** Deletes ONLY the downloaded voice model files/metadata; never touches user or patient data. */
export async function deleteVoiceModel(lang: VoiceModelLang): Promise<void> {
  await cancelVoiceModelDownload(lang);
  const fs = getFileSystem();
  if (fs?.documentDirectory) {
    await fs.deleteAsync(`${fs.documentDirectory}voice_models/${lang}/`, { idempotent: true }).catch(() => {});
  }
  await AsyncStorage.removeItem(META_KEY(lang)).catch(() => {});
  setModelState(lang, {
    status: 'not_downloaded',
    bytesDownloaded: 0,
    percent: 0,
    installedPath: undefined,
    installedAt: undefined,
    lexicon: undefined,
    errorCode: undefined,
    errorAction: undefined,
    errorMessage: undefined,
  });
}

export async function openSystemVoiceSettings(): Promise<void> {
  if (Platform.OS !== 'android') {
    await Linking.openSettings().catch(() => {});
    return;
  }
  try {
    await Linking.sendIntent('android.speech.tts.engine.INSTALL_TTS_DATA');
  } catch {
    try {
      await Linking.sendIntent('com.android.settings.TTS_SETTINGS');
    } catch {
      await Linking.openSettings().catch(() => {});
    }
  }
}

export async function openOfflineSpeechSettings(): Promise<void> {
  if (Platform.OS !== 'android') {
    await Linking.openSettings().catch(() => {});
    return;
  }
  for (const intent of [
    'android.settings.VOICE_INPUT_SETTINGS',
    'android.speech.tts.engine.INSTALL_TTS_DATA',
    'com.android.settings.TTS_SETTINGS',
  ]) {
    try {
      await Linking.sendIntent(intent);
      return;
    } catch {
      // try next Android settings intent
    }
  }
  await Linking.openSettings().catch(() => {});
}
