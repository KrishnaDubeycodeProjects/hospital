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
            ? tr('Allow mic permission', 'माइक परवानगी द्या')
            : tr('Audio recording unavailable on this build', 'या डिव्हाइसवर ऑडिओ रेकॉर्डिंग उपलब्ध नाही'),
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
      ? tr('No network — internet needed', 'नेटवर्क नाही — इंटरनेट लागेल')
      : code === 'INVALID_DATE_RANGE'
      ? tr('End date must be on or after start date', 'अंतिम तारीख सुरुवातीच्या तारखेनंतर असावी')
      : code === 'WORKER_OUTSIDE_SECTOR'
      ? tr('Selected ASHA is outside your sector', 'निवडलेली आशा तुमच्या सेक्टरमधील नाही')
      : code === 'NO_SECTOR'
      ? tr('No workers in your sector yet', 'तुमच्या सेक्टरमध्ये अद्याप कार्यकर्ता नाही')
      : code === 'TOO_LONG'
      ? tr('Message is too long', 'संदेश खूप मोठा आहे')
      : tr('Message could not be sent', 'संदेश पाठवता आला नाही');

  const handleSend = async () => {
    if (!title.trim() || !message.trim()) {
      setStatus({ type: 'error', text: tr('Enter name and instructions', 'नाव व सूचना भरा') });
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
        setStatus({ type: 'success', text: tr('Saved (audio upload failed)', 'मोहीम पाठवली (ऑडिओ अपलोड झाले नाही)') });
        load();
        return;
      }
    }

    setSending(false);
    if (res.ok) {
      setStatus({ type: 'success', text: tr('Allotted and sent', 'वाटप व संदेश पाठवला') });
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
      return `${b.assignedAshas.length} ${tr('ASHAs assigned', 'आशा नियुक्त')}`;
    }
    return b.audience === 'ASHA' ? tr('All ASHAs', 'सर्व आशा') : b.audience === 'ANM' ? tr('All ANMs', 'सर्व एएनएम') : tr('All workers', 'सर्व कार्यकर्ते');
  };

  return (
    <View style={styles.wrap}>
      <SectionTitle label={tr('Initiatives & allotment', 'मोहीम व काम वाटप')} count={sent.length} />
      <Button
        label={tr('New allotment', 'नवीन मोहीम / काम वाटप')}
        icon={Megaphone}
        variant="secondary"
        onPress={() => {
          reset();
          loadAssignmentData();
          setComposeOpen(true);
        }}
      />

      {loadFailed ? (
        <Text style={text.caption}>{tr('Sent items not loaded yet', 'पाठवलेले संदेश लोड झाले नाहीत')}</Text>
      ) : null}

      {sent.slice(0, 6).map((b) => (
        <Card key={b.id} tone={b.priority === 'URGENT' ? 'red' : undefined}>
          <View style={styles.head}>
            <Text style={[text.heading, styles.flex]} numberOfLines={2}>
              {b.title}
            </Text>
            {b.initiativeType && b.initiativeType !== 'BROADCAST' ? (
              <StatusPill tone="accent" label={b.initiativeType === 'DRIVE' ? tr('Drive', 'ड्राईव्ह') : tr('Campaign', 'मोहीम')} />
            ) : null}
            {b.priority === 'URGENT' ? <StatusPill tone="red" icon={AlertTriangle} label={tr('Urgent', 'तातडीचे')} /> : null}
          </View>
          <Text style={text.caption}>
            {audienceLabel(b)}
            {formatDue(b.startDate) && formatDue(b.endDate)
              ? ` · ${formatDue(b.startDate)} – ${formatDue(b.endDate)}`
              : formatDue(b.dueDate)
              ? ` · ${tr('Due', 'अंतिम तारीख')} ${formatDue(b.dueDate)}`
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
            <StatusPill tone="neutral" icon={Eye} label={`${b.readCount} ${tr('read', 'वाचले')}`} />
            <StatusPill tone="green" icon={CircleCheck} label={`${b.doneCount} ${tr('done', 'पूर्ण')}`} />
            {b.hasVoiceNote ? (
              <StatusPill tone="accent" icon={Mic} label={`${b.audioDurationSec || 0}s ${tr('audio', 'ऑडिओ')}`} />
            ) : null}
            <View style={styles.flex} />
            <Button label={tr('Withdraw', 'मागे घ्या')} icon={Undo2} variant="ghost" onPress={() => setWithdrawTarget(b)} />
          </View>
        </Card>
      ))}

      {/* Compose Initiative / Broadcast */}
      <Sheet visible={composeOpen} onClose={() => { stopAudioPlayback().catch(() => {}); setComposeOpen(false); }} title={tr('New allotment', 'नवीन काम वाटप')} closeLabel={tr('Close', 'बंद करा')}>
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
              { key: 'INITIATIVE', label: tr('Initiative', 'मोहीम / वाटप') },
              { key: 'BROADCAST', label: tr('Broadcast', 'सामान्य संदेश') },
            ]}
          />

          {mode === 'INITIATIVE' ? (
            <Chips
              value={initiativeKind}
              onChange={setInitiativeKind}
              options={[
                { key: 'INITIATIVE', label: tr('Initiative', 'मोहीम'), tone: 'accent' },
                { key: 'CAMPAIGN', label: tr('Campaign', 'विशेष कॅम्प'), tone: 'accent' },
                { key: 'DRIVE', label: tr('Drive', 'डेंग्यू / पोलिओ ड्राईव्ह'), tone: 'accent' },
              ]}
            />
          ) : null}

          <Field
            label={mode === 'INITIATIVE' ? tr('Initiative name', 'मोहिमेचे नाव') : tr('Subject', 'विषय')}
            value={title}
            onChangeText={setTitle}
            maxLength={120}
            voice="text"
            placeholder={tr('e.g. Dengue Larva Drive', 'उदा. डेंग्यू अळी तपासणी मोहीम')}
          />
          <Field
            label={tr('Instructions — what to check', 'सूचना — काय तपासायचे')}
            value={message}
            onChangeText={setMessage}
            maxLength={2000}
            multiline
            voice="long"
            helper={tr('Dictate text or record voice note below', 'बोलून लिहा किंवा खाली आवाज रेकॉर्ड करा')}
          />

          {mode === 'INITIATIVE' ? (
            <View style={styles.dateBox}>
              <View style={styles.rowGap}>
                <View style={styles.flex}>
                  <Field label={tr('Start date', 'सुरुवात तारीख')} value={startDate} onChangeText={setStartDate} placeholder="YYYY-MM-DD" />
                </View>
                <View style={styles.flex}>
                  <Field label={tr('End date', 'अंतिम तारीख')} value={endDate} onChangeText={setEndDate} placeholder="YYYY-MM-DD" />
                </View>
              </View>
              <View style={styles.statsRow}>
                <CalendarClock size={16} color={spanDays && spanDays > 0 ? color.green : color.red} strokeWidth={2} />
                <Text style={[text.caption, { color: spanDays && spanDays > 0 ? color.greenText : color.redText }]}>
                  {spanDays && spanDays > 0
                    ? `${spanDays} ${tr(spanDays === 1 ? 'day duration' : 'days duration', 'दिवसांचा कालावधी')}`
                    : tr('Valid date range required', 'योग्य तारीख निवडा')}
                </Text>
              </View>
            </View>
          ) : (
            <>
              <Text style={text.label}>{tr('Send to', 'कोणाला पाठवायचे')}</Text>
              <Segmented
                value={audience}
                onChange={setAudience}
                options={[
                  { key: 'ASHA', label: tr('ASHA', 'आशा') },
                  { key: 'ANM', label: tr('ANM', 'एएनएम') },
                  { key: 'ALL', label: tr('All', 'सर्व') },
                ]}
              />
              <Chips
                value={due}
                onChange={(v: DueChoice) => setDue(v)}
                options={[
                  { key: '0', label: tr('Today', 'आज') },
                  { key: '3', label: tr('3 days', '3 दिवस') },
                  { key: '7', label: tr('7 days', '7 दिवस') },
                  { key: 'none', label: tr('No date', 'तारीख नाही') },
                ]}
              />
            </>
          )}

          {/* Building Multi-select */}
          <View style={styles.sectionBox}>
            <View style={styles.dueLabel}>
              <Building2 size={18} color={color.accent} strokeWidth={2} />
              <Text style={text.label}>
                {tr('Target buildings', 'लक्ष्य इमारती निवडा')} ({selectedBuildings.length})
              </Text>
            </View>
            {buildings.length > 0 ? (
              <>
                <Field
                  label={tr('Search building', 'इमारत शोधा')}
                  value={buildingSearch}
                  onChangeText={setBuildingSearch}
                  placeholder={tr('Type building name…', 'नाव टाइप करा…')}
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
                {tr('No urban building records in sector yet', 'सेक्टरमध्ये अद्याप इमारत डेटा नाही')}
              </Text>
            )}
          </View>

          {/* ASHA Multi-select */}
          <View style={styles.sectionBox}>
            <View style={styles.dueLabel}>
              <Users size={18} color={color.accent} strokeWidth={2} />
              <Text style={text.label}>
                {tr('Assign ASHAs', 'आशा कार्यकर्त्या निवडा')} (
                {selectedAshas.length === 0 ? tr('All', 'सर्व') : selectedAshas.length})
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
            <Text style={text.label}>{tr('Voice instruction', 'आवाज सूचना (ऐच्छिक)')}</Text>
            {!isAudioRecordingSupported() ? (
              <Text style={text.caption}>
                {tr('Record audio on supported browser/device; TTS remains available.', 'वेब/समर्थित डिव्हाइसवर ऑडिओ रेकॉर्ड करा; आशा अॅपमध्ये TTS राहील.')}
              </Text>
            ) : clip ? (
              <View style={styles.rowGap}>
                <StatusPill tone="green" icon={Mic} label={`${clip.durationSec}s`} />
                <View style={styles.flex}>
                  <Button
                    label={previewPlaying ? tr('Stop', 'थांबवा') : tr('Preview', 'ऐका')}
                    icon={previewPlaying ? Square : Play}
                    variant="secondary"
                    onPress={handlePreview}
                  />
                </View>
                <Button label={tr('Clear', 'काढा')} icon={Trash2} variant="ghost" onPress={() => { stopAudioPlayback().catch(() => {}); setClip(null); }} />
              </View>
            ) : (
              <Button
                label={isRecording ? tr('Stop recording', 'रेकॉर्डिंग थांबवा') : tr('Record voice', 'आवाज रेकॉर्ड करा')}
                icon={isRecording ? Square : Mic}
                variant={isRecording ? 'danger' : 'secondary'}
                onPress={handleToggleRecord}
              />
            )}
            {clip ? (
              <Button
                label={tr('Re-record', 'पुन्हा रेकॉर्ड करा')}
                icon={RotateCcw}
                variant="ghost"
                onPress={handleToggleRecord}
              />
            ) : null}
          </Card>

          <Text style={text.caption}>{tr('Priority', 'प्राधान्य')}</Text>
          <Chips
            value={priority}
            onChange={setPriority}
            options={[
              { key: 'NORMAL', label: tr('Normal', 'सामान्य'), tone: 'accent' },
              { key: 'URGENT', label: tr('Urgent', 'तातडीचे'), tone: 'red' },
            ]}
          />
          <Button label={tr('Send allotment', 'वाटप पाठवा')} icon={Send} loading={sending} onPress={handleSend} />
        </ScrollView>
      </Sheet>

      {/* Withdraw confirmation */}
      <Sheet visible={!!withdrawTarget} onClose={() => setWithdrawTarget(null)} title={tr('Withdraw?', 'मागे घ्यायचे?')} closeLabel={tr('Close', 'बंद करा')}>
        <View style={styles.sheetBody}>
          <Text style={text.body}>{withdrawTarget?.title}</Text>
          <Text style={text.caption}>{tr('This allotment will be removed from workers\' phones.', 'कार्यकर्त्यांच्या फोनवरून हा संदेश काढला जाईल.')}</Text>
          <Button label={tr('Yes, withdraw', 'होय, मागे घ्या')} icon={Undo2} variant="danger" onPress={confirmWithdraw} />
          <Button label={tr('Cancel', 'रद्द करा')} variant="secondary" onPress={() => setWithdrawTarget(null)} />
        </View>
      </Sheet>
    </View>
  );
};

const styles = StyleSheet.create({
  wrap: { gap: space.md },
  flex: { flex: 1, minWidth: 0 },
  head: { flexDirection: 'row', alignItems: 'center', gap: space.sm, flexWrap: 'wrap' },
  message: { marginTop: space.sm },
  statsRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm, marginTop: space.sm, flexWrap: 'wrap' },
  sheetBody: { gap: space.md, paddingBottom: space.xxl },
  dueLabel: { flexDirection: 'row', alignItems: 'center', gap: space.xs },
  rowGap: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  dateBox: { gap: space.xs },
  sectionBox: { gap: space.sm },
  pillWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: space.xs, marginTop: space.xs },
  selectChip: {
    minHeight: 38,
    justifyContent: 'center',
    paddingHorizontal: space.md,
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
