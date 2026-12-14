/**
 * Language & Voice Settings Screen.
 *
 * Clearly separates:
 *  - Selected Application Language (English / Marathi)
 *  - Independent English & Marathi Offline Phrase & Pronunciation Packs + Device Speech Voices
 *    (download, byte progress, pause/resume, retry, error recovery, play sample, speech speed, remove)
 */
import React, { useEffect, useState } from 'react';
import { View, Text, StyleSheet, Pressable, Linking } from 'react-native';
import {
  Download,
  Pause,
  Play,
  RotateCcw,
  Trash2,
  Volume2,
  Square,
  CheckCircle2,
  AlertTriangle,
  Settings,
  X,
  Gauge,
  Languages,
} from 'lucide-react-native';
import { useLanguage } from '../context/LanguageContext';
import {
  DeviceSpeechRecognitionState,
  VoiceModelLang,
  VoiceModelState,
  cancelVoiceModelDownload,
  deleteVoiceModel,
  downloadVoiceModel,
  formatBytesCompact,
  getDeviceSpeechRecognitionState,
  getSpeechRate,
  getVoiceModelState,
  initializeVoiceModels,
  openOfflineSpeechSettings,
  openSystemVoiceSettings,
  pauseVoiceModelDownload,
  refreshDeviceSpeechRecognition,
  refreshUsableOsVoices,
  selectPreferredVoice,
  setSpeechRate,
  subscribeVoiceModels,
} from '../voice/voiceModelManager';
import { SpeechEngine } from '../voice/speechEngine';
import { downloadVoicePack } from '../voice/languagePack';
import { AppBar, Button, Card, Chips, SectionTitle, Segmented, StatusPill, Screen, Tone, color, radius, space, text, touch, useTr } from '../ui';
import { SpeakButton } from '../components/SpeakButton';
import { MetricStrip } from '../components/VisualCharts';

interface Props {
  onBack?: () => void;
}

const SPEED_OPTIONS = [
  { key: '0.75', label: '0.75×' },
  { key: '0.9', label: '0.9×' },
  { key: '1', label: '1.0×' },
  { key: '1.15', label: '1.15×' },
];

