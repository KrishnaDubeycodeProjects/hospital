import { Platform } from 'react-native';
import * as Speech from 'expo-speech';
import { Dictation } from './dictation';
import { ensureTtsVoice, prefetchLanguagePacks, refreshVoiceCache } from './languagePack';
import { clearVoiceNotice, emitVoiceNotice, getTtsUnavailableMessage } from './voiceFeedback';

const normLocale = (l: string) => (l || '').replace('_', '-').toLowerCase();

/**
 * Selects the best matching Web SpeechSynthesisVoice for Hindi, Marathi, or English:
 *  1. Exact locale match (`hi-IN`, `mr-IN`, `en-IN`), preferring localService voices.
 *  2. Base-language match (`hi`, `mr`, `en`), preferring localService voices.
 */
export function selectWebVoice(
  voices: SpeechSynthesisVoice[],
  lang: string
): SpeechSynthesisVoice | null {
  const target = normLocale(lang);
  const baseLang = target.split('-')[0];
  if (baseLang !== 'en' && baseLang !== 'mr' && baseLang !== 'hi') return null;

  const exact = voices.filter((v) => v.lang && normLocale(v.lang) === target);
  if (exact.length > 0) {
    return exact.find((v) => v.localService) || exact[0];
  }

  const base = voices.filter((v) => v.lang && normLocale(v.lang).split('-')[0] === baseLang);
  if (base.length > 0) {
    return base.find((v) => v.localService) || base[0];
  }

  return null;
}

/** Loads Web SpeechSynthesis voices, waiting for asynchronous `voiceschanged` if initially empty. */
async function getWebVoicesAsync(timeoutMs = 800): Promise<SpeechSynthesisVoice[]> {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return [];
  const synth = window.speechSynthesis;
  const initial = synth.getVoices();
  if (initial && initial.length > 0) return initial;

  return new Promise<SpeechSynthesisVoice[]>((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        synth.removeEventListener?.('voiceschanged', onVoicesChanged);
      } catch { }
      resolve(synth.getVoices() || []);
    };
    const onVoicesChanged = () => {
      const list = synth.getVoices();
      if (list && list.length > 0) finish();
    };
    const timer = setTimeout(finish, timeoutMs);
    try {
      synth.addEventListener?.('voiceschanged', onVoicesChanged);
      if (!synth.addEventListener && 'onvoiceschanged' in synth) {
        const prev = synth.onvoiceschanged;
        synth.onvoiceschanged = (ev) => {
          if (typeof prev === 'function') prev.call(synth, ev);
          onVoicesChanged();
        };
      }
    } catch {
      finish();
    }
  });
}

// Zero-cost, 100% offline speech synthesis using Expo Speech (Native OS TTS) & Web Speech API
export class SpeechEngine {
  private static isSpeakingNow = false;
  private static currentUtterance: any = null;
  private static speakSeq = 0;

  /**
   * Silently probe offline language models (Hindi, Marathi, English) on startup.
   * Designed specifically for rural field workers so they never have to manually configure settings.
   */
  static async initializeOfflineSpeech(): Promise<void> {
    await prefetchLanguagePacks().catch(() => { });
  }

