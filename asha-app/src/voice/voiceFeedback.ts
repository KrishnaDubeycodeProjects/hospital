/**
 * Shared localized Hindi/Marathi/English messages and non-blocking notice store
 * for voice recognition (STT) and speech output (TTS) errors.
 */
import { Alert, Platform } from 'react-native';

export interface VoiceNotice {
  id: number;
  tone: 'amber' | 'red';
  title: string;
  message: string;
}

const langOf = (locale: string): 'hi' | 'mr' | 'en' => {
  const norm = (locale || '').replace('_', '-').toLowerCase();
  if (norm.startsWith('mr')) return 'mr';
  if (norm.startsWith('en')) return 'en';
  return 'hi';
};

export const isMarathiLocale = (locale: string): boolean => langOf(locale) === 'mr';
export const isEnglishLocale = (locale: string): boolean => langOf(locale) === 'en';

const pick = (locale: string, hi: string, mr: string, en: string): string => {
  const l = langOf(locale);
  return l === 'mr' ? mr : l === 'en' ? en : hi;
};

/** Maps STT/TTS error codes to clear, natural Hindi, Marathi, or English user messages. */
export function getVoiceErrorMessage(code: string, locale: string): string {
  const c = (code || '').toLowerCase().trim();
  switch (c) {
    case 'not-allowed':
      return pick(
        locale,
        'माइक्रोफोन की अनुमति नहीं है। कृपया सेटिंग्स में जाकर माइक की अनुमति दें और फिर कोशिश करें।',
        'मायक्रोफोन परवानगी नाकारली आहे. कृपया सेटिंग्जमध्ये मायक्रोफोनची परवानगी द्या आणि पुन्हा प्रयत्न करा.',
        'Microphone permission was denied. Please allow microphone access in settings and try again.'
      );
    case 'audio-capture':
      return pick(
        locale,
        'माइक्रोफोन शुरू नहीं हो सका। कृपया जांचें कि डिवाइस का माइक काम कर रहा है।',
        'मायक्रोफोन सुरू होऊ शकला नाही. कृपया डिव्हाइसचा माइक कार्यरत आहे का ते तपासा.',
        'Microphone could not be accessed. Please check that a working microphone is connected.'
      );
    case 'network':
      return pick(
        locale,
        'ऑफ़लाइन वॉइस पैक उपलब्ध न होने के कारण वॉइस इनपुट के लिए इंटरनेट ज़रूरी है।',
        'ऑफलाइन आवाज पॅक उपलब्ध नसल्याने व्हॉइस इनपुटसाठी इंटरनेट कनेक्शन आवश्यक आहे.',
        'Internet connection is needed for online voice input because the offline voice pack is unavailable.'
      );
    case 'service-not-allowed':
    case 'speech-unsupported':
    case 'unsupported':
      return pick(
        locale,
        'इस ब्राउज़र या डिवाइस पर वॉइस पहचान उपलब्ध नहीं है।',
        'या ब्राउझर किंवा डिव्हाइसवर व्हॉइस ओळख सुविधा उपलब्ध नाही.',
        'Voice recognition is not supported on this browser or device.'
      );
    case 'language-not-supported': {
      const langName = pick(locale, 'हिंदी', 'मराठी', 'English (India)');
      return pick(
        locale,
        `इस ब्राउज़र या डिवाइस पर ${langName} वॉइस पहचान उपलब्ध नहीं है।`,
        `या ब्राउझर किंवा डिव्हाइसवर ${langName} व्हॉइस ओळख उपलब्ध नाही.`,
        `${langName} voice recognition is not supported on this browser or device.`
      );
    }
    case 'language-pack-missing': {
      const langName = pick(locale, 'हिंदी', 'मराठी', 'English');
      return pick(
        locale,
        `${langName} वॉइस पैक फ़ोन में नहीं है। ऑफ़लाइन वॉइस इनपुट के लिए कृपया इसे डाउनलोड करें।`,
        `${langName} आवाज पॅक फोनमध्ये नाही. ऑफलाइन व्हॉइस इनपुटसाठी कृपया तो डाउनलोड करा.`,
        `The ${langName} voice pack is missing. Please download it for offline voice input.`
      );
    }
    case 'language-pack-downloading':
      return pick(
        locale,
        'वॉइस पैक अभी डाउनलोड हो रहा है। पूरा होने के बाद कृपया फिर कोशिश करें।',
        'आवाज पॅक डाउनलोड होत आहे. कृपया पूर्ण झाल्यावर पुन्हा प्रयत्न करा.',
        'The voice pack is still downloading. Please try again once it completes.'
      );
    case 'busy':
      return pick(
        locale,
        'माइक्रोफोन अभी व्यस्त है। कृपया एक पल रुककर फिर कोशिश करें।',
        'मायक्रोफोन सध्या व्यस्त आहे. कृपया क्षणभर थांबून पुन्हा प्रयत्न करा.',
        'The microphone is busy right now. Please wait a moment and try again.'
      );
    case 'no-speech':
    case 'speech-timeout':
      return pick(
        locale,
        'कोई आवाज़ सुनाई नहीं दी। कृपया माइक दबाकर साफ़ बोलें।',
        'आवाज ऐकू आला नाही. कृपया माइक दाबून स्पष्ट बोला.',
        'No speech was heard. Please tap the mic and speak clearly.'
      );
    case 'tts-unavailable':
      return getTtsUnavailableMessage(locale, 'missing').message;
    default:
      return pick(
        locale,
        'वॉइस पहचान शुरू नहीं हो सकी। कृपया फिर कोशिश करें।',
        'व्हॉइस ओळख सुरू होऊ शकली नाही. कृपया पुन्हा प्रयत्न करा.',
        'Voice recognition failed to start. Please try again.'
      );
  }
}

export function getTtsUnavailableMessage(
  locale: string,
  reason: 'missing' | 'unknown' = 'missing'
): { title: string; message: string } {
  const l = langOf(locale);
  if (l === 'mr') {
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

  if (l === 'en') {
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

  return reason === 'unknown'
    ? {
        title: 'हिंदी आवाज़ उपलब्ध नहीं है',
        message:
          'हिंदी आवाज़ इंजन की पुष्टि नहीं हो सकी। कृपया फ़ोन सेटिंग्स में हिंदी आवाज़ जाँचें।',
      }
    : {
        title: 'आवाज़ डाउनलोड करें',
        message:
          'हिंदी आवाज़ फ़ोन में नहीं है। सेटिंग्स से "हिंदी" आवाज़ इंस्टॉल करें और फिर से सुनें।',
      };
}

export function getTtsDisabledMessage(locale: string): { title: string; message: string } {
  const l = langOf(locale);
  if (l === 'mr') {
    return {
      title: 'आवाज मार्गदर्शन बंद आहे',
      message: 'प्रोफाइल सेटिंग्जमध्ये "आवाज मार्गदर्शन" बंद केले आहे. ऐकण्यासाठी ते सुरू करा.',
    };
  }
  if (l === 'en') {
    return {
      title: 'Voice Audio is off',
      message: 'Voice Audio is turned off in Profile settings. Enable it there to hear audio.',
    };
  }
  return {
    title: 'आवाज़ मार्गदर्शन बंद है',
    message: 'प्रोफ़ाइल सेटिंग्स में "आवाज़ मार्गदर्शन" बंद है। सुनने के लिए इसे चालू करें।',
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