export const VoiceSettingsScreen: React.FC<Props> = ({ onBack }) => {
  const { language, setLanguage, ttsEnabled, setTtsEnabled } = useLanguage();
  const tr = useTr();

  const [enState, setEnState] = useState<VoiceModelState>(() => getVoiceModelState('en'));
  const [mrState, setMrState] = useState<VoiceModelState>(() => getVoiceModelState('mr'));
  const [mrAsr, setMrAsr] = useState<DeviceSpeechRecognitionState>(() => getDeviceSpeechRecognitionState('mr'));
  const [enAsr, setEnAsr] = useState<DeviceSpeechRecognitionState>(() => getDeviceSpeechRecognitionState('en'));
  const [checkingAsr, setCheckingAsr] = useState(false);
  const [rate, setRate] = useState<number>(() => getSpeechRate());
  const [confirmDelete, setConfirmDelete] = useState<VoiceModelLang | null>(null);
  const [playingSample, setPlayingSample] = useState<VoiceModelLang | null>(null);

  useEffect(() => {
    initializeVoiceModels().catch(() => {});
    refreshDeviceSpeechRecognition().catch(() => {});
    const sync = () => {
      setEnState({ ...getVoiceModelState('en') });
      setMrState({ ...getVoiceModelState('mr') });
      setMrAsr({ ...getDeviceSpeechRecognitionState('mr') });
      setEnAsr({ ...getDeviceSpeechRecognitionState('en') });
      setRate(getSpeechRate());
    };
    sync();
    const unsubModels = subscribeVoiceModels(sync);
    const unsubSpeech = SpeechEngine.subscribe((id) => {
      if (!id) setPlayingSample(null);
    });
    return () => {
      unsubModels();
      unsubSpeech();
      SpeechEngine.stop();
    };
  }, []);

  const statusMeta = (st: VoiceModelState): { tone: Tone; label: string } => {
    switch (st.status) {
      case 'ready':
        return { tone: 'green', label: tr('Ready', 'तयार') };
      case 'installing':
        return { tone: 'accent', label: tr('Checking files…', 'फाइल्स तपासत आहे…') };
      case 'downloaded':
        return { tone: 'accent', label: tr('Downloaded', 'डाउनलोड पूर्ण') };
      case 'downloading':
        return { tone: 'accent', label: tr('Downloading', 'डाउनलोड सुरू') };
      case 'pending':
        return { tone: 'amber', label: tr('Waiting', 'प्रतीक्षेत') };
      case 'paused':
        return { tone: 'amber', label: tr('Paused', 'थांबवले') };
      case 'failed':
        return { tone: 'red', label: tr('Download Failed', 'डाउनलोड अयशस्वी') };
      case 'unavailable':
        return { tone: 'red', label: tr('Unavailable', 'उपलब्ध नाही') };
      default:
        return { tone: 'neutral', label: tr('Not Downloaded', 'डाउनलोड नाही') };
    }
  };

  const handlePlaySample = (lang: VoiceModelLang, st: VoiceModelState) => {
    if (playingSample === lang) {
      SpeechEngine.stop();
      setPlayingSample(null);
      return;
    }
    const sample =
      st.sampleSentence ||
      (lang === 'mr'
        ? 'नमस्कार आशा ताई. आजच्या प्राधान्य यादीत एक गरोदर माता तपासणीसाठी बाकी आहे.'
        : "Hello ASHA worker. One pregnant beneficiary in today's priority list needs follow-up.");
    setPlayingSample(lang);
    SpeechEngine.speak(
      sample,
      lang === 'mr' ? 'mr-IN' : 'en-IN',
      rate,
      () => setPlayingSample(lang),
      () => setPlayingSample(null),
      `sample-${lang}`
    );
  };

  const renderAsrCard = (asr: DeviceSpeechRecognitionState) => {
    const tone: Tone =
      asr.availability === 'confirmed_offline'
        ? 'green'
        : asr.availability === 'unavailable'
        ? 'red'
        : 'amber';
    const title =
      asr.lang === 'mr'
        ? tr('Marathi Speech Recognition (mr-IN)', 'मराठी बोलून लिहिणे (mr-IN)')
        : tr('English Speech Recognition (en-IN)', 'इंग्रजी बोलून लिहिणे (en-IN)');

    return (
      <Card key={`asr-${asr.lang}`} tone={tone === 'green' ? 'green' : tone === 'red' ? 'red' : undefined}>
        <View style={styles.cardHeader}>
          <View style={styles.flexMin}>
            <Text style={text.heading}>{title}</Text>
            <Text style={text.caption}>
              {tr('Device OS Speech Recognition (Android Offline ASR)', 'डिव्हाइस स्पीच रेकग्निशन (Android ऑफलाइन ASR)')}
            </Text>
          </View>
          <StatusPill
            tone={tone}
            icon={asr.availability === 'confirmed_offline' ? CheckCircle2 : AlertTriangle}
            label={tr(asr.statusLabelEn, asr.statusLabelMr)}
          />
        </View>
        <Text style={[text.caption, { marginBottom: space.xs }]}>
          {tr(asr.detailEn, asr.detailMr)}
        </Text>
        <View style={styles.metaGrid}>
          <Text style={text.caption}>
            {tr('Recognizer', 'रेकग्निझर')}:{' '}
            <Text style={text.label}>
              {asr.recognitionAvailable ? tr('Available', 'उपलब्ध') : tr('Unavailable', 'उपलब्ध नाही')}
            </Text>
          </Text>
          <Text style={text.caption}>
            {tr('On-device ASR', 'ऑन-डिव्हाइस ASR')}:{' '}
            <Text style={text.label}>
              {asr.offlineLocaleInstalled
                ? tr('Installed', 'स्थापित')
                : asr.onDeviceSupported
                ? tr('Pack not installed', 'पॅक नाही')
                : tr('Not confirmed', 'निश्चित नाही')}
            </Text>
          </Text>
        </View>
        {asr.availability !== 'confirmed_offline' && asr.availability !== 'unavailable' ? (
          <View style={styles.actionRow}>
            <View style={styles.btnCol}>
              <Button
                label={tr(`Download Offline ${asr.lang === 'mr' ? 'Marathi' : 'English'} Speech`, `ऑफलाइन ${asr.lang === 'mr' ? 'मराठी' : 'इंग्रजी'} स्पीच डाउनलोड करा`)}
                icon={Download}
                variant="secondary"
                onPress={async () => {
                  const state = await downloadVoicePack(asr.locale);
                  if (state === 'unsupported' || state === 'failed') {
                    await openOfflineSpeechSettings();
                  }
                  await refreshDeviceSpeechRecognition(asr.lang);
                }}
              />
            </View>
          </View>
        ) : null}
      </Card>
    );
  };

  const renderPackCard = (st: VoiceModelState) => {
    const isMr = st.lang === 'mr';
    const title = isMr ? tr('Marathi Phrase & Pronunciation Pack', 'मराठी शब्दसंग्रह व उच्चार पॅक') : tr('English Phrase & Pronunciation Pack', 'इंग्रजी शब्दसंग्रह व उच्चार पॅक');
    const meta = statusMeta(st);
    const downloadedLabel = formatBytesCompact(st.bytesDownloaded);
    const totalLabel = formatBytesCompact(st.totalBytes);
    const pctText = `${Math.round(st.percent * 10) / 10}%`;
    const activeDownload = st.status === 'downloading' || st.status === 'pending' || st.status === 'installing';
    const hasOsVoice = st.osTtsVoices.length > 0;
    const packSummary = (st as any).packSummaryEn || (st as any).packSummaryMr
      ? tr(
          (st as any).packSummaryEn || 'Phrase & pronunciation pack',
          (st as any).packSummaryMr || 'शब्द व उच्चार पॅक'
        )
      : tr('Phrase & pronunciation pack', 'शब्द व उच्चार पॅक');

    return (
      <Card key={st.lang} tone={st.status === 'failed' ? 'red' : st.status === 'ready' ? 'green' : undefined}>
        <View style={styles.cardHeader}>
          <View style={styles.flexMin}>
            <Text style={text.heading}>{title}</Text>
            <Text style={text.caption}>
              {packSummary} · {totalLabel} · {isMr ? 'mr-IN' : 'en-IN'}
            </Text>
          </View>
          <StatusPill
            tone={meta.tone}
            icon={st.status === 'ready' ? CheckCircle2 : st.status === 'failed' ? AlertTriangle : undefined}
            label={meta.label}
          />
        </View>

        <View style={styles.metaGrid}>
          <Text style={text.caption}>
            {tr('Phrase pack', 'शब्द पॅक')}:{' '}
            <Text style={text.label}>
              {st.status === 'ready'
                ? `${tr('Verified', 'तपासलेले')}${st.lexicon ? ` (${Object.keys(st.lexicon).length} ${tr('terms', 'शब्द')})` : ''}`
                : tr('Not downloaded', 'डाउनलोड नाही')}
            </Text>
          </Text>
          <Text style={text.caption}>
            {tr('Device TTS voices', 'फोनमधील आवाज')}:{' '}
            <Text style={text.label}>
              {hasOsVoice
                ? `${st.osTtsVoices.length} ${tr('available', 'उपलब्ध')}`
                : tr('Phone voice needed', 'फोनचा आवाज आवश्यक')}
            </Text>
          </Text>
        </View>

        {st.status === 'installing' && (
          <View style={styles.checkingBox}>
            <Text style={[text.caption, { color: color.accentPressed }]}>
              {tr('Checking downloaded language files…', 'डाउनलोड केलेल्या भाषा फाइल्स तपासत आहे…')}
            </Text>
          </View>
        )}

        {/* Live download progress bar */}
        {(st.status === 'downloading' || st.status === 'paused' || st.status === 'downloaded' || st.status === 'installing') && (
          <View style={styles.progressBlock}>
            <View style={styles.progressLabels}>
              <Text style={[text.label, styles.flexMin]}>
                {title} — {downloadedLabel} / {totalLabel}
              </Text>
              <Text style={[text.label, { color: color.accent }]}>{pctText}</Text>
            </View>
            <View style={styles.progressTrack}>
              <View style={[styles.progressFill, { width: `${Math.min(100, Math.max(0, st.percent))}%` }]} />
            </View>
          </View>
        )}

        {/* Clear user-facing error + recovery action */}
        {st.status === 'failed' || st.status === 'unavailable' ? (
          <View style={styles.errorBox}>
            <AlertTriangle size={16} color={color.red} strokeWidth={2} />
            <Text style={[text.caption, styles.flexMin, { color: color.redText }]}>
              {st.errorMessage ||
                tr('Could not download language files. Please try again.', 'भाषा फाइल्स डाउनलोड होऊ शकल्या नाहीत. कृपया पुन्हा प्रयत्न करा.')}
            </Text>
          </View>
        ) : null}

        {/* Device speech voices selector */}
        {st.osTtsVoices.length > 0 ? (
          <View style={styles.voicesSection}>
            <Text style={text.caption}>{tr('Device speech voices', 'फोनमधील उपलब्ध आवाज')}</Text>
            <Chips
              value={st.selectedVoiceId || st.osTtsVoices[0].identifier}
              onChange={(id) => selectPreferredVoice(st.lang, id)}
              options={st.osTtsVoices.slice(0, 4).map((v, idx) => ({
                key: v.identifier,
                label: v.name || `${isMr ? 'Marathi' : 'English'} ${idx + 1}`,
                tone: 'accent',
              }))}
            />
          </View>
        ) : (
          <Pressable onPress={openSystemVoiceSettings} accessibilityRole="button" style={styles.ttsTip}>
            <Settings size={15} color={color.amberText} strokeWidth={2} />
            <Text style={[text.caption, styles.flexMin, { color: color.amberText }]}>
              {isMr
                ? tr('Tap to add Marathi speech voice in phone settings if audio is silent', 'आवाज येत नसल्यास फोन सेटिंग्जमधून मराठी आवाज जोडा')
                : tr('Tap to check English speech voice in phone settings', 'फोन सेटिंग्जमधून इंग्रजी आवाज तपासा')}
            </Text>
          </Pressable>
        )}

        {/* Action controls */}
        <View style={styles.actionRow}>
          {st.status === 'not_downloaded' && (
            <View style={styles.btnCol}>
              <Button
                label={tr('Download', 'डाउनलोड करा')}
                icon={Download}
                onPress={() => downloadVoiceModel(st.lang, language)}
              />
            </View>
          )}
          {st.status === 'downloading' && (
            <>
              <View style={styles.btnCol}>
                <Button
                  label={tr('Pause', 'थांबवा')}
                  icon={Pause}
                  variant="secondary"
                  onPress={() => pauseVoiceModelDownload(st.lang)}
                />
              </View>
              <View style={styles.btnCol}>
                <Button
                  label={tr('Cancel', 'रद्द करा')}
                  icon={X}
                  variant="ghost"
                  onPress={() => cancelVoiceModelDownload(st.lang)}
                />
              </View>
            </>
          )}
          {st.status === 'paused' && (
            <>
              <View style={styles.btnCol}>
                <Button
                  label={tr('Resume', 'पुढे सुरू करा')}
                  icon={Play}
                  onPress={() => downloadVoiceModel(st.lang, language)}
                />
              </View>
              <View style={styles.btnCol}>
                <Button
                  label={tr('Cancel', 'रद्द करा')}
                  icon={X}
                  variant="secondary"
                  onPress={() => cancelVoiceModelDownload(st.lang)}
                />
              </View>
            </>
          )}
          {(st.status === 'failed' || st.status === 'unavailable') && (
            <>
              <View style={styles.btnCol}>
                <Button
                  label={tr('Retry', 'पुन्हा प्रयत्न करा')}
                  icon={RotateCcw}
                  onPress={() => downloadVoiceModel(st.lang, language)}
                />
              </View>
              {st.errorAction === 'open_settings' || st.errorAction === 'check_storage' ? (
                <View style={styles.btnCol}>
                  <Button
                    label={st.errorAction === 'check_storage' ? tr('Check Storage', 'स्टोरेज तपासा') : tr('Open Settings', 'सेटिंग्ज उघडा')}
                    icon={Settings}
                    variant="secondary"
                    onPress={() => Linking.openSettings().catch(() => {})}
                  />
                </View>
              ) : null}
            </>
          )}

          {!activeDownload && (
            <View style={styles.btnCol}>
              <Button
                label={playingSample === st.lang ? tr('Stop Sample', 'थांबवा') : tr('Play Sample', 'नमुना ऐका')}
                icon={playingSample === st.lang ? Square : Volume2}
                variant="secondary"
                onPress={() => handlePlaySample(st.lang, st)}
              />
            </View>
          )}
        </View>

        {st.status === 'ready' && (
          confirmDelete === st.lang ? (
            <View style={styles.confirmBox}>
              <Text style={[text.caption, { color: color.redText }]}>
                {tr(
                  'Remove this language pack? Your family and health records will not be affected.',
                  'हा भाषा पॅक काढायचा का? तुमची कुटुंब व आरोग्य माहिती सुरक्षित राहील.'
                )}
              </Text>
              <View style={styles.actionRow}>
                <View style={styles.btnCol}>
                  <Button label={tr('Cancel', 'रद्द करा')} variant="secondary" onPress={() => setConfirmDelete(null)} />
                </View>
                <View style={styles.btnCol}>
                  <Button
                    label={tr('Confirm Remove', 'काढून टाका')}
                    icon={Trash2}
                    variant="danger"
                    onPress={async () => {
                      await deleteVoiceModel(st.lang);
                      setConfirmDelete(null);
                    }}
                  />
                </View>
              </View>
            </View>
          ) : (
            <Pressable
              onPress={() => setConfirmDelete(st.lang)}
              accessibilityRole="button"
              style={styles.deleteLink}
            >
              <Trash2 size={15} color={color.red} strokeWidth={2} />
              <Text style={[text.label, { color: color.red }]}>
                {tr('Remove language pack', 'भाषा पॅक काढा')}
              </Text>
            </Pressable>
          )
        )}
      </Card>
    );
  };

  return (
    <View style={styles.flex}>
      {onBack ? (
        <AppBar
          title={tr('Language & Voice Settings', 'भाषा आणि आवाज सेटिंग्ज')}
          onBack={onBack}
          backLabel={tr('Back', 'मागे')}
        />
      ) : null}
      <Screen>
        <MetricStrip
          items={[
            {
              key: 'lang',
              value: language === 'mr' ? 'MR' : 'EN',
              label: tr('Language', 'भाषा'),
              icon: Languages,
              tone: 'accent',
            },
            {
              key: 'en',
              value: enState.status === 'ready' ? '100%' : `${Math.round(enState.percent)}%`,
              label: tr('EN Pack', 'इंग्रजी पॅक'),
              icon: Volume2,
              tone: enState.status === 'ready' ? 'green' : enState.status === 'failed' ? 'red' : 'neutral',
            },
            {
              key: 'mr',
              value: mrState.status === 'ready' ? '100%' : `${Math.round(mrState.percent)}%`,
              label: tr('MR Pack', 'मराठी पॅक'),
              icon: Volume2,
              tone: mrState.status === 'ready' ? 'green' : mrState.status === 'failed' ? 'red' : 'neutral',
            },
            {
              key: 'spd',
              value: `${rate}×`,
              label: tr('Speed', 'वेग'),
              icon: Gauge,
              tone: 'neutral',
            },
          ]}
        />

        <Card>
          <View style={styles.cardHeader}>
            <Languages size={20} color={color.accent} strokeWidth={2} />
            <Text style={[text.heading, styles.flexMin]}>{tr('App Language', 'अ‍ॅपची भाषा')}</Text>
            <SpeakButton
              text={tr(
                'Choose your app language. Phrase packs and phone speech voices are managed below.',
                'अ‍ॅपची भाषा निवडा. भाषा पॅक आणि फोनमधील आवाज खाली पाहता येतात.'
              )}
            />
          </View>
          <Segmented
            options={[
              { key: 'en', label: 'English' },
              { key: 'mr', label: 'मराठी' },
            ]}
            value={language}
            onChange={(l) => {
              setLanguage(l);
              refreshUsableOsVoices(l).catch(() => {});
            }}
          />
        </Card>

        <Card>
          <View style={styles.cardHeader}>
            <Gauge size={20} color={color.accent} strokeWidth={2} />
            <Text style={[text.heading, styles.flexMin]}>{tr('Voice Playback & Speed', 'आवाज ऐकणे आणि वेग')}</Text>
          </View>
          <View style={styles.actionRow}>
            <View style={styles.btnCol}>
              <Button
                label={ttsEnabled ? tr('Voice Audio: ON', 'आवाज मार्गदर्शन: चालू') : tr('Voice Audio: OFF', 'आवाज मार्गदर्शन: बंद')}
                icon={Volume2}
                variant={ttsEnabled ? 'primary' : 'secondary'}
                onPress={() => setTtsEnabled(!ttsEnabled)}
              />
            </View>
          </View>
          <Text style={[text.caption, { marginTop: space.md, marginBottom: space.xs }]}>
            {tr('Speech speed', 'बोलण्याचा वेग')}
          </Text>
          <Segmented
            options={SPEED_OPTIONS}
            value={String(rate === 1 ? 1 : rate)}
            onChange={(v) => {
              const num = Number(v);
              setRate(num);
              setSpeechRate(num).catch(() => {});
            }}
          />
        </Card>

        <SectionTitle label={tr('App EN/MR Phrase & Pronunciation Packs', 'अ‍ॅप इंग्रजी/मराठी शब्दसंग्रह व उच्चार पॅक')} />
        <Text style={text.caption}>
          {tr(
            'Provides offline clinical phrase lookup, abbreviation expansions, and verification. Audio playback uses your installed phone TTS voices.',
            'हे पॅक ऑफलाइन आरोग्य शब्दसंग्रह, संक्षेप आणि उच्चार मदत देते. आवाज वाचनासाठी फोनमधील TTS आवाज वापरले जातात.'
          )}
        </Text>
        {renderPackCard(mrState)}
        {renderPackCard(enState)}

        <SectionTitle label={tr('Device Speech Recognition (Android Offline ASR)', 'डिव्हाइस बोलून लिहिणे (Android Offline ASR)')} />
        <Text style={text.caption}>
          {tr(
            'Voice typing (speech-to-text) depends on the Android OS speech recognizer and installed offline speech packs — separate from the app phrase pack above.',
            'बोलून लिहिणे (Speech-to-Text) फोनच्या Android स्पीच इंजिनवर आणि ऑफलाइन स्पीच पॅकवर अवलंबून असते — हे वरील शब्दसंग्रह पॅकपेक्षा वेगळे आहे.'
          )}
        </Text>
        {renderAsrCard(mrAsr)}
        {renderAsrCard(enAsr)}
        <View style={styles.actionRow}>
          <View style={styles.btnCol}>
            <Button
              label={checkingAsr ? tr('Checking Device ASR…', 'तपासत आहे…') : tr('Re-check Device ASR', 'डिव्हाइस ASR तपासा')}
              icon={RotateCcw}
              variant="secondary"
              disabled={checkingAsr}
              onPress={async () => {
                setCheckingAsr(true);
                try {
                  await refreshDeviceSpeechRecognition();
                } finally {
                  setCheckingAsr(false);
                }
              }}
            />
          </View>
          <View style={styles.btnCol}>
            <Button
              label={tr('Android Voice Settings', 'Android आवाज सेटिंग्ज')}
              icon={Settings}
              variant="secondary"
              onPress={() => openSystemVoiceSettings()}
            />
          </View>
        </View>
      </Screen>
    </View>
  );
};

