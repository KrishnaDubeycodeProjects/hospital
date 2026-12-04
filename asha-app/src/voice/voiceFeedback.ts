/**
 * Shared localized English/Marathi messages and non-blocking notice store
 * for voice recognition (STT) and speech output (TTS) errors.
 */
import { Alert, Platform } from 'react-native';

export interface VoiceNotice {
  id: number;
  tone: 'amber' | 'red';
  title: string;
  message: string;
}

export const isMarathiLocale = (locale: string): boolean =>
  (locale || '').replace('_', '-').toLowerCase().startsWith('mr');

const pick = (locale: string, en: string, mr: string): string =>
  isMarathiLocale(locale) ? mr : en;

/** Maps STT/TTS error codes to clear, natural English or Marathi user messages. */
export function getVoiceErrorMessage(code: string, locale: string): string {
  const c = (code || '').toLowerCase().trim();
  switch (c) {
    case 'not-allowed':
      return pick(
        locale,
        'Microphone permission was denied. Please allow microphone access in settings and try again.',
        'मायक्रोफोन परवानगी नाकारली आहे. कृपया सेटिंग्जमध्ये मायक्रोफोनची परवानगी द्या आणि पुन्हा प्रयत्न करा.'
      );
    case 'audio-capture':
      return pick(
        locale,
        'Microphone could not be accessed. Please check that a working microphone is connected.',
        'मायक्रोफोन सुरू होऊ शकला नाही. कृपया डिव्हाइसचा माइक कार्यरत आहे का ते तपासा.'
      );
    case 'network':
      return pick(
        locale,
        'Internet connection is needed for online voice input because the offline voice pack is unavailable.',
        'ऑफलाइन आवाज पॅक उपलब्ध नसल्याने व्हॉइस इनपुटसाठी इंटरनेट कनेक्शन आवश्यक आहे.'
      );
    case 'service-not-allowed':
    case 'speech-unsupported':
    case 'unsupported':
      return pick(
        locale,
        'Voice recognition is not supported on this browser or device.',
        'या ब्राउझर किंवा डिव्हाइसवर व्हॉइस ओळख सुविधा उपलब्ध नाही.'
      );
    case 'language-not-supported': {
      const langName = pick(locale, 'English (India)', 'मराठी');
      return pick(
        locale,
        `${langName} voice recognition is not supported on this browser or device.`,
        `या ब्राउझर किंवा डिव्हाइसवर ${langName} व्हॉइस ओळख उपलब्ध नाही.`
      );
    }
    case 'language-pack-missing': {
      const langName = pick(locale, 'English', 'मराठी');
      return pick(
        locale,
        `The ${langName} voice pack is missing. Please download it for offline voice input.`,
        `${langName} आवाज पॅक फोनमध्ये नाही. ऑफलाइन व्हॉइस इनपुटसाठी कृपया तो डाउनलोड करा.`
      );
    }
    case 'language-pack-downloading':
      return pick(
        locale,
        'The voice pack is still downloading. Please try again once it completes.',
        'आवाज पॅक डाउनलोड होत आहे. कृपया पूर्ण झाल्यावर पुन्हा प्रयत्न करा.'
      );
    case 'busy':
      return pick(
        locale,
        'The microphone is busy right now. Please wait a moment and try again.',
        'मायक्रोफोन सध्या व्यस्त आहे. कृपया क्षणभर थांबून पुन्हा प्रयत्न करा.'
      );
    case 'no-speech':
    case 'speech-timeout':
      return pick(
        locale,
        'No speech was heard. Please tap the mic and speak clearly.',
        'आवाज ऐकू आला नाही. कृपया माइक दाबून स्पष्ट बोला.'
      );
    case 'tts-unavailable':
      return getTtsUnavailableMessage(locale, 'missing').message;
    default:
      return pick(
        locale,
        'Voice recognition failed to start. Please try again.',
        'व्हॉइस ओळख सुरू होऊ शकली नाही. कृपया पुन्हा प्रयत्न करा.'
      );
  }
}

export function getTtsUnavailableMessage(
  locale: string,
  reason: 'missing' | 'unknown' = 'missing'
): { title: string; message: string } {
  if (isMarathiLocale(locale)) {
    return reason === 'unknown'
      ? {
          title: 'मराठी आवाज उपलब्ध नाही',
          message:
            'मराठी आवाज इंजिनची पडताळणी होऊ शकली नाही. कृपया फोन सेटिंग्जमध्ये मराठी आवाज तपासा.',
        }
      : {
          title: 'आवाज डाउनलोड करा',
          message:
            'मराठी आवाज उपलब्ध नाही. सेटिंग्जमधून "मराठी" आवाज स्थापित करा आणि पुन्हा ऐका.',
        };
  }

  return reason === 'unknown'
    ? {
        title: 'English voice unavailable',
        message:
          'English voice output could not be verified on this device or browser. Please check your voice settings.',
      }
    : {
        title: 'Download voice',
        message:
          'English (India) voice is unavailable. Please install an English voice in your device or browser settings and listen again.',
      };
}

export function getTtsDisabledMessage(locale: string): { title: string; message: string } {
  return isMarathiLocale(locale)
    ? {
        title: 'आवाज मार्गदर्शन बंद आहे',
        message: 'प्रोफाइल सेटिंग्जमध्ये "आवाज मार्गदर्शन" बंद केले आहे. ऐकण्यासाठी ते सुरू करा.',
      }
    : {
        title: 'Voice Audio is off',
        message: 'Voice Audio is turned off in Profile settings. Enable it there to hear audio.',
      };
}

let noticeSeq = 0;
let activeNotice: VoiceNotice | null = null;
const noticeListeners = new Set<(n: VoiceNotice | null) => void>();

export function getActiveVoiceNotice(): VoiceNotice | null {
  return activeNotice;
}

export function clearVoiceNotice(): void {
  if (!activeNotice) return;
  activeNotice = null;
  noticeListeners.forEach((fn) => {
    try {
      fn(null);
    } catch { }
  });
}

export function subscribeVoiceNotice(fn: (n: VoiceNotice | null) => void): () => void {
  noticeListeners.add(fn);
  return () => {
    noticeListeners.delete(fn);
  };
}

export function emitVoiceNotice(
  title: string,
  message: string,
  tone: 'amber' | 'red' = 'amber',
  showNativeAlert = true
): void {
  activeNotice = { id: ++noticeSeq, tone, title, message };
  noticeListeners.forEach((fn) => {
    try {
      fn(activeNotice);
    } catch { }
  });
  if (Platform.OS !== 'web' && showNativeAlert) {
    Alert.alert(title, message);
  }
}

