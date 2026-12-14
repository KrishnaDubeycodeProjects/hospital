import { Platform } from 'react-native';
import * as Speech from 'expo-speech';
import { Dictation } from './dictation';
import { ensureTtsVoice, prefetchLanguagePacks, refreshVoiceCache } from './languagePack';
import { clearVoiceNotice, emitVoiceNotice, getTtsUnavailableMessage } from './voiceFeedback';
import { getSpeechRate, getVoiceModelState, initializeVoiceModels } from './voiceModelManager';

const normLocale = (l: string) => (l || '').replace('_', '-').toLowerCase();

/**
 * Selects the best matching Web SpeechSynthesisVoice:
 *  1. Exact locale match (`en-IN`, `mr-IN`), preferring localService voices.
 *  2. Base-language match (`en`, `mr` only — never `hi`), preferring localService voices.
 */
export function selectWebVoice(
  voices: SpeechSynthesisVoice[],
  lang: string
): SpeechSynthesisVoice | null {
  const target = normLocale(lang);
  const baseLang = target.split('-')[0];
  if (baseLang !== 'en' && baseLang !== 'mr') return null;

  const exact = voices.filter(
    (v) =>
      v.lang &&
      (normLocale(v.lang) === target || (baseLang === 'mr' && normLocale(v.lang) === 'mar-in'))
  );
  if (exact.length > 0) {
    return exact.find((v) => v.localService) || exact[0];
  }

  const base = voices.filter((v) => {
    if (!v.lang) return false;
    const b = normLocale(v.lang).split('-')[0];
    if (baseLang === 'mr') return b === 'mr' || b === 'mar';
    return b === baseLang;
  });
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
      } catch {}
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

