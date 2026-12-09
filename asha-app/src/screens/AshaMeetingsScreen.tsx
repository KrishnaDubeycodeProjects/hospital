/**
 * Meetings & Synchronisation Hub (Section 30):
 *  - Replaces standalone Sync tab with Meetings while retaining full Sync Hub functionality
 *    (manual sync, auto-sync status, pending upload/download info, progress, failures + retry,
 *     last sync timestamp, and ANM QR hand-off).
 *  - Explicit Attendance Action required (GPS location capture never auto-marks ASHA present).
 */
import React, { useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import {
  AlertTriangle,
  CalendarDays,
  CheckCircle2,
  CircleCheck,
  CloudOff,
  FileText,
  MapPin,
  Package,
  Plus,
  QrCode,
  RefreshCw,
  RotateCcw,
  Users,
  Wifi,
} from 'lucide-react-native';
import { SpeakButton } from '../components/SpeakButton';
import { MetricStrip, StackedBarChart } from '../components/VisualCharts';
import { useLanguage } from '../context/LanguageContext';
import { useOfflineData } from '../context/OfflineDataContext';
import { acquireCurrentLocation } from '../services/locationService';
import { formatClinicalDate } from '../services/maternalMath';
import { formatSyncFailureReason, validateMeetingInput } from '../services/syncValidation';
import { getStorageWorkerPhone } from '../storage/OfflineStorageService';
import { AshaMeetingRecord, GeoPointRecord } from '../types/storage';
import {
  AppBar,
  Button,
  Card,
  Chips,
  EmptyState,
  Field,
  IconBadge,
  Screen,
  Segmented,
  Sheet,
  Stat,
  StatusPill,
  color,
  space,
  text,
  useTr,
} from '../ui';

type MeetingType = AshaMeetingRecord['meetingType'];
type MeetingsSubTab = 'meetings' | 'sync';

interface AshaMeetingsScreenProps {
  onBack?: () => void;
  onOpenSendToAnm?: () => void;
}

export const AshaMeetingsScreen: React.FC<AshaMeetingsScreenProps> = ({
  onBack,
  onOpenSendToAnm,
}) => {
  const tr = useTr();
  const { language, localeCode } = useLanguage();
  const {
    meetings,
    saveMeeting,
    isOnline,
    isSyncing,
    outbox,
    pendingSyncCount,
    failedSyncCount,
    lastSyncedAt,
    lastSyncResult,
    triggerSync,
    retryFailedRecords,
  } = useOfflineData();

  const [sectionTab, setSectionTab] = useState<MeetingsSubTab>('meetings');

  // New Meeting / Attendance state
  const [open, setOpen] = useState(false);
  const [meetingType, setMeetingType] = useState<MeetingType>('VHSNC');
  const [meetingDate, setMeetingDate] = useState(formatClinicalDate(new Date()));
  const [venue, setVenue] = useState('');
  const [attendeesCount, setAttendeesCount] = useState('');
  const [materialsAvailable, setMaterialsAvailable] = useState('');
  const [decisionsTaken, setDecisionsTaken] = useState('');
  const [meetingGps, setMeetingGps] = useState<GeoPointRecord | null>(null);
  const [gpsStatusMsg, setGpsStatusMsg] = useState('');
  const [explicitAttendanceConfirmed, setExplicitAttendanceConfirmed] = useState(false);
  const [capturingGps, setCapturingGps] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Sync busy state
  const [syncBusy, setSyncBusy] = useState(false);

  const typeLabel = (t: MeetingType) =>
    t === 'VHSNC'
      ? tr('Village Health Committee', 'ग्राम आरोग्य समिती')
      : t === 'ASHA Cluster'
      ? tr('Sector Team Meet', 'विभाग आशा बैठक')
      : t === 'Sector Monthly'
      ? tr('Sector Monthly', 'सेक्टर मासिक')
      : tr('Health Day Plan', 'आरोग्य दिन नियोजन');

  const resetForm = () => {
    setMeetingType('VHSNC');
    setMeetingDate(formatClinicalDate(new Date()));
    setVenue('');
    setAttendeesCount('');
    setMaterialsAvailable('');
    setDecisionsTaken('');
    setMeetingGps(null);
    setGpsStatusMsg('');
    setExplicitAttendanceConfirmed(false);
    setError(null);
  };

  const handleCaptureMeetingGps = async () => {
    setCapturingGps(true);
    setGpsStatusMsg('');
    try {
      const res = await acquireCurrentLocation({ requireHighAccuracy: false });
      if (res.ok && res.point) {
        setMeetingGps(res.point);
        // Capturing GPS NEVER auto-marks attendance!
        setGpsStatusMsg(
          tr(
            'GPS coordinates recorded. Tap "Mark My Attendance Present" below to confirm attendance.',
            'GPS ठिकाण नोंदवले आहे. हजेरी नोंदवण्यासाठी खालील "माझी उपस्थिती नोंदवा" बटनावर टॅप करा.'
          )
        );
      } else {
        setGpsStatusMsg(res.message || tr('GPS unavailable', 'GPS उपलब्ध नाही'));
      }
    } finally {
      setCapturingGps(false);
    }
  };

  const handleSaveMeeting = async () => {
    const err = validateMeetingInput(
      { meetingDate, attendeesCount, venue, decisionsTaken },
      tr
    );
    if (err) {
      setError(err);
      return;
    }
    if (!explicitAttendanceConfirmed) {
      setError(
        tr(
          'Explicit attendance action required: check "Mark My Attendance Present" before saving.',
          'हजेरी नोंदवणे आवश्यक आहे: जतन करण्यापूर्वी "माझी उपस्थिती नोंदवा" तपासा.'
        )
      );
      return;
    }

    await saveMeeting({
      ashaWorkerPhone: getStorageWorkerPhone(),
      meetingType,
      meetingDate: meetingDate.trim(),
      venue: venue.trim().replace(/\s+/g, ' '),
      attendeesCount: Number(attendeesCount),
      materialsAvailable: materialsAvailable.trim() || '',
      discussionPoints: '',
      decisionsTaken: decisionsTaken.trim(),
      gpsCaptured: meetingGps || undefined,
      location: meetingGps || undefined,
      attendanceMarked: true,
      attendanceMarkedAt: new Date().toISOString(),
      attendanceConfirmed: true,
      attendanceConfirmedAt: new Date().toISOString(),
    });
    resetForm();
    setOpen(false);
  };

  const syncedOutboxCount = outbox.filter((o) => o.status === 'SYNCED').length;
  const failedItems = outbox.filter((o) => o.status === 'FAILED');
  const lastSyncDisplay = lastSyncedAt
    ? new Date(lastSyncedAt).toLocaleString(localeCode, {
        day: '2-digit',
        month: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
      })
    : '—';

  const runSyncAction = async (fn: () => Promise<unknown>) => {
    if (syncBusy) return;
    setSyncBusy(true);
    try {
      await fn();
    } finally {
      setSyncBusy(false);
    }
  };

  const syncTone = failedSyncCount > 0 ? 'red' : pendingSyncCount > 0 ? 'amber' : 'green';
  const allClear = pendingSyncCount === 0 && failedSyncCount === 0;

  return (
    <View style={styles.flex}>
      {onBack ? (
        <AppBar
          title={tr('Meetings & Sync', 'बैठका व सिंक')}
          onBack={onBack}
          backLabel={tr('Back', 'मागे')}
        />
      ) : null}

      <Screen>
        <Segmented
          value={sectionTab}
          onChange={setSectionTab}
          options={[
            { key: 'meetings', label: `${tr('Meetings', 'बैठका')} (${meetings.length})`, icon: CalendarDays },
            {
              key: 'sync',
              label: `${tr('Sync Hub', 'सिंक केंद्र')}${pendingSyncCount + failedSyncCount > 0 ? ` (${pendingSyncCount + failedSyncCount})` : ''}`,
              icon: RefreshCw,
            },
          ]}
        />

        {sectionTab === 'meetings' ? (
          <>
            <Button
              label={tr('Log Meeting & Mark Attendance', 'बैठक व हजेरी नोंदवा')}
              icon={Plus}
              onPress={() => setOpen(true)}
            />

            {meetings.length === 0 ? (
              <EmptyState icon={Users} tone="accent" title={tr('No meetings recorded yet', 'अजून कोणतीही बैठक नोंदवलेली नाही')} />
            ) : (
              meetings.map((m) => {
                const lineText =
                  language === 'mr'
                    ? `${typeLabel(m.meetingType)}, दिनांक ${m.meetingDate}, स्थळ ${m.venue}, उपस्थित ${m.attendeesCount}. निर्णय: ${m.decisionsTaken}`
                    : `${typeLabel(m.meetingType)} on ${m.meetingDate} at ${m.venue}, ${m.attendeesCount} present. Decisions: ${m.decisionsTaken}`;

                return (
                  <Card key={m.id}>
                    <View style={styles.head}>
                      <View style={styles.flex}>
                        <Text style={text.heading}>{typeLabel(m.meetingType)}</Text>
                        <View style={styles.meta}>
                          <CalendarDays size={14} color={color.muted} />
                          <Text style={text.caption}>{m.meetingDate}</Text>
                          <MapPin size={14} color={color.muted} />
                          <Text style={[text.caption, styles.flex]} numberOfLines={1}>
                            {m.venue}
                          </Text>
                        </View>
                      </View>
                      <SpeakButton id={`mtg-${m.id}`} text={lineText} />
                    </View>

                    <View style={styles.pills}>
                      <StatusPill tone="green" icon={Users} label={`${m.attendeesCount} ${tr('Present', 'उपस्थित')}`} />
                      {m.attendanceMarked ? (
                        <StatusPill tone="accent" icon={CheckCircle2} label={tr('Attendance Marked', 'हजेरी नोंदवली')} />
                      ) : null}
                    </View>

                    {m.materialsAvailable ? (
                      <View style={styles.meta}>
                        <Package size={15} color={color.muted} />
                        <Text style={[text.caption, styles.flex]}>{m.materialsAvailable}</Text>
                      </View>
                    ) : null}

                    {m.decisionsTaken ? (
                      <View style={styles.meta}>
                        <FileText size={15} color={color.muted} />
                        <Text style={[text.body, styles.flex]}>{m.decisionsTaken}</Text>
                      </View>
                    ) : null}
                  </Card>
                );
              })
            )}
          </>
        ) : (
          /* Embedded Full Sync Hub */
          <View style={styles.syncWrap}>
            <Card tone={syncTone}>
              <View style={styles.hero}>
                <IconBadge icon={allClear ? CircleCheck : isOnline ? RefreshCw : CloudOff} tone={syncTone} size="lg" />
                <View style={styles.flex}>
                  <Text style={text.title}>
                    {isSyncing
                      ? tr('Synchronising...', 'सिंक सुरू आहे...')
                      : allClear
                      ? tr('All Data Synchronised', 'सर्व माहिती सिंक झाली आहे')
                      : failedSyncCount > 0
                      ? tr('Attention Needed', 'काही नोंदी तपासणे आवश्यक')
                      : tr('Uploads Pending', 'डेटा पाठवणे बाकी')}
                  </Text>
                  <StatusPill
                    tone={isOnline ? 'green' : 'amber'}
                    icon={isOnline ? Wifi : CloudOff}
                    label={
                      isOnline
                        ? tr('Online · Auto-sync enabled', 'ऑनलाइन · स्वयंचलित सिंक सक्रिय')
                        : tr('Offline · Saved safely on phone', 'ऑफलाइन · माहिती फोनमध्ये सुरक्षित')
                    }
                  />
                </View>
                <SpeakButton
                  id="sync-hub-status"
                  text={
                    language === 'mr'
                      ? `सिंक स्थिती. पाठवणे बाकी ${pendingSyncCount}. अयशस्वी ${failedSyncCount}. शेवटचा सिंक ${lastSyncDisplay}.`
                      : `Sync status. Pending uploads ${pendingSyncCount}. Failed ${failedSyncCount}. Last sync ${lastSyncDisplay}.`
                  }
                />
              </View>
              {isSyncing ? (
                <View style={styles.progressRow}>
                  <ActivityIndicator size="small" color={color.accent} />
                  <Text style={text.caption}>{tr('Exchanging encrypted records with server...', 'सर्व्हरशी नोंदी सिंक होत आहेत...')}</Text>
                </View>
              ) : null}
            </Card>

            <MetricStrip
              items={[
                { key: 'pend', value: pendingSyncCount, label: tr('Pending', 'बाकी'), icon: RefreshCw, tone: pendingSyncCount > 0 ? 'amber' : 'neutral' },
                { key: 'fail', value: failedSyncCount, label: tr('Failed', 'अयशस्वी'), icon: AlertTriangle, tone: failedSyncCount > 0 ? 'red' : 'neutral' },
                { key: 'ok', value: syncedOutboxCount, label: tr('Synced', 'सिंक'), icon: CircleCheck, tone: 'green' },
              ]}
            />

            <StackedBarChart
              title={tr('Sync Ratio', 'सिंक स्थिती')}
              totalLabel={lastSyncDisplay}
              segments={[
                { key: 'ok', label: tr('Synced', 'पूर्ण'), value: syncedOutboxCount, tone: 'green' },
                { key: 'pend', label: tr('Pending', 'बाकी'), value: pendingSyncCount, tone: 'amber' },
                { key: 'fail', label: tr('Failed', 'अयशस्वी'), value: failedSyncCount, tone: 'red' },
              ]}
            />

            {lastSyncResult?.message ? (
              <Card>
                <Text style={text.caption}>{lastSyncResult.message}</Text>
              </Card>
            ) : null}

            <Button
              label={tr('Sync Now (Manual)', 'आता सिंक करा')}
              icon={RefreshCw}
              loading={isSyncing || syncBusy}
              onPress={() => runSyncAction(triggerSync)}
            />

            {failedSyncCount > 0 ? (
              <Button
                label={`${tr('Retry Failed Records', 'अयशस्वी नोंदी पुन्हा पाठवा')} (${failedSyncCount})`}
                icon={RotateCcw}
                variant="danger"
                loading={syncBusy}
                onPress={() => runSyncAction(retryFailedRecords)}
              />
            ) : null}

            {failedItems.length > 0 ? (
              <Card tone="red">
                <Text style={[text.heading, { color: color.redText }]}>
                  {tr('Failed Synchronisation Details', 'अयशस्वी सिंक तपशील')}
                </Text>
                <View style={{ gap: 6, marginTop: 6 }}>
                  {failedItems.map((fi) => (
                    <View key={fi.id} style={styles.failRow}>
                      <AlertTriangle size={15} color={color.redText} />
                      <Text style={[text.caption, styles.flex, { color: color.redText }]}>
                        {fi.action}: {formatSyncFailureReason(fi.lastError, tr)}
                      </Text>
                    </View>
                  ))}
                </View>
              </Card>
            ) : null}

            {onOpenSendToAnm ? (
              <Button
                label={tr('Send Report to ANM (QR)', 'एएनएम ला अहवाल पाठवा (QR)')}
                icon={QrCode}
                variant="secondary"
                onPress={onOpenSendToAnm}
              />
            ) : null}
          </View>
        )}
      </Screen>

      {/* New Meeting & Explicit Attendance Sheet */}
      <Sheet
        visible={open}
        onClose={() => setOpen(false)}
        title={tr('Log Meeting & Attendance', 'बैठक व हजेरी नोंद')}
        closeLabel={tr('Close', 'बंद करा')}
      >
        <View style={styles.form}>
          <Text style={text.label}>{tr('Meeting type', 'बैठकीचा प्रकार')}</Text>
          <Chips
            value={meetingType}
            onChange={(v) => setMeetingType(v as MeetingType)}
            options={(['VHSNC', 'ASHA Cluster', 'Sector Monthly', 'VHND Planning'] as MeetingType[]).map((k) => ({
              key: k,
              label: typeLabel(k),
            }))}
          />
          <View style={styles.row2}>
            <View style={styles.flex}>
              <Field label={tr('Date', 'तारीख')} value={meetingDate} onChangeText={(v) => { setMeetingDate(v); setError(null); }} />
            </View>
            <View style={styles.flex}>
              <Field
                label={tr('Attendees', 'उपस्थित संख्या')}
                voice="number"
                value={attendeesCount}
                onChangeText={(v) => { setAttendeesCount(v.replace(/[^0-9]/g, '')); setError(null); }}
                keyboardType="numeric"
              />
            </View>
          </View>
          <Field label={tr('Venue', 'स्थळ')} voice="text" value={venue} onChangeText={(v) => { setVenue(v); setError(null); }} />
          <Field label={tr('Kit supplies (optional)', 'किट साहित्य (ऐच्छिक)')} voice="text" value={materialsAvailable} onChangeText={setMaterialsAvailable} />
          <Field label={tr('Decisions taken', 'निर्णय')} value={decisionsTaken} onChangeText={(v) => { setDecisionsTaken(v); setError(null); }} multiline voice="long" />

          {/* Optional GPS capture (never auto-marks attendance!) */}
          <View style={styles.attBox}>
            <TouchableOpacity onPress={handleCaptureMeetingGps} disabled={capturingGps} style={styles.gpsBtn}>
              <MapPin size={15} color={color.accent} />
              <Text style={styles.gpsBtnText}>
                {capturingGps
                  ? tr('Capturing venue GPS...', 'बैठक स्थळाचे GPS घेत आहे...')
                  : meetingGps
                  ? `${tr('Venue GPS Recorded', 'स्थळ GPS नोंदवले')} (${meetingGps.latitude.toFixed(4)}, ${meetingGps.longitude.toFixed(4)})`
                  : tr('Capture Venue GPS (Optional)', 'स्थळाचे GPS घ्या (ऐच्छिक)')}
              </Text>
            </TouchableOpacity>
            {gpsStatusMsg ? <Text style={text.caption}>{gpsStatusMsg}</Text> : null}

            <TouchableOpacity
              onPress={() => setExplicitAttendanceConfirmed(!explicitAttendanceConfirmed)}
              style={styles.explicitAttRow}
            >
              <View style={[styles.checkSquare, explicitAttendanceConfirmed && styles.checkSquareOn]}>
                {explicitAttendanceConfirmed ? <CheckCircle2 size={14} color="#FFF" /> : null}
              </View>
              <Text style={[text.label, styles.flex]}>
                {tr(
                  'Mark My Attendance Present (explicit confirmation)',
                  'माझी उपस्थिती नोंदवा (स्पष्ट पुष्टीकरण)'
                )}
              </Text>
            </TouchableOpacity>
          </View>

          {error ? (
            <Card tone="red">
              <Text style={[text.label, { color: color.redText }]}>{error}</Text>
            </Card>
          ) : null}

          <Button label={tr('Save Meeting & Attendance', 'बैठक व हजेरी जतन करा')} icon={CircleCheck} onPress={handleSaveMeeting} />
        </View>
      </Sheet>
    </View>
  );
};

const styles = StyleSheet.create({
  flex: { flex: 1 },
  head: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  meta: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: space.sm, flexWrap: 'wrap' },
  pills: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm, marginTop: space.sm },
  form: { gap: space.md },
  row2: { flexDirection: 'row', gap: space.md },
  syncWrap: { gap: space.md },
  hero: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  progressRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: space.sm },
  statsRow: { flexDirection: 'row', gap: space.sm },
  failRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  attBox: { borderWidth: 1, borderColor: color.line, borderRadius: 12, padding: 12, backgroundColor: color.canvas, gap: 10 },
  gpsBtn: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 8, paddingHorizontal: 10, borderRadius: 8, borderWidth: 1, borderColor: color.accentLine, backgroundColor: color.surface },
  gpsBtnText: { fontSize: 13, fontWeight: '700', color: color.accent },
  explicitAttRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 4 },
  checkSquare: { width: 22, height: 22, borderRadius: 6, borderWidth: 1.5, borderColor: color.accent, alignItems: 'center', justifyContent: 'center', backgroundColor: color.surface },
  checkSquareOn: { backgroundColor: color.green, borderColor: color.green },
});
