/**
 * ग्राम बैठकें — VHSNC / cluster / sector meetings register.
 * No pre-filled sample values; voice dictation for decisions; read-aloud per meeting.
 */
import React, { useState } from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { Users, CalendarDays, MapPin, Package, FileText, Plus, Volume2, CircleCheck } from 'lucide-react-native';
import { useOfflineData } from '../context/OfflineDataContext';
import { useLanguage } from '../context/LanguageContext';
import { AshaMeetingRecord } from '../types/storage';
import { SpeechEngine } from '../voice/speechEngine';
import { getStorageWorkerPhone } from '../storage/OfflineStorageService';
import { formatClinicalDate } from '../services/maternalMath';
import { validateMeetingInput } from '../services/syncValidation';
import {
  AppBar,
  Screen,
  Card,
  Button,
  IconButton,
  Field,
  Sheet,
  StatusPill,
  EmptyState,
  Chips,
  color,
  radius,
  space,
  text,
  touch,
  useTr,
} from '../ui';

type MeetingType = AshaMeetingRecord['meetingType'];

export const AshaMeetingsScreen: React.FC<{ onBack?: () => void }> = ({ onBack }) => {
  const tr = useTr();
  const { meetings, saveMeeting } = useOfflineData();
  const { localeCode, ttsEnabled } = useLanguage();

  const typeLabel = (t: MeetingType) =>
    t === 'VHSNC'
      ? tr('Village Health Committee', 'ग्राम आरोग्य समिती')
      : t === 'ASHA Cluster'
      ? tr('Sector Team Meet', 'विभाग आशा बैठक')
      : t === 'Sector Monthly'
      ? tr('Sector monthly', 'सेक्टर मासिक')
      : tr('Health day plan', 'आरोग्य दिन नियोजन');

  const [open, setOpen] = useState(false);
  const [meetingType, setMeetingType] = useState<MeetingType>('VHSNC');
  const [meetingDate, setMeetingDate] = useState(formatClinicalDate(new Date()));
  const [venue, setVenue] = useState('');
  const [attendeesCount, setAttendeesCount] = useState('');
  const [materialsAvailable, setMaterialsAvailable] = useState('');
  const [decisionsTaken, setDecisionsTaken] = useState('');
  const [speakingId, setSpeakingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const resetForm = () => {
    setMeetingType('VHSNC');
    setMeetingDate(formatClinicalDate(new Date()));
    setVenue('');
    setAttendeesCount('');
    setMaterialsAvailable('');
    setDecisionsTaken('');
    setError(null);
  };

  const handleSave = async () => {
    const err = validateMeetingInput(
      { meetingDate, attendeesCount, venue, decisionsTaken },
      tr
    );
    if (err) {
      setError(err);
      return;
    }
    try {
      await saveMeeting({
        meetingType,
        meetingDate: meetingDate.trim(),
        venue: venue.trim(),
        attendeesCount: Number(attendeesCount) || 0,
        materialsAvailable: materialsAvailable.trim(),
        discussionPoints: '',
        decisionsTaken: decisionsTaken.trim(),
        ashaWorkerPhone: getStorageWorkerPhone(),
      });
      resetForm();
      setOpen(false);
    } catch (e: any) {
      setError(e?.message || tr('Could not save meeting. Please check entries.', 'बैठक जतन करता आली नाही. कृपया माहिती तपासा.'));
    }
  };

  const speakMeeting = (m: AshaMeetingRecord) => {
    if (speakingId === m.id) {
      SpeechEngine.stop();
      setSpeakingId(null);
      return;
    }
    if (!ttsEnabled) return;
    const spoken = tr(
      `Meeting: ${typeLabel(m.meetingType)}. Date ${m.meetingDate}, venue ${m.venue}. ${m.attendeesCount} members present. Decisions: ${m.decisionsTaken}.`,
      `बैठक: ${typeLabel(m.meetingType)}. तारीख ${m.meetingDate}, स्थळ ${m.venue}. ${m.attendeesCount} सदस्य उपस्थित. निर्णय: ${m.decisionsTaken}.`
    );
    SpeechEngine.speak(spoken, localeCode, 0.9, () => setSpeakingId(m.id), () => setSpeakingId(null));
  };

  return (
    <View style={styles.flex}>
      {onBack ? <AppBar title={tr('Village meetings', 'ग्राम बैठका')} onBack={onBack} backLabel={tr('Back', 'मागे')} /> : null}
      <Screen>
        <Button label={tr('New meeting', 'नवीन बैठक')} icon={Plus} onPress={() => setOpen(true)} />

        {meetings.length === 0 ? (
          <EmptyState icon={Users} tone="accent" title={tr('No meetings yet', 'अजून बैठक नाही')} />
        ) : (
          meetings.map((m) => {
            const speaking = speakingId === m.id;
            return (
              <Card key={m.id}>
                <View style={styles.head}>
                  <View style={styles.flex}>
                    <Text style={text.heading} numberOfLines={1}>
                      {typeLabel(m.meetingType)}
                    </Text>
                    <View style={styles.meta}>
                      <CalendarDays size={15} color={color.muted} strokeWidth={2} />
                      <Text style={text.caption}>{m.meetingDate}</Text>
                      <MapPin size={15} color={color.muted} strokeWidth={2} />
                      <Text style={[text.caption, styles.flex]} numberOfLines={1}>
                        {m.venue}
                      </Text>
                    </View>
                  </View>
                  <IconButton
                    icon={Volume2}
                    tone={speaking ? 'green' : 'accent'}
                    filled={speaking}
                    label={tr('Listen', 'ऐका')}
                    onPress={() => speakMeeting(m)}
                  />
                </View>
                <View style={styles.pills}>
                  <StatusPill tone="green" icon={Users} label={`${m.attendeesCount} ${tr('Present', 'उपस्थित')}`} />
                </View>
                {m.materialsAvailable ? (
                  <View style={styles.meta}>
                    <Package size={16} color={color.muted} strokeWidth={2} />
                    <Text style={[text.caption, styles.flex]}>{m.materialsAvailable}</Text>
                  </View>
                ) : null}
                {m.decisionsTaken ? (
                  <View style={styles.meta}>
                    <FileText size={16} color={color.muted} strokeWidth={2} />
                    <Text style={[text.body, styles.flex]}>{m.decisionsTaken}</Text>
                  </View>
                ) : null}
              </Card>
            );
          })
        )}
      </Screen>

      <Sheet visible={open} onClose={() => setOpen(false)} title={tr('New meeting', 'नवीन बैठक')} closeLabel={tr('Close', 'बंद करा')}>
        <View style={styles.form}>
          <Text style={text.label}>{tr('Meeting type', 'बैठकीचा प्रकार')}</Text>
          <Chips
            value={meetingType}
            onChange={setMeetingType}
            options={(['VHSNC', 'ASHA Cluster', 'Sector Monthly', 'VHND Planning'] as MeetingType[]).map((k) => ({
              key: k,
              label: typeLabel(k),
            }))}
          />
          <View style={styles.row2}>
            <View style={styles.flex}>
              <Field label={tr('Date', 'तारीख')} value={meetingDate} onChangeText={(v) => { setMeetingDate(v); setError(null); }} keyboardType="numbers-and-punctuation" />
            </View>
            <View style={styles.flex}>
              <Field label={tr('Present', 'उपस्थित')} voice="number" value={attendeesCount} onChangeText={(v) => { setAttendeesCount(v.replace(/[^0-9]/g, '')); setError(null); }} keyboardType="numeric" />
            </View>
          </View>
          <Field label={tr('Venue', 'स्थळ')} voice="text" value={venue} onChangeText={(v) => { setVenue(v); setError(null); }} />
          <Field label={tr('Kit supplies', 'किट साहित्य')} voice="text" value={materialsAvailable} onChangeText={setMaterialsAvailable} />
          <Field label={tr('Decisions', 'निर्णय')} value={decisionsTaken} onChangeText={(v) => { setDecisionsTaken(v); setError(null); }} multiline voice="long" />
          {error ? (
            <Card tone="red">
              <Text style={[text.label, { color: color.redText }]}>{error}</Text>
            </Card>
          ) : null}
          <Button label={tr('Save', 'जतन करा')} icon={CircleCheck} onPress={handleSave} />
        </View>
      </Sheet>
    </View>
  );
};

const styles = StyleSheet.create({
  flex: { flex: 1 },
  head: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  meta: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: space.sm, flexWrap: 'wrap' },
  pills: { flexDirection: 'row', gap: space.sm, marginTop: space.sm },
  form: { gap: space.md },
  row2: { flexDirection: 'row', gap: space.md },
  labelRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  mic: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: touch,
    paddingHorizontal: space.md,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: color.accentLine,
    backgroundColor: color.accentSoft,
  },
  micActive: { backgroundColor: color.red, borderColor: color.red },
  micText: { ...text.label, color: color.accent },
});
