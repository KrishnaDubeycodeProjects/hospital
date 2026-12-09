/**
 * Slim status banner for voice packs & live byte-level download progress.
 * Surfaces real MB / % progress and links directly to VoiceSettingsScreen.
 */
import React, { useEffect, useState } from 'react';
import { View, Text, StyleSheet, Pressable } from 'react-native';
import { AlertTriangle, Download, CircleCheck, X, RotateCcw } from 'lucide-react-native';
import { useLanguage } from '../context/LanguageContext';
import {
  VoiceModelLang,
  VoiceModelState,
  downloadVoiceModel,
  formatBytesCompact,
  getVoiceModelState,
  subscribeVoiceModels,
} from '../voice/voiceModelManager';
import { clearVoiceNotice, getActiveVoiceNotice, subscribeVoiceNotice, VoiceNotice } from '../voice/voiceFeedback';
import { color, radius, space, touch, useTr } from '../ui';

export const VoicePackBanner: React.FC<{ onOpenVoiceSettings?: () => void }> = ({ onOpenVoiceSettings }) => {
  const { language } = useLanguage();
  const tr = useTr();
  const langKey: VoiceModelLang = language === 'mr' ? 'mr' : 'en';

  const [model, setModel] = useState<VoiceModelState>(() => getVoiceModelState(langKey));
  const [justReady, setJustReady] = useState(false);
  const [dismissed, setDismissed] = useState<Record<string, boolean>>({});
  const [voiceNotice, setVoiceNotice] = useState<VoiceNotice | null>(() => getActiveVoiceNotice());

  useEffect(() => {
    const sync = () => {
      const next = { ...getVoiceModelState(langKey) };
      setModel((prev) => {
        if (next.status === 'ready' && (prev.status === 'downloading' || prev.status === 'installing')) {
          setJustReady(true);
          setTimeout(() => setJustReady(false), 4000);
        }
        return next;
      });
    };
    sync();
    clearVoiceNotice();
    const unsubModels = subscribeVoiceModels(sync);
    const unsubNotice = subscribeVoiceNotice(setVoiceNotice);
    return () => {
      unsubModels();
      unsubNotice();
    };
  }, [langKey]);

  useEffect(() => {
    if (!voiceNotice) return;
    const t = setTimeout(() => clearVoiceNotice(), 6500);
    return () => clearTimeout(t);
  }, [voiceNotice]);

  const langTitle =
    langKey === 'mr'
      ? tr('Marathi Language Pack', 'मराठी भाषा पॅक')
      : tr('English Language Pack', 'इंग्रजी भाषा पॅक');

  if (voiceNotice) {
    return (
      <View
        style={[styles.bar, voiceNotice.tone === 'red' ? styles.red : styles.amber]}
        accessibilityRole="alert"
        accessibilityLiveRegion="polite"
      >
        <AlertTriangle size={18} color={voiceNotice.tone === 'red' ? color.red : color.amber} strokeWidth={2.2} />
        <Text style={[styles.text, { color: voiceNotice.tone === 'red' ? color.redText : color.amberText }]} numberOfLines={3}>
          {voiceNotice.message}
        </Text>
        <Pressable
          onPress={clearVoiceNotice}
          accessibilityRole="button"
          accessibilityLabel={tr('Close', 'बंद करा')}
          hitSlop={8}
          style={styles.close}
        >
          <X size={18} color={color.muted} strokeWidth={2.2} />
        </Pressable>
      </View>
    );
  }

  if (model.status === 'ready') {
    if (!justReady) return null;
    return (
      <View style={[styles.bar, styles.green]} accessibilityRole="alert" accessibilityLiveRegion="polite">
        <CircleCheck size={18} color={color.green} strokeWidth={2.2} />
        <Text style={[styles.text, { color: color.greenText }]} numberOfLines={2}>
          {tr(`${langTitle} installed and ready`, `${langTitle} स्थापित आणि तयार आहे`)}
        </Text>
      </View>
    );
  }

  if (model.status === 'downloading' || model.status === 'pending' || model.status === 'installing') {
    const dl = formatBytesCompact(model.bytesDownloaded);
    const tot = formatBytesCompact(model.totalBytes);
    const pct = `${Math.round(model.percent * 10) / 10}%`;
    return (
      <Pressable onPress={onOpenVoiceSettings} style={[styles.bar, styles.accent]} accessibilityRole="progressbar">
        <View style={styles.progressCol}>
          <Text style={[styles.text, { color: color.accentPressed }]} numberOfLines={2}>
            {model.status === 'installing'
              ? tr('Checking downloaded language files…', 'डाउनलोड केलेल्या भाषा फाइल्स तपासत आहे…')
              : `${langTitle} — ${dl} / ${tot} (${pct})`}
          </Text>
          <View style={styles.miniTrack}>
            <View style={[styles.miniFill, { width: `${Math.min(100, Math.max(0, model.percent))}%` }]} />
          </View>
        </View>
      </Pressable>
    );
  }

  if (dismissed[langKey]) return null;

  if (model.status === 'failed') {
    return (
      <View style={[styles.bar, styles.red]}>
        <AlertTriangle size={18} color={color.red} strokeWidth={2.2} />
        <Text style={[styles.text, { color: color.redText }]} numberOfLines={2}>
          {model.errorMessage || tr(`${langTitle} download failed`, `${langTitle} डाउनलोड अयशस्वी झाले`)}
        </Text>
        <Pressable
          onPress={() => downloadVoiceModel(langKey, langKey)}
          accessibilityRole="button"
          style={styles.action}
        >
          <RotateCcw size={14} color={color.white} strokeWidth={2.4} />
          <Text style={styles.actionText}>{tr('Retry', 'पुन्हा प्रयत्न करा')}</Text>
        </Pressable>
        <Pressable
          onPress={() => setDismissed((d) => ({ ...d, [langKey]: true }))}
          accessibilityRole="button"
          accessibilityLabel={tr('Close', 'बंद करा')}
          hitSlop={8}
          style={styles.close}
        >
          <X size={18} color={color.muted} strokeWidth={2.2} />
        </Pressable>
      </View>
    );
  }

  if (model.status === 'not_downloaded' || model.status === 'paused') {
    return (
      <View style={[styles.bar, styles.amber]}>
        <Download size={18} color={color.amber} strokeWidth={2.2} />
        <Text style={[styles.text, { color: color.amberText }]} numberOfLines={2}>
          {model.status === 'paused'
            ? tr(`${langTitle} paused (${Math.round(model.percent)}%)`, `${langTitle} थांबवले (${Math.round(model.percent)}%)`)
            : tr(`Download ${langTitle} (${formatBytesCompact(model.totalBytes)})`, `${langTitle} डाउनलोड करा (${formatBytesCompact(model.totalBytes)})`)}
        </Text>
        <Pressable
          onPress={() => downloadVoiceModel(langKey, langKey)}
          accessibilityRole="button"
          style={styles.action}
        >
          <Download size={15} color={color.white} strokeWidth={2.4} />
          <Text style={styles.actionText}>{model.status === 'paused' ? tr('Resume', 'पुढे सुरू करा') : tr('Download', 'डाउनलोड करा')}</Text>
        </Pressable>
        <Pressable
          onPress={() => setDismissed((d) => ({ ...d, [langKey]: true }))}
          accessibilityRole="button"
          accessibilityLabel={tr('Close', 'बंद करा')}
          hitSlop={8}
          style={styles.close}
        >
          <X size={18} color={color.muted} strokeWidth={2.2} />
        </Pressable>
      </View>
    );
  }

  return null;
};

const styles = StyleSheet.create({
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: space.sm,
    paddingHorizontal: space.md,
    paddingVertical: 6,
    minHeight: 52,
    borderBottomWidth: 1,
  },
  accent: { backgroundColor: color.accentSoft, borderBottomColor: color.accentLine },
  green: { backgroundColor: color.greenSoft, borderBottomColor: color.greenLine },
  amber: { backgroundColor: color.amberSoft, borderBottomColor: color.amberLine },
  red: { backgroundColor: color.redSoft, borderBottomColor: color.redLine },
  text: { flex: 1, minWidth: 140, fontSize: 13, fontWeight: '700', lineHeight: 18 },
  progressCol: { flex: 1, minWidth: 0, gap: 4 },
  miniTrack: { height: 6, borderRadius: 3, backgroundColor: color.line, overflow: 'hidden' },
  miniFill: { height: '100%', backgroundColor: color.accent, borderRadius: 3 },
  action: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: 44,
    paddingHorizontal: 12,
    borderRadius: radius.control,
    backgroundColor: color.accent,
  },
  actionText: { color: color.white, fontSize: 12, fontWeight: '800', lineHeight: 16 },
  close: { width: touch, height: touch, alignItems: 'center', justifyContent: 'center' },
});
