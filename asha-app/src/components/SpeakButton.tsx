/**
 * Accessible sentence-level audio playback button (English & Marathi).
 * - Never auto-plays on screen mount.
 * - Shows clear play/stop state for the specific sentence currently playing.
 * - Cancels any prior playback before starting a new sentence (no overlap).
 */
import React, { useEffect, useId, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Volume2, Square } from 'lucide-react-native';
import { useLanguage } from '../context/LanguageContext';
import { SpeechEngine } from '../voice/speechEngine';
import { emitVoiceNotice, getTtsDisabledMessage } from '../voice/voiceFeedback';
import { color, radius, space, touch, useTr } from '../ui';

interface SpeakButtonProps {
  text: string;
  lang?: 'en' | 'mr';
  label?: string;
  compact?: boolean;
  size?: 'sm' | 'md';
  id?: string;
}

export const SpeakButton: React.FC<SpeakButtonProps> = ({
  text: spokenText,
  lang,
  label,
  compact = true,
  id,
}) => {
  const reactId = useId();
  const uttId = id || reactId;
  const { language, localeCode, ttsEnabled } = useLanguage();
  const tr = useTr();
  const [activeId, setActiveId] = useState<string | null>(() => SpeechEngine.currentSpeakingId());

  useEffect(() => {
    return SpeechEngine.subscribe(setActiveId);
  }, []);

  const isPlaying = activeId === uttId;
  const effectiveLocale = lang ? (lang === 'mr' ? 'mr-IN' : 'en-IN') : localeCode;

  const handlePress = () => {
    if (isPlaying) {
      SpeechEngine.stop();
      return;
    }
    if (!ttsEnabled) {
      const msg = getTtsDisabledMessage(effectiveLocale);
      emitVoiceNotice(msg.title, msg.message, 'amber', true);
      return;
    }
    SpeechEngine.speak(spokenText, effectiveLocale, undefined, undefined, undefined, uttId).catch(() => {});
  };

  if (!spokenText || !spokenText.trim()) return null;

  return (
    <Pressable
      onPress={handlePress}
      accessibilityRole="button"
      accessibilityState={{ selected: isPlaying }}
      accessibilityLabel={
        isPlaying
          ? tr('Stop audio', 'आवाज थांबवा')
          : label || tr('Listen to sentence', 'वाक्य ऐका')
      }
      hitSlop={4}
      style={({ pressed }) => [
        compact ? styles.compactBtn : styles.pillBtn,
        isPlaying && styles.playingBtn,
        pressed && styles.pressed,
      ]}
    >
      {isPlaying ? (
        <Square size={16} color={color.white} fill={color.white} strokeWidth={2} />
      ) : (
        <Volume2 size={18} color={color.accent} strokeWidth={2.2} />
      )}
      {!compact ? (
        <Text style={[styles.pillText, isPlaying && styles.pillTextPlaying]}>
          {isPlaying ? tr('Stop', 'थांबवा') : label || tr('Listen', 'ऐका')}
        </Text>
      ) : (
        <View style={styles.srOnly} />
      )}
    </Pressable>
  );
};

const styles = StyleSheet.create({
  compactBtn: {
    minWidth: touch,
    minHeight: touch,
    borderRadius: radius.pill,
    backgroundColor: color.accentSoft,
    borderWidth: 1,
    borderColor: color.accentLine,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pillBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
    minHeight: touch,
    paddingHorizontal: space.md,
    borderRadius: radius.pill,
    backgroundColor: color.accentSoft,
    borderWidth: 1,
    borderColor: color.accentLine,
  },
  playingBtn: {
    backgroundColor: color.accent,
    borderColor: color.accent,
  },
  pressed: { opacity: 0.85, transform: [{ scale: 0.96 }] },
  pillText: { fontSize: 13, fontWeight: '700', color: color.accentPressed },
  pillTextPlaying: { color: color.white },
  srOnly: { width: 0, height: 0 },
});
