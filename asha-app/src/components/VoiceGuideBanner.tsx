import React, { useEffect, useState } from 'react';
import { View, Text, StyleSheet, TouchableOpacity } from 'react-native';
import { Volume2, VolumeX } from 'lucide-react-native';
import { color, radius, space, touch } from '../ui/theme';
import { useLanguage } from '../context/LanguageContext';
import { SpeechEngine } from '../voice/speechEngine';
import { emitVoiceNotice, getTtsDisabledMessage } from '../voice/voiceFeedback';

export interface VoiceGuideBannerProps {
  sectionTitle?: string;
  sectionName?: string;
  guideTextEn?: string;
  explanationEn?: string;
  guideTextMr?: string;
  explanationMr?: string;
}

export const VoiceGuideBanner: React.FC<VoiceGuideBannerProps> = ({
  sectionTitle,
  sectionName,
  guideTextEn,
  explanationEn,
  guideTextMr,
  explanationMr,
}) => {
  const { language, localeCode, ttsEnabled } = useLanguage();
  const [isSpeaking, setIsSpeaking] = useState(false);

  useEffect(() => () => SpeechEngine.stop(), []);

  const defaultTitle = language === 'mr' ? 'आवाज मार्गदर्शन' : 'Voice Guide';
  const title = sectionTitle || sectionName || defaultTitle;
  const enText = guideTextEn || explanationEn || '';
  const mrText = guideTextMr || explanationMr || '';

  const spokenText = language === 'mr' ? mrText || enText : enText;

  const handleToggleSpeak = () => {
    if (isSpeaking) {
      SpeechEngine.stop();
      setIsSpeaking(false);
      return;
    }
    if (!spokenText) return;
    if (!ttsEnabled) {
      const msg = getTtsDisabledMessage(localeCode);
      emitVoiceNotice(msg.title, msg.message, 'amber', true);
      return;
    }
    SpeechEngine.speak(
      spokenText,
      localeCode,
      0.9,
      () => setIsSpeaking(true),
      () => setIsSpeaking(false)
    );
  };

  return (
    <View style={[styles.container, isSpeaking && styles.containerSpeaking]}>
      <Text style={styles.titleText}>{title}</Text>
      <TouchableOpacity
        style={[styles.speakerBtn, isSpeaking && styles.speakerBtnSpeaking]}
        onPress={handleToggleSpeak}
        activeOpacity={0.8}
        accessibilityRole="button"
        accessibilityLabel={
          isSpeaking
            ? language === 'mr' ? 'आवाज थांबवा' : 'Stop voice guide'
            : language === 'mr' ? 'आवाज मार्गदर्शन ऐका' : 'Listen to voice guide'
        }
      >
        {isSpeaking ? (
          <VolumeX size={18} color="#FFFFFF" />
        ) : (
          <Volume2 size={18} color={color.accent} />
        )}
      </TouchableOpacity>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    backgroundColor: color.accentSoft,
    borderWidth: 1,
    borderColor: color.accentLine,
    borderRadius: radius.control,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    marginBottom: space.sm,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.sm,
  },
  containerSpeaking: {
    backgroundColor: color.greenSoft,
    borderColor: color.greenLine,
  },
  titleText: {
    fontSize: 13,
    fontWeight: '700',
    color: color.accentPressed,
    flex: 1,
    minWidth: 0,
    lineHeight: 18,
  },
  speakerBtn: {
    width: touch,
    height: touch,
    borderRadius: radius.pill,
    backgroundColor: color.surface,
    borderWidth: 1,
    borderColor: color.accentLine,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  speakerBtnSpeaking: {
    backgroundColor: color.green,
    borderColor: color.green,
  },
});
