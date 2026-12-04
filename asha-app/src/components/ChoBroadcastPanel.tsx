/**
 * CHO → sector workers: compose an NHM broadcast OR Initiative/Campaign with
 * start/end dates, target buildings (multi-select), assigned ASHAs (multi-select),
 * and optional voice-note recording + preview before dispatch.
 */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, Pressable } from 'react-native';
import {
  Megaphone,
  Send,
  Eye,
  CircleCheck,
  Undo2,
  AlertTriangle,
  CalendarClock,
  Building2,
  Users,
  Mic,
  Square,
  Play,
  RotateCcw,
  Trash2,
} from 'lucide-react-native';
import {
  BroadcastApi,
  BroadcastAudience,
  BroadcastPriority,
  InitiativeType,
  SectorBuilding,
  SentBroadcast,
} from '../api/broadcastApi';
import { ChoSectorWorker, SyncApi } from '../api/syncApi';
import {
  isAudioRecordingSupported,
  playAudioUri,
  RecordedClip,
  startAudioRecording,
  stopAudioPlayback,
  stopAudioRecording,
} from '../voice/audioRecorder';
import { Card, Button, Field, Segmented, Chips, Sheet, StatusPill, SectionTitle, color, radius, space, text, useTr } from '../ui';

const isoInDays = (days: number) => {
  const d = new Date(Date.now() + days * 86400000);
  const p = (n: number) => (n < 10 ? `0${n}` : String(n));
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};
const formatDue = (iso?: string | null) => {
  if (!iso) return null;
  const [y, m, d] = String(iso).slice(0, 10).split('-');
  return y && m && d ? `${d}/${m}/${y}` : null;
};

const dayDiffInclusive = (start?: string, end?: string): number | null => {
  if (!start || !end || !/^\d{4}-\d{2}-\d{2}$/.test(start) || !/^\d{4}-\d{2}-\d{2}$/.test(end)) return null;
  const ms = new Date(`${end}T00:00:00Z`).getTime() - new Date(`${start}T00:00:00Z`).getTime();
  return Math.round(ms / 86400000) + 1;
};

type DueChoice = 'none' | '0' | '3' | '7';
type ModeChoice = 'BROADCAST' | 'INITIATIVE';

