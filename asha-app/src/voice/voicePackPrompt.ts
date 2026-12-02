/**
 * Dialogs shown when the worker taps a mic but the speech model for her language
 * is not usable yet. Language is taken from the speech locale, so it matches the mic.
 */
import { Alert } from 'react-native';
import { downloadVoicePack, VoicePackState } from './languagePack';

const pickFor = (locale: string) => {
  const l = locale.toLowerCase();
  const lang = l.startsWith('mr') ? 'mr' : 'en';
  return (en: string, mr: string) => (lang === 'mr' ? mr : en);
};

/** Name of the language as the worker reads it in her own UI language. */
export const voiceLanguageName = (locale: string) => pickFor(locale)('English', 'मराठी');

export function promptVoicePack(locale: string, state: VoicePackState): void {
  const L = pickFor(locale);
  const name = voiceLanguageName(locale);

  if (state === 'downloading') {
    Alert.alert(
      L('Downloading', 'डाउनलोड सुरू आहे'),
      L(
          `The ${name} voice pack is downloading. A message will appear at the top when it is ready — then tap the mic.`,
        `${name} आवाज पॅक डाउनलोड होत आहे. पूर्ण झाल्यावर वर संदेश दिसेल, मग माइक दाबा.`
      ),
      [{ text: L('OK', 'ठीक आहे') }]
    );
    return;
  }

  if (state === 'scheduled') {
    Alert.alert(
      L('Waiting for Wi-Fi', 'Wi-Fi ची प्रतीक्षा आहे'),
      L(
        'The phone will download the voice pack when connected to Wi-Fi. Try again to start now.',
        'फोन Wi-Fi मिळाल्यावर आवाज पॅक डाउनलोड करेल. आत्ता सुरू करण्यासाठी पुन्हा प्रयत्न करा.'
      ),
      [
        { text: L('OK', 'ठीक आहे'), style: 'cancel' },
        { text: L('Try again', 'पुन्हा प्रयत्न करा'), onPress: () => void downloadVoicePack(locale) },
      ]
    );
    return;
  }

  // missing / failed
  Alert.alert(
    L('Download voice pack', 'आवाज पॅक डाउनलोड करा'),
    L(
        `To type by voice, download the ${name} voice pack once. Keep internet on.${state === 'failed' ? ' The previous download did not finish.' : ''}`,
      `बोलून लिहिण्यासाठी ${name} आवाज पॅक एकदाच डाउनलोड करा. इंटरनेट सुरू ठेवा.${state === 'failed' ? ' मागील डाउनलोड पूर्ण झाले नाही.' : ''}`
    ),
    [
      { text: L('Later', 'नंतर'), style: 'cancel' },
      { text: L('Download', 'डाउनलोड करा'), onPress: () => void downloadVoicePack(locale) },
    ]
  );
}