const styles = StyleSheet.create({
  flex: { flex: 1 },
  flexMin: { flex: 1, minWidth: 0 },
  cardHeader: { flexDirection: 'row', alignItems: 'center', gap: space.sm, marginBottom: space.xs, flexWrap: 'wrap' },
  metaGrid: { flexDirection: 'row', justifyContent: 'space-between', flexWrap: 'wrap', gap: space.sm, marginBottom: space.sm },
  checkingBox: {
    padding: space.sm,
    borderRadius: radius.control,
    backgroundColor: color.accentSoft,
    marginBottom: space.sm,
  },
  progressBlock: { gap: 6, marginVertical: space.sm },
  progressLabels: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: space.sm },
  progressTrack: { height: 8, borderRadius: 4, backgroundColor: color.line, overflow: 'hidden' },
  progressFill: { height: '100%', backgroundColor: color.accent, borderRadius: 4 },
  errorBox: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: space.xs,
    padding: space.sm,
    borderRadius: radius.control,
    backgroundColor: color.redSoft,
    marginBottom: space.sm,
  },
  voicesSection: { gap: space.xs, marginVertical: space.xs },
  ttsTip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
    padding: space.sm,
    borderRadius: radius.control,
    backgroundColor: color.amberSoft,
    marginVertical: space.xs,
    minHeight: touch,
  },
  actionRow: { flexDirection: 'row', gap: space.sm, marginTop: space.sm, flexWrap: 'wrap' },
  btnCol: { flex: 1, minWidth: 130 },
  confirmBox: {
    marginTop: space.md,
    padding: space.sm,
    borderRadius: radius.control,
    backgroundColor: color.redSoft,
    gap: space.xs,
  },
  deleteLink: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    minHeight: touch,
    marginTop: space.sm,
  },
});
