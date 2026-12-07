/**
 * Mic button for a form field. One tap → listening starts immediately (no popup).
 * The spoken answer is cleaned for the field (phone digits, name without "my name is…", numbers, BP…):
 * short fields are replaced on each new attempt, comment fields (`long`) keep appending.
 */
import React, { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Animated } from 'react-native';
import { Mic, Square } from 'lucide-react-native';
import { useLanguage } from '../context/LanguageContext';
import { Dictation, speechLocale } from '../voice/dictation';
import { SpokenLanguage, VoiceKind, applySpokenValueWithMeta } from '../voice/smartExtract';
import { getVoiceErrorMessage } from '../voice/voiceFeedback';
import { color, radius, touch } from './theme';

export interface VoiceState {
  listening: boolean;
  partial: string | null;
  /** Something was heard but nothing usable could be extracted for this field. */
  notUnderstood: boolean;
  /** Localized error message when mic permission, network, pack, or audio failed. */
  error: string | null;
  /** Detected spoken language/script from the transcript (`en` | `mr` | `hi`). */
  detectedLang?: SpokenLanguage | null;
  /** Localized alternate display suggestion (e.g. "मराठी: कृष्णा" or "English: Krishna"). */
  altLabel?: string | null;
  /** Value inserted when the user taps "Use" on the alternate suggestion chip. */
  altValue?: string | null;
}

export const VoiceMic: React.FC<{
  kind: VoiceKind;
  value: string;
  onChangeText: (v: string) => void;
  label: string; // a11y
  onStateChange?: (s: VoiceState) => void;
}> = ({ kind, value, onChangeText, label, onStateChange }) => {
  const { language } = useLanguage();
  const [listening, setListening] = useState(false);
  const sessionRef = useRef<number | null>(null);
  const manualStopRef = useRef(false);
  const valueRef = useRef(value);
  valueRef.current = value;
  const onChangeRef = useRef(onChangeText);
  onChangeRef.current = onChangeText;
  const stateRef = useRef(onStateChange);
  stateRef.current = onStateChange;
  const pulse = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    if (!listening) {
      pulse.setValue(1);
      return;
    }
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, { toValue: 1.12, duration: 520, useNativeDriver: true }),
        Animated.timing(pulse, { toValue: 1, duration: 520, useNativeDriver: true }),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, [listening, pulse]);

  // Field unmounted (sheet closed) while listening → cancel quietly.
  useEffect(() => () => {
    if (sessionRef.current !== null) Dictation.cancel(sessionRef.current);
  }, []);

  const onPress = () => {
    if (listening) {
      manualStopRef.current = true;
      Dictation.stop();
      return;
    }
    const locale = speechLocale(language);
    const base = valueRef.current;
    let notUnderstood = false;
    let errorMsg: string | null = null;
    let detectedLang: SpokenLanguage | null = null;
    let altLabel: string | null = null;
    let altValue: string | null = null;
    manualStopRef.current = false;
    setListening(true);
    stateRef.current?.({
      listening: true,
      partial: null,
      notUnderstood: false,
      error: null,
      detectedLang: null,
      altLabel: null,
      altValue: null,
    });
    sessionRef.current = Dictation.start(locale, {
      onPartial: (t) =>
        stateRef.current?.({
          listening: true,
          partial: t,
          notUnderstood: false,
          error: null,
        }),
      onFinal: (t) => {
        const res = applySpokenValueWithMeta(kind, base, t, language);
        if (res && res.value) {
          onChangeRef.current(res.value);
          detectedLang = res.detectedLanguage;
          const alt = language === 'en' ? res.marathiText : res.englishText;
          if (alt && alt !== res.value) {
            altValue = alt;
            altLabel = language === 'en' ? `मराठी: ${alt}` : `English: ${alt}`;
          } else {
            altValue = null;
            altLabel = null;
          }
          notUnderstood = false;
          errorMsg = null;
        } else {
          notUnderstood = true;
        }
      },
      onError: (code) => {
        if (code === 'aborted') return;
        errorMsg = getVoiceErrorMessage(code, locale);
      },
      onEnd: (heardSomething) => {
        sessionRef.current = null;
        setListening(false);
        if (!heardSomething && !errorMsg && !notUnderstood && !manualStopRef.current) {
          errorMsg = getVoiceErrorMessage('no-speech', locale);
        }
        stateRef.current?.({
          listening: false,
          partial: null,
          notUnderstood,
          error: errorMsg,
          detectedLang,
          altLabel,
          altValue,
        });
      },
    });
  };

  return (
    <Animated.View style={{ transform: [{ scale: pulse }] }}>
      <Pressable
        onPress={onPress}
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityState={{ selected: listening }}
        hitSlop={4}
        style={({ pressed }) => [styles.mic, listening && styles.micActive, pressed && styles.pressed]}
      >
        {listening ? (
          <Square size={18} color={color.white} fill={color.white} strokeWidth={2} />
        ) : (
          <Mic size={22} color={color.accent} strokeWidth={2} />
        )}
      </Pressable>
    </Animated.View>
  );
};

const styles = StyleSheet.create({
  mic: {
    width: touch,
    height: touch,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: color.accentSoft,
  },
  micActive: { backgroundColor: color.red },
  pressed: { transform: [{ scale: 0.94 }] },
});