  static async speak(
    text: string,
    lang = 'hi-IN',
    rate = 0.9,
    onStart?: () => void,
    onEnd?: () => void
  ): Promise<void> {
    if (!text || text.trim().length === 0) return;
    const seq = ++this.speakSeq;
    const norm = normLocale(lang);
    const targetLang = norm.startsWith('mr') ? 'mr-IN' : norm.startsWith('en') ? 'en-IN' : 'hi-IN';
    clearVoiceNotice();

    if (Platform.OS === 'web') {
      if (
        typeof window !== 'undefined' &&
        'speechSynthesis' in window &&
        typeof (window as any).SpeechSynthesisUtterance !== 'undefined'
      ) {
        window.speechSynthesis.cancel();
        const voices = await getWebVoicesAsync();
        if (seq !== this.speakSeq) {
          onEnd?.();
          return;
        }

        const matchingVoice = selectWebVoice(voices, targetLang);
        if (!matchingVoice) {
          const reason = voices.length === 0 ? 'unknown' : 'missing';
          const notice = getTtsUnavailableMessage(targetLang, reason);
          emitVoiceNotice(notice.title, notice.message, 'amber', false);
          this.isSpeakingNow = false;
          this.currentUtterance = null;
          onEnd?.();
          return;
        }

        const utterance = new SpeechSynthesisUtterance(text);
        utterance.lang = matchingVoice.lang || targetLang;
        utterance.voice = matchingVoice;
        utterance.rate = rate;
        this.currentUtterance = utterance;
        this.isSpeakingNow = true;
        onStart?.();

        utterance.onstart = () => {
          if (seq !== this.speakSeq) return;
          this.isSpeakingNow = true;
          onStart?.();
        };

        utterance.onend = () => {
          if (seq === this.speakSeq) {
            this.isSpeakingNow = false;
            this.currentUtterance = null;
          }
          onEnd?.();
        };

        utterance.onerror = () => {
          if (seq === this.speakSeq) {
            this.isSpeakingNow = false;
            this.currentUtterance = null;
          }
          onEnd?.();
        };

        window.speechSynthesis.speak(utterance);
        return;
      }

      const notice = getTtsUnavailableMessage(targetLang, 'missing');
      emitVoiceNotice(notice.title, notice.message, 'amber', false);
      this.isSpeakingNow = false;
      onEnd?.();
      return;
    }

    // Native Android & iOS via expo-speech. Do not silently play an unrelated or unverified voice.
    try {
      const pack = await ensureTtsVoice(targetLang);
      if (seq !== this.speakSeq) {
        onEnd?.();
        return;
      }
      if (pack.status !== 'ready') {
        const reason = pack.status === 'unknown' ? 'unknown' : 'missing';
        const notice = getTtsUnavailableMessage(targetLang, reason);
        emitVoiceNotice(notice.title, notice.message, 'amber', true);
        refreshVoiceCache();
        this.isSpeakingNow = false;
        onEnd?.();
        return;
      }
      await Speech.stop();
      if (seq !== this.speakSeq) {
        onEnd?.();
        return;
      }
      this.isSpeakingNow = true;
      onStart?.();
      Speech.speak(text, {
        language: targetLang,
        ...(pack.voice ? { voice: pack.voice } : {}),
        pitch: 1.0,
        rate: rate,
        onStart: () => {
          if (seq !== this.speakSeq) return;
          this.isSpeakingNow = true;
          onStart?.();
        },
        onDone: () => {
          if (seq === this.speakSeq) this.isSpeakingNow = false;
          onEnd?.();
        },
        onStopped: () => {
          if (seq === this.speakSeq) this.isSpeakingNow = false;
          onEnd?.();
        },
        onError: () => {
          if (seq === this.speakSeq) this.isSpeakingNow = false;
          onEnd?.();
        },
      });
      return;
    } catch (err) {
      console.warn('Expo speech invocation note:', err);
      const notice = getTtsUnavailableMessage(targetLang, 'unknown');
      emitVoiceNotice(notice.title, notice.message, 'amber', true);
      this.isSpeakingNow = false;
      onEnd?.();
    }
  }

  static stop(): void {
    this.speakSeq++;
    this.isSpeakingNow = false;
    this.currentUtterance = null;

    if (Platform.OS === 'web') {
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
    } else {
      try {
        Speech.stop();
      } catch { }
    }
  }

  static isSpeaking(): boolean {
    return this.isSpeakingNow;
  }
}

/**
 * Speech-to-text for older call sites: starts listening immediately (no popup / phrase list).
 * Exactly one of onResult / onError is called per start. New fields should use <Field voice=…/>.
 */
export class VoiceRecognition {
  static start(lang = 'hi-IN', onResult: (text: string) => void, onError: (err: string) => void): void {
    let settled = false;
    Dictation.start(lang, {
      onFinal: (t) => {
        if (settled) return;
        settled = true;
        onResult(t);
      },
      onError: (code) => {
        if (settled) return;
        settled = true;
        onError(code);
      },
      onEnd: () => {
        if (settled) return;
        settled = true;
        onError('no-speech');
      },
    });
  }

  static stop(): void {
    Dictation.stop();
  }
}