export const ChoBroadcastPanel: React.FC = () => {
  const tr = useTr();
  const [sent, setSent] = useState<SentBroadcast[]>([]);
  const [loadFailed, setLoadFailed] = useState(false);
  const [composeOpen, setComposeOpen] = useState(false);

  const [mode, setMode] = useState<ModeChoice>('INITIATIVE');
  const [initiativeKind, setInitiativeKind] = useState<InitiativeType>('INITIATIVE');
  const [title, setTitle] = useState('');
  const [message, setMessage] = useState('');
  const [priority, setPriority] = useState<BroadcastPriority>('NORMAL');
  const [audience, setAudience] = useState<BroadcastAudience>('ASHA');
  const [due, setDue] = useState<DueChoice>('3');
  const [startDate, setStartDate] = useState(isoInDays(0));
  const [endDate, setEndDate] = useState(isoInDays(3));

  const [buildings, setBuildings] = useState<SectorBuilding[]>([]);
  const [buildingSearch, setBuildingSearch] = useState('');
  const [selectedBuildings, setSelectedBuildings] = useState<string[]>([]);

  const [sectorAshas, setSectorAshas] = useState<ChoSectorWorker[]>([]);
  const [selectedAshas, setSelectedAshas] = useState<string[]>([]);

  const [isRecording, setIsRecording] = useState(false);
  const [clip, setClip] = useState<RecordedClip | null>(null);
  const [previewPlaying, setPreviewPlaying] = useState(false);
  const [sending, setSending] = useState(false);
  const [status, setStatus] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [withdrawTarget, setWithdrawTarget] = useState<SentBroadcast | null>(null);

  const load = useCallback(async () => {
    try {
      setSent(await BroadcastApi.sent());
      setLoadFailed(false);
    } catch {
      setLoadFailed(true);
    }
  }, []);

  const loadAssignmentData = useCallback(async () => {
    const [bList, wList] = await Promise.all([
      BroadcastApi.getBuildings(),
      SyncApi.getChoSectorWorkers().catch(() => [] as ChoSectorWorker[]),
    ]);
    setBuildings(bList);
    setSectorAshas(wList.filter((w) => (w.role || 'ASHA').toUpperCase() === 'ASHA'));
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const reset = () => {
    stopAudioPlayback().catch(() => {});
    setMode('INITIATIVE');
    setInitiativeKind('INITIATIVE');
    setTitle('');
    setMessage('');
    setPriority('NORMAL');
    setAudience('ASHA');
    setDue('3');
    setStartDate(isoInDays(0));
    setEndDate(isoInDays(3));
    setBuildingSearch('');
    setSelectedBuildings([]);
    setSelectedAshas([]);
    setClip(null);
    setIsRecording(false);
    setPreviewPlaying(false);
    setStatus(null);
  };

  const toggleBuilding = (name: string) => {
    setSelectedBuildings((prev) => (prev.includes(name) ? prev.filter((x) => x !== name) : [...prev, name]));
  };

  const toggleAsha = (phone: string) => {
    const d10 = phone.replace(/[^0-9]/g, '').slice(-10);
    setSelectedAshas((prev) => (prev.includes(d10) ? prev.filter((x) => x !== d10) : [...prev, d10]));
  };

  const filteredBuildings = useMemo(() => {
    const q = buildingSearch.trim().toLowerCase();
    return q ? buildings.filter((b) => b.buildingName.toLowerCase().includes(q)) : buildings;
  }, [buildings, buildingSearch]);

  const spanDays = useMemo(() => dayDiffInclusive(startDate.trim(), endDate.trim()), [startDate, endDate]);

  const handleToggleRecord = async () => {
    if (isRecording) {
      const recorded = await stopAudioRecording();
      setIsRecording(false);
      if (recorded) setClip(recorded);
      return;
    }
    const res = await startAudioRecording();
    if (!res.ok) {
      setStatus({
        type: 'error',
        text:
          res.reason === 'PERMISSION_DENIED'
            ? tr('माइक की अनुमति दें', 'माइक परवानगी द्या', 'Allow mic permission')
            : tr('इस डिवाइस पर ऑडियो रिकॉर्डिंग उपलब्ध नहीं है', 'या डिव्हाइसवर ऑडिओ रेकॉर्डिंग उपलब्ध नाही', 'Audio recording unavailable on this build'),
      });
      return;
    }
    setStatus(null);
    setClip(null);
    setIsRecording(true);
  };

  const handlePreview = async () => {
    if (!clip?.previewUri) return;
    if (previewPlaying) {
      await stopAudioPlayback();
      setPreviewPlaying(false);
      return;
    }
    setPreviewPlaying(true);
    const ok = await playAudioUri(clip.previewUri, () => setPreviewPlaying(false));
    if (!ok) setPreviewPlaying(false);
  };

  const errorText = (code?: string) =>
    code === 'OFFLINE'
      ? tr('नेटवर्क नहीं है — इंटरनेट चाहिए', 'नेटवर्क नाही — इंटरनेट लागेल', 'No network — internet needed')
      : code === 'INVALID_DATE_RANGE'
      ? tr('अंतिम तिथि शुरू तिथि के बाद होनी चाहिए', 'अंतिम तारीख सुरुवातीच्या तारखेनंतर असावी', 'End date must be on or after start date')
      : code === 'WORKER_OUTSIDE_SECTOR'
      ? tr('चुनी गई आशा आपके सेक्टर की नहीं है', 'निवडलेली आशा तुमच्या सेक्टरमधील नाही', 'Selected ASHA is outside your sector')
      : code === 'NO_SECTOR'
      ? tr('आपके सेक्टर में अभी कोई कार्यकर्ता नहीं है', 'तुमच्या सेक्टरमध्ये अद्याप कार्यकर्ता नाही', 'No workers in your sector yet')
      : code === 'TOO_LONG'
      ? tr('संदेश बहुत लंबा है', 'संदेश खूप मोठा आहे', 'Message is too long')
      : tr('संदेश नहीं भेजा जा सका', 'संदेश पाठवता आला नाही', 'Message could not be sent');

  const handleSend = async () => {
    if (!title.trim() || !message.trim()) {
      setStatus({ type: 'error', text: tr('नाम और निर्देश भरें', 'नाव व सूचना भरा', 'Enter name and instructions') });
      return;
    }
    if (mode === 'INITIATIVE') {
      if (spanDays === null || spanDays <= 0) {
        setStatus({ type: 'error', text: errorText('INVALID_DATE_RANGE') });
        return;
      }
    }
    setSending(true);
    setStatus(null);

    const payload =
      mode === 'INITIATIVE'
        ? {
            title: title.trim(),
            message: message.trim(),
            priority,
            audience: 'ASHA' as BroadcastAudience,
            initiativeType: initiativeKind,
            startDate: startDate.trim(),
            endDate: endDate.trim(),
            dueDate: endDate.trim(),
            targetBuildings: selectedBuildings,
            assignedAshas: selectedAshas,
          }
        : {
            title: title.trim(),
            message: message.trim(),
            priority,
            audience,
            initiativeType: 'BROADCAST' as InitiativeType,
            dueDate: due === 'none' ? null : isoInDays(Number(due)),
            targetBuildings: selectedBuildings,
            assignedAshas: selectedAshas,
          };

    const res = await BroadcastApi.send(payload);
    if (res.ok && res.id && clip) {
      const audioRes = await BroadcastApi.uploadAudio(res.id, {
        base64Audio: clip.base64Audio,
        contentType: clip.contentType,
        durationSec: clip.durationSec,
      });
      if (!audioRes.ok) {
        setSending(false);
        setStatus({ type: 'success', text: tr('अभियान भेजा गया (ऑडियो अपलोड विफल रहा)', 'मोहीम पाठवली (ऑडिओ अपलोड झाले नाही)', 'Saved (audio upload failed)') });
        load();
        return;
      }
    }

    setSending(false);
    if (res.ok) {
      setStatus({ type: 'success', text: tr('आवंटन और संदेश भेज दिया गया', 'वाटप व संदेश पाठवला', 'Allotted and sent') });
      load();
      setTimeout(() => {
        setComposeOpen(false);
        reset();
      }, 1000);
    } else {
      setStatus({ type: 'error', text: errorText(res.error) });
    }
  };

  const confirmWithdraw = async () => {
    if (!withdrawTarget) return;
    const ok = await BroadcastApi.withdraw(withdrawTarget.id);
    setWithdrawTarget(null);
    if (ok) load();
  };

  const audienceLabel = (b: SentBroadcast) => {
    if (b.assignedAshas && b.assignedAshas.length > 0) {
      return `${b.assignedAshas.length} ${tr('आशा नामित', 'आशा नियुक्त', 'ASHAs assigned')}`;
    }
    return b.audience === 'ASHA' ? tr('सभी आशा', 'सर्व आशा', 'All ASHAs') : b.audience === 'ANM' ? tr('सभी एएनएम', 'सर्व एएनएम', 'All ANMs') : tr('सभी कार्यकर्ता', 'सर्व कार्यकर्ते', 'All workers');
  };

  return (
    <View style={styles.wrap}>
      <SectionTitle label={tr('अभियान व कार्य आवंटन', 'मोहीम व काम वाटप', 'Initiatives & allotment')} count={sent.length} />
      <Button
        label={tr('नया अभियान / कार्य आवंटन', 'नवीन मोहीम / काम वाटप', 'New allotment')}
        icon={Megaphone}
        variant="secondary"
        onPress={() => {
          reset();
          loadAssignmentData();
          setComposeOpen(true);
        }}
      />

      {loadFailed ? (
        <Text style={text.caption}>{tr('भेजे गए संदेश अभी लोड नहीं हुए', 'पाठवलेले संदेश लोड झाले नाहीत', 'Sent items not loaded yet')}</Text>
      ) : null}

      {sent.slice(0, 6).map((b) => (
        <Card key={b.id} tone={b.priority === 'URGENT' ? 'red' : undefined}>
          <View style={styles.head}>
            <Text style={[text.heading, styles.flex]} numberOfLines={2}>
              {b.title}
            </Text>
            {b.initiativeType && b.initiativeType !== 'BROADCAST' ? (
              <StatusPill tone="accent" label={b.initiativeType === 'DRIVE' ? tr('ड्राइव', 'ड्राईव्ह', 'Drive') : tr('अभियान', 'मोहीम', 'Campaign')} />
            ) : null}
            {b.priority === 'URGENT' ? <StatusPill tone="red" icon={AlertTriangle} label={tr('तत्काल', 'तातडीचे', 'Urgent')} /> : null}
          </View>
          <Text style={text.caption}>
            {audienceLabel(b)}
            {formatDue(b.startDate) && formatDue(b.endDate)
              ? ` · ${formatDue(b.startDate)} – ${formatDue(b.endDate)}`
              : formatDue(b.dueDate)
              ? ` · ${tr('अंतिम तिथि', 'अंतिम तारीख', 'Due')} ${formatDue(b.dueDate)}`
              : ''}
          </Text>
          {b.targetBuildings && b.targetBuildings.length > 0 ? (
            <View style={styles.pillWrap}>
              {b.targetBuildings.slice(0, 4).map((bld) => (
                <StatusPill key={bld} tone="neutral" icon={Building2} label={bld} />
              ))}
              {b.targetBuildings.length > 4 ? (
                <StatusPill tone="neutral" label={`+${b.targetBuildings.length - 4}`} />
              ) : null}
            </View>
          ) : null}
          <Text style={[text.body, styles.message]} numberOfLines={3}>
            {b.message}
          </Text>
          <View style={styles.statsRow}>
            <StatusPill tone="neutral" icon={Eye} label={`${b.readCount} ${tr('पढ़ा', 'वाचले', 'read')}`} />
            <StatusPill tone="green" icon={CircleCheck} label={`${b.doneCount} ${tr('पूर्ण', 'पूर्ण', 'done')}`} />
            {b.hasVoiceNote ? (
              <StatusPill tone="accent" icon={Mic} label={`${b.audioDurationSec || 0}s ${tr('ऑडियो', 'ऑडिओ', 'audio')}`} />
            ) : null}
            <View style={styles.flex} />
            <Button label={tr('वापस लें', 'मागे घ्या', 'Withdraw')} icon={Undo2} variant="ghost" onPress={() => setWithdrawTarget(b)} />
          </View>
        </Card>
      ))}

      {/* Compose Initiative / Broadcast */}
      <Sheet visible={composeOpen} onClose={() => { stopAudioPlayback().catch(() => {}); setComposeOpen(false); }} title={tr('नया कार्य आवंटन', 'नवीन काम वाटप', 'New allotment')} closeLabel={tr('बंद करें', 'बंद करा', 'Close')}>
        <ScrollView contentContainerStyle={styles.sheetBody} keyboardShouldPersistTaps="handled">
          {status ? (
            <Card tone={status.type === 'success' ? 'green' : 'red'}>
              <Text style={[text.body, { color: status.type === 'success' ? color.greenText : color.redText }]}>{status.text}</Text>
            </Card>
          ) : null}

          <Segmented
            value={mode}
            onChange={(m: ModeChoice) => setMode(m)}
            options={[
              { key: 'INITIATIVE', label: tr('अभियान / आवंटन', 'मोहीम / वाटप', 'Initiative') },
              { key: 'BROADCAST', label: tr('सामान्य संदेश', 'सामान्य संदेश', 'Broadcast') },
            ]}
          />

          {mode === 'INITIATIVE' ? (
            <Chips
              value={initiativeKind}
              onChange={setInitiativeKind}
              options={[
                { key: 'INITIATIVE', label: tr('अभियान', 'मोहीम', 'Initiative'), tone: 'accent' },
                { key: 'CAMPAIGN', label: tr('विशेष कैंप', 'विशेष कॅम्प', 'Campaign'), tone: 'accent' },
                { key: 'DRIVE', label: tr('डेंगू / पोलियो ड्राइव', 'डेंग्यू / पोलिओ ड्राईव्ह', 'Drive'), tone: 'accent' },
              ]}
            />
          ) : null}

          <Field
            label={mode === 'INITIATIVE' ? tr('अभियान का नाम', 'मोहिमेचे नाव', 'Initiative name') : tr('विषय', 'विषय', 'Subject')}
            value={title}
            onChangeText={setTitle}
            maxLength={120}
            voice="text"
            placeholder={tr('जैसे: डेंगू लार्वा जांच अभियान', 'उदा. डेंग्यू अळी तपासणी मोहीम', 'e.g. Dengue Larva Drive')}
          />
          <Field
            label={tr('निर्देश — क्या जांच करनी है', 'सूचना — काय तपासायचे', 'Instructions — what to check')}
            value={message}
            onChangeText={setMessage}
            maxLength={2000}
            multiline
            voice="long"
            helper={tr('बोलकर लिखें या नीचे ऑडियो रिकॉर्ड करें', 'बोलून लिहा किंवा खाली आवाज रेकॉर्ड करा', 'Dictate text or record voice note below')}
          />

          {mode === 'INITIATIVE' ? (
            <View style={styles.dateBox}>
              <View style={styles.rowGap}>
                <View style={styles.flex}>
                  <Field label={tr('शुरू तिथि', 'सुरुवात तारीख', 'Start date')} value={startDate} onChangeText={setStartDate} placeholder="YYYY-MM-DD" />
                </View>
                <View style={styles.flex}>
                  <Field label={tr('अंतिम तिथि', 'अंतिम तारीख', 'End date')} value={endDate} onChangeText={setEndDate} placeholder="YYYY-MM-DD" />
                </View>
              </View>
              <View style={styles.statsRow}>
                <CalendarClock size={16} color={spanDays && spanDays > 0 ? color.green : color.red} strokeWidth={2} />
                <Text style={[text.caption, { color: spanDays && spanDays > 0 ? color.greenText : color.redText }]}>
                  {spanDays && spanDays > 0
                    ? `${spanDays} ${tr('दिन की अवधि', 'दिवसांचा कालावधी', spanDays === 1 ? 'day duration' : 'days duration')}`
                    : tr('सही तिथि सीमा चुनें', 'योग्य तारीख निवडा', 'Valid date range required')}
                </Text>
              </View>
            </View>
          ) : (
            <>
              <Text style={text.label}>{tr('किसे भेजें', 'कोणाला पाठवायचे', 'Send to')}</Text>
              <Segmented
                value={audience}
                onChange={setAudience}
                options={[
                  { key: 'ASHA', label: tr('आशा', 'आशा', 'ASHA') },
                  { key: 'ANM', label: tr('एएनएम', 'एएनएम', 'ANM') },
                  { key: 'ALL', label: tr('सभी', 'सर्व', 'All') },
                ]}
              />
              <Chips
                value={due}
                onChange={(v: DueChoice) => setDue(v)}
                options={[
                  { key: '0', label: tr('आज', 'आज', 'Today') },
                  { key: '3', label: tr('3 दिन', '3 दिवस', '3 days') },
                  { key: '7', label: tr('7 दिन', '7 दिवस', '7 days') },
                  { key: 'none', label: tr('कोई तिथि नहीं', 'तारीख नाही', 'No date') },
                ]}
              />
            </>
          )}

          {/* Building Multi-select */}
          <View style={styles.sectionBox}>
            <View style={styles.dueLabel}>
              <Building2 size={18} color={color.accent} strokeWidth={2} />
              <Text style={text.label}>
                {tr('लक्षित इमारतें चुनें', 'लक्ष्य इमारती निवडा', 'Target buildings')} ({selectedBuildings.length})
              </Text>
            </View>
            {buildings.length > 0 ? (
              <>
                <Field
                  label={tr('इमारत खोजें', 'इमारत शोधा', 'Search building')}
                  value={buildingSearch}
                  onChangeText={setBuildingSearch}
                  placeholder={tr('नाम टाइप करें…', 'नाव टाइप करा…', 'Type building name…')}
                />
                <View style={styles.pillWrap}>
                  {filteredBuildings.map((b) => {
                    const active = selectedBuildings.includes(b.buildingName);
                    return (
                      <Pressable
                        key={b.buildingName}
                        onPress={() => toggleBuilding(b.buildingName)}
                        style={[styles.selectChip, active && styles.selectChipActive]}
                      >
                        <Text style={[styles.selectChipText, active && styles.selectChipTextActive]}>
                          {b.buildingName} · {b.totalFlats}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              </>
            ) : (
              <Text style={text.caption}>
                {tr('सेक्टर में शहरी इमारत डेटा अभी उपलब्ध नहीं है', 'सेक्टरमध्ये अद्याप इमारत डेटा नाही', 'No urban building records in sector yet')}
              </Text>
            )}
          </View>

          {/* ASHA Multi-select */}
          <View style={styles.sectionBox}>
            <View style={styles.dueLabel}>
              <Users size={18} color={color.accent} strokeWidth={2} />
              <Text style={text.label}>
                {tr('आशा कार्यकर्ता चुनें', 'आशा कार्यकर्त्या निवडा', 'Assign ASHAs')} (
                {selectedAshas.length === 0 ? tr('सभी', 'सर्व', 'All') : selectedAshas.length})
              </Text>
            </View>
            <View style={styles.pillWrap}>
              {sectorAshas.map((w) => {
                const d10 = w.phone.replace(/[^0-9]/g, '').slice(-10);
                const active = selectedAshas.includes(d10);
                return (
                  <Pressable
                    key={w.phone}
                    onPress={() => toggleAsha(w.phone)}
                    style={[styles.selectChip, active && styles.selectChipActive]}
                  >
                    <Text style={[styles.selectChipText, active && styles.selectChipTextActive]}>{w.name}</Text>
                  </Pressable>
                );
              })}
            </View>
          </View>

          {/* Optional Audio Voice Note */}
          <Card>
            <Text style={text.label}>{tr('आवाज़ निर्देश (वैकल्पिक)', 'आवाज सूचना (ऐच्छिक)', 'Voice instruction')}</Text>
            {!isAudioRecordingSupported() ? (
              <Text style={text.caption}>
                {tr('वेब/समर्थित डिवाइस पर ऑडियो रिकॉर्ड करें; आशा ऐप में TTS उपलब्ध रहेगा।', 'वेब/समर्थित डिव्हाइसवर ऑडिओ रेकॉर्ड करा; आशा अॅपमध्ये TTS राहील.', 'Record audio on supported browser/device; TTS remains available.')}
              </Text>
            ) : clip ? (
              <View style={styles.rowGap}>
                <StatusPill tone="green" icon={Mic} label={`${clip.durationSec}s`} />
                <View style={styles.flex}>
                  <Button
                    label={previewPlaying ? tr('रोकें', 'थांबवा', 'Stop') : tr('सुनें', 'ऐका', 'Preview')}
                    icon={previewPlaying ? Square : Play}
                    variant="secondary"
                    onPress={handlePreview}
                  />
                </View>
                <Button label={tr('हटाएं', 'काढा', 'Clear')} icon={Trash2} variant="ghost" onPress={() => { stopAudioPlayback().catch(() => {}); setClip(null); }} />
              </View>
            ) : (
              <Button
                label={isRecording ? tr('रिकॉर्डिंग रोकें', 'रेकॉर्डिंग थांबवा', 'Stop recording') : tr('आवाज़ रिकॉर्ड करें', 'आवाज रेकॉर्ड करा', 'Record voice')}
                icon={isRecording ? Square : Mic}
                variant={isRecording ? 'danger' : 'secondary'}
                onPress={handleToggleRecord}
              />
            )}
            {clip ? (
              <Button
                label={tr('दोबारा रिकॉर्ड करें', 'पुन्हा रेकॉर्ड करा', 'Re-record')}
                icon={RotateCcw}
                variant="ghost"
                onPress={handleToggleRecord}
              />
            ) : null}
          </Card>

          <Text style={text.caption}>{tr('प्राथमिकता', 'प्राधान्य', 'Priority')}</Text>
          <Chips
            value={priority}
            onChange={setPriority}
            options={[
              { key: 'NORMAL', label: tr('सामान्य', 'सामान्य', 'Normal'), tone: 'accent' },
              { key: 'URGENT', label: tr('तत्काल', 'तातडीचे', 'Urgent'), tone: 'red' },
            ]}
          />
          <Button label={tr('आवंटन भेजें', 'वाटप पाठवा', 'Send allotment')} icon={Send} loading={sending} onPress={handleSend} />
        </ScrollView>
      </Sheet>

      {/* Withdraw confirmation */}
      <Sheet visible={!!withdrawTarget} onClose={() => setWithdrawTarget(null)} title={tr('वापस लें?', 'मागे घ्यायचे?', 'Withdraw?')} closeLabel={tr('बंद करें', 'बंद करा', 'Close')}>
        <View style={styles.sheetBody}>
          <Text style={text.body}>{withdrawTarget?.title}</Text>
          <Text style={text.caption}>{tr('कार्यकर्ताओं के फ़ोन से यह संदेश हट जाएगा।', 'कार्यकर्त्यांच्या फोनवरून हा संदेश काढला जाईल.', 'This allotment will be removed from workers\' phones.')}</Text>
          <Button label={tr('हाँ, वापस लें', 'होय, मागे घ्या', 'Yes, withdraw')} icon={Undo2} variant="danger" onPress={confirmWithdraw} />
          <Button label={tr('रद्द करें', 'रद्द करा', 'Cancel')} variant="secondary" onPress={() => setWithdrawTarget(null)} />
        </View>
      </Sheet>
    </View>
  );
};

const styles = StyleSheet.create({
  wrap: { gap: space.md },
  flex: { flex: 1 },
  head: { flexDirection: 'row', alignItems: 'center', gap: space.sm, flexWrap: 'wrap' },
  message: { marginTop: space.sm },
  statsRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm, marginTop: space.sm, flexWrap: 'wrap' },
  sheetBody: { gap: space.md, paddingBottom: space.xl },
  dueLabel: { flexDirection: 'row', alignItems: 'center', gap: space.xs },
  rowGap: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  dateBox: { gap: space.xs },
  sectionBox: { gap: space.sm },
  pillWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: space.xs, marginTop: space.xs },
  selectChip: {
    paddingHorizontal: space.sm,
    paddingVertical: space.xs,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: color.line,
    backgroundColor: color.surface,
  },
  selectChipActive: {
    borderColor: color.accent,
    backgroundColor: color.accentSoft,
  },
  selectChipText: { ...text.caption, color: color.ink, fontWeight: '600' },
  selectChipTextActive: { color: color.accent },
});