function expandClinicalTerms(input: string, langKey: 'en' | 'mr'): string {
  const model = getVoiceModelState(langKey);
  if (!model.lexicon) return input;
  let out = input;
  for (const [abbr, spoken] of Object.entries(model.lexicon)) {
    const re = new RegExp(`\\b${abbr.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'g');
    out = out.replace(re, spoken);
  }
  return out;
}

export class SpeechEngine {
  private static isSpeakingNow = false;
  private static activeUtteranceId: string | null = null;
  private static currentUtterance: any = null;
  private static speakSeq = 0;
  private static listeners = new Set<(activeId: string | null) => void>();

  private static notifyActive() {
    const id = this.isSpeakingNow ? this.activeUtteranceId : null;
    this.listeners.forEach((fn) => {
      try {
        fn(id);
      } catch {}
    });
  }

  static subscribe(fn: (activeId: string | null) => void): () => void {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  }

  static currentSpeakingId(): string | null {
    return this.isSpeakingNow ? this.activeUtteranceId : null;
  }

  static async initializeOfflineSpeech(): Promise<void> {
    refreshVoiceCache();
    await initializeVoiceModels().catch(() => {});
    await prefetchLanguagePacks().catch(() => {});
  }

  static async speak(
    text: string,
    lang = 'en-IN',
    rate?: number,
    onStart?: () => void,
    onEnd?: () => void,
    utteranceId?: string
  ): Promise<void> {
    if (!text || text.trim().length === 0) return;
    const seq = ++this.speakSeq;
    const langKey: 'en' | 'mr' = normLocale(lang).startsWith('mr') ? 'mr' : 'en';
    const targetLang = langKey === 'mr' ? 'mr-IN' : 'en-IN';
    const effectiveRate = rate ?? getSpeechRate();
    const spokenText = expandClinicalTerms(text, langKey);
    const id = utteranceId || `utt-${seq}`;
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

        const preferredId = getVoiceModelState(langKey).selectedVoiceId;
        const preferredWebVoice = preferredId
          ? voices.find((v) => v.name === preferredId && v.lang && normLocale(v.lang).startsWith(langKey))
          : null;
        const matchingVoice = preferredWebVoice || selectWebVoice(voices, targetLang);
        if (!matchingVoice) {
          const reason = voices.length === 0 ? 'unknown' : 'missing';
          const notice = getTtsUnavailableMessage(targetLang, reason);
          emitVoiceNotice(notice.title, notice.message, 'amber', false);
          this.isSpeakingNow = false;
          this.activeUtteranceId = null;
          this.currentUtterance = null;
          this.notifyActive();
          onEnd?.();
          return;
        }

        const utterance = new SpeechSynthesisUtterance(spokenText);
        utterance.lang = matchingVoice.lang || targetLang;
        utterance.voice = matchingVoice;
        utterance.rate = effectiveRate;
        this.currentUtterance = utterance;
        this.activeUtteranceId = id;
        this.isSpeakingNow = true;
        this.notifyActive();
        onStart?.();

        utterance.onstart = () => {
          if (seq !== this.speakSeq) return;
          this.isSpeakingNow = true;
          this.activeUtteranceId = id;
          this.notifyActive();
          onStart?.();
        };

        utterance.onend = () => {
          if (seq === this.speakSeq) {
            this.isSpeakingNow = false;
            this.activeUtteranceId = null;
            this.currentUtterance = null;
            this.notifyActive();
          }
          onEnd?.();
        };

        utterance.onerror = () => {
          if (seq === this.speakSeq) {
            this.isSpeakingNow = false;
            this.activeUtteranceId = null;
            this.currentUtterance = null;
            this.notifyActive();
          }
          onEnd?.();
        };

        window.speechSynthesis.speak(utterance);
        return;
      }

      const notice = getTtsUnavailableMessage(targetLang, 'missing');
      emitVoiceNotice(notice.title, notice.message, 'amber', false);
      this.isSpeakingNow = false;
      this.activeUtteranceId = null;
      this.notifyActive();
      onEnd?.();
      return;
    }

    // Native Android & iOS via expo-speech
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
        this.activeUtteranceId = null;
        this.notifyActive();
        onEnd?.();
        return;
      }

      const preferredNativeVoice = getVoiceModelState(langKey).selectedVoiceId;
      const usableList = getVoiceModelState(langKey).osTtsVoices;
      const chosenVoice =
        preferredNativeVoice && usableList.some((v) => v.identifier === preferredNativeVoice)
          ? preferredNativeVoice
          : pack.voice;

      await Speech.stop();
      if (seq !== this.speakSeq) {
        onEnd?.();
        return;
      }
      this.isSpeakingNow = true;
      this.activeUtteranceId = id;
      this.notifyActive();
      onStart?.();
      Speech.speak(spokenText, {
        language: targetLang,
        ...(chosenVoice ? { voice: chosenVoice } : {}),
        pitch: 1.0,
        rate: effectiveRate,
        onStart: () => {
          if (seq !== this.speakSeq) return;
          this.isSpeakingNow = true;
          this.activeUtteranceId = id;
          this.notifyActive();
          onStart?.();
        },
        onDone: () => {
          if (seq === this.speakSeq) {
            this.isSpeakingNow = false;
            this.activeUtteranceId = null;
            this.notifyActive();
          }
          onEnd?.();
        },
        onStopped: () => {
          if (seq === this.speakSeq) {
            this.isSpeakingNow = false;
            this.activeUtteranceId = null;
            this.notifyActive();
          }
          onEnd?.();
        },
        onError: () => {
          if (seq === this.speakSeq) {
            this.isSpeakingNow = false;
            this.activeUtteranceId = null;
            this.notifyActive();
            if (!chosenVoice) {
              const notice = getTtsUnavailableMessage(targetLang, 'missing');
              emitVoiceNotice(notice.title, notice.message, 'amber', true);
              refreshVoiceCache();
            }
          }
          onEnd?.();
        },
      });
      return;
    } catch (err) {
      console.warn('Expo speech invocation note:', err);
      const notice = getTtsUnavailableMessage(targetLang, 'unknown');
      emitVoiceNotice(notice.title, notice.message, 'amber', true);
      this.isSpeakingNow = false;
      this.activeUtteranceId = null;
      this.notifyActive();
      onEnd?.();
    }
  }

  static stop(): void {
    this.speakSeq++;
    this.isSpeakingNow = false;
    this.activeUtteranceId = null;
    this.currentUtterance = null;
    this.notifyActive();

    if (Platform.OS === 'web') {
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
    } else {
      try {
        Speech.stop();
      } catch {}
    }
  }

  static isSpeaking(): boolean {
    return this.isSpeakingNow;
  }
}

export class VoiceRecognition {
  static start(lang = 'en-IN', onResult: (text: string) => void, onError: (err: string) => void): void {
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
