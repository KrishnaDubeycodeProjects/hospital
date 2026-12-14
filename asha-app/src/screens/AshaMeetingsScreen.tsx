/**
 * Meetings & Uploads — Meetings attendance log + simplified upload status
 * (`Pending uploads`, `Upload now`, retry action, last updated time, ANM QR hand-off).
 */
import React, { useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import {
  AlertTriangle,
  CalendarDays,
  CheckCircle2,
  CircleCheck,
  Clock,
  CloudOff,
  FileText,
  MapPin,
  Package,
  Plus,
  QrCode,
  RefreshCw,
  RotateCcw,
  Trash2,
  Users,
  Wifi,
} from 'lucide-react-native';
import { SpeakButton } from '../components/SpeakButton';
import { MetricStrip } from '../components/VisualCharts';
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
  ListRow,
  Screen,
  Segmented,
  Sheet,
  StatusPill,
  color,
  space,
  text,
  useTr,
} from '../ui';

type MeetingType = AshaMeetingRecord['meetingType'];
type MeetingsSubTab = 'meetings' | 'uploads';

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
    clearPendingUploads,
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
  const [savingMeeting, setSavingMeeting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [uploadBusy, setUploadBusy] = useState(false);
  const [confirmClearUploads, setConfirmClearUploads] = useState(false);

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
        // Capturing location never auto-marks attendance.
        setGpsStatusMsg(
          tr(
            'Venue location saved. Tap "Mark My Attendance Present" below to confirm attendance.',
            'बैठकीचे ठिकाण नोंदवले आहे. हजेरी नोंदवण्यासाठी खालील "माझी उपस्थिती नोंदवा" बटनावर टॅप करा.'
          )
        );
      } else {
        setGpsStatusMsg(res.message || tr('Location unavailable', 'ठिकाण उपलब्ध नाही'));
      }
    } catch {
      setGpsStatusMsg(tr('Location unavailable. Please check GPS and retry.', 'ठिकाण उपलब्ध नाही. कृपया GPS तपासून पुन्हा प्रयत्न करा.'));
    } finally {
      setCapturingGps(false);
    }
  };

  const handleSaveMeeting = async () => {
    if (savingMeeting) return;
    setError(null);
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
          'Please check "Mark My Attendance Present" before saving.',
          'जतन करण्यापूर्वी कृपया "माझी उपस्थिती नोंदवा" निवडा.'
        )
      );
      return;
    }

    setSavingMeeting(true);
    try {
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
    } catch (e: any) {
      setError(e?.message || tr('Could not save meeting. Please try again.', 'बैठक जतन करता आली नाही. कृपया पुन्हा प्रयत्न करा.'));
    } finally {
      setSavingMeeting(false);
    }
  };

  const uploadedCount = outbox.filter((o) => o.status === 'SYNCED').length;
  const totalPendingCount = pendingSyncCount + failedSyncCount;
  const failedItems = outbox.filter((o) => o.status === 'FAILED');
  const lastUpdatedDisplay = lastSyncedAt
    ? new Date(lastSyncedAt).toLocaleString(localeCode, {
        day: '2-digit',
        month: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
      })
    : tr('Not yet', 'अद्याप नाही');

  const runUploadAction = async (fn: () => Promise<unknown>) => {
    if (uploadBusy) return;
    setUploadBusy(true);
    try {
      await fn();
    } finally {
      setUploadBusy(false);
    }
  };

  const uploadTone = failedSyncCount > 0 ? 'red' : pendingSyncCount > 0 ? 'amber' : 'green';
  const allClear = totalPendingCount === 0;

  return (
    <View style={styles.flex}>
      {onBack ? (
        <AppBar
          title={tr('Meetings & Uploads', 'बैठका व अपलोड')}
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
              key: 'uploads',
              label: `${tr('Uploads', 'अपलोड')}${totalPendingCount > 0 ? ` (${totalPendingCount})` : ''}`,
              icon: RefreshCw,
            },
          ]}
        />

        {sectionTab === 'meetings' ? (
          <>
            <Button
              label={tr('Log Meeting & Attendance', 'बैठक व हजेरी नोंदवा')}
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
                      <View style={styles.flexMin}>
                        <Text style={text.heading}>{typeLabel(m.meetingType)}</Text>
                        <View style={styles.meta}>
                          <CalendarDays size={14} color={color.muted} />
                          <Text style={text.caption}>{m.meetingDate}</Text>
                          <MapPin size={14} color={color.muted} />
                          <Text style={[text.caption, styles.flexMin]} numberOfLines={2}>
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
                        <Text style={[text.caption, styles.flexMin]}>{m.materialsAvailable}</Text>
                      </View>
                    ) : null}

                    {m.decisionsTaken ? (
                      <View style={styles.meta}>
                        <FileText size={15} color={color.muted} />
                        <Text style={[text.body, styles.flexMin]}>{m.decisionsTaken}</Text>
                      </View>
                    ) : null}
                  </Card>
                );
              })
            )}
          </>
        ) : (
          <View style={styles.uploadWrap}>
            <Card tone={uploadTone}>
              <View style={styles.hero}>
                <IconBadge icon={allClear ? CircleCheck : isOnline ? RefreshCw : CloudOff} tone={uploadTone} size="lg" />
                <View style={styles.flexMin}>
                  <Text style={text.title}>
                    {isSyncing
                      ? tr('Updating recent changes…', 'नवीन बदल अपडेट करत आहे…')
                      : allClear
                      ? tr('All records uploaded', 'सर्व नोंदी पाठवल्या आहेत')
                      : failedSyncCount > 0
                      ? tr('Some uploads need retry', 'काही नोंदी पुन्हा पाठवा')
                      : tr('Pending uploads', 'पाठवणे बाकी')}
                  </Text>
                  <StatusPill
                    tone={isOnline ? 'green' : 'amber'}
                    icon={isOnline ? Wifi : CloudOff}
                    label={
                      isOnline
                        ? tr('Online · Ready to upload', 'ऑनलाइन · पाठवण्यासाठी तयार')
                        : tr('Offline · Saved on phone', 'ऑफलाइन · फोनमध्ये सुरक्षित')
                    }
                  />
                </View>
                <SpeakButton
                  id="upload-hub-status"
                  text={
                    language === 'mr'
                      ? `पाठवणे बाकी ${totalPendingCount}. पाठवले ${uploadedCount}. शेवटचे अपडेट ${lastUpdatedDisplay}.`
                      : `Pending uploads ${totalPendingCount}. Uploaded ${uploadedCount}. Last updated ${lastUpdatedDisplay}.`
                  }
                />
              </View>
              {isSyncing ? (
                <View style={styles.progressRow}>
                  <ActivityIndicator size="small" color={color.accent} />
                  <Text style={[text.caption, styles.flexMin]}>
                    {tr('Updating recent changes…', 'नवीन बदल अपडेट करत आहे…')}
                  </Text>
                </View>
              ) : null}
            </Card>

            <MetricStrip
              items={[
                {
                  key: 'pend',
                  value: totalPendingCount,
                  label: tr('Pending uploads', 'पाठवणे बाकी'),
                  icon: RefreshCw,
                  tone: failedSyncCount > 0 ? 'red' : pendingSyncCount > 0 ? 'amber' : 'neutral',
                },
                {
                  key: 'ok',
                  value: uploadedCount,
                  label: tr('Uploaded', 'पाठवले'),
                  icon: CircleCheck,
                  tone: 'green',
                },
              ]}
            />

            <ListRow
              icon={Clock}
              tone="neutral"
              title={tr('Last updated', 'शेवटचे अपडेट')}
              right={<Text style={text.label}>{lastUpdatedDisplay}</Text>}
            />

            {lastSyncResult?.message ? (
              <Card tone={lastSyncResult.success ? 'green' : 'amber'}>
                <Text style={text.caption}>{lastSyncResult.message}</Text>
              </Card>
            ) : null}

            <Button
              label={tr('Upload now', 'आता पाठवा')}
              icon={RefreshCw}
              loading={isSyncing || uploadBusy}
              onPress={() => runUploadAction(triggerSync)}
            />

            {failedSyncCount > 0 ? (
              <>
                <Button
                  label={`${tr('Retry pending uploads', 'पुन्हा पाठवा')} (${failedSyncCount})`}
                  icon={RotateCcw}
                  variant="danger"
                  loading={uploadBusy}
                  onPress={() => runUploadAction(retryFailedRecords)}
                />
                {failedItems.length > 0 ? (
                  <Card tone="red">
                    <Text style={[text.label, { color: color.redText }]}>
                      {tr('Records needing attention', 'तपासणी आवश्यक नोंदी')}
                    </Text>
                    <View style={{ gap: 6, marginTop: 6 }}>
                      {failedItems.slice(0, 5).map((fi) => (
                        <View key={fi.id} style={styles.failRow}>
                          <AlertTriangle size={15} color={color.redText} />
                          <Text style={[text.caption, styles.flexMin, { color: color.redText }]}>
                            {formatSyncFailureReason(fi.lastError, tr)}
                          </Text>
                        </View>
                      ))}
                    </View>
                  </Card>
                ) : null}
              </>
            ) : null}

            {totalPendingCount > 0 ? (
              confirmClearUploads ? (
                <Card tone="amber">
                  <Text style={[text.caption, { color: color.amberText, marginBottom: 8 }]}>
                    {tr(
                      'Reset pending upload queue to 0? Already uploaded records on the server stay safe.',
                      'प्रलंबित अपलोड यादी ० करायची का? सर्व्हरवर आधीच पाठवलेल्या नोंदी सुरक्षित राहतील.'
                    )}
                  </Text>
                  <View style={{ flexDirection: 'row', gap: 8 }}>
                    <View style={{ flex: 1 }}>
                      <Button
                        label={tr('Cancel', 'रद्द करा')}
                        variant="secondary"
                        onPress={() => setConfirmClearUploads(false)}
                      />
                    </View>
                    <View style={{ flex: 1 }}>
                      <Button
                        label={tr('Reset to 0', '० करा')}
                        icon={Trash2}
                        variant="danger"
                        loading={uploadBusy}
                        onPress={async () => {
                          setUploadBusy(true);
                          try {
                            await clearPendingUploads();
                            setConfirmClearUploads(false);
                          } finally {
                            setUploadBusy(false);
                          }
                        }}
                      />
                    </View>
                  </View>
                </Card>
              ) : (
                <Button
                  label={`${tr('Reset pending uploads to 0', 'प्रलंबित अपलोड ० करा')} (${totalPendingCount})`}
                  icon={Trash2}
                  variant="ghost"
                  onPress={() => setConfirmClearUploads(true)}
                />
              )
            ) : null}

            {onOpenSendToAnm ? (
              <Button
                label={tr('Send Report to ANM (QR)', 'एएनएमला अहवाल पाठवा (QR)')}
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
        scrollable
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
            <View style={styles.colHalf}>
              <Field label={tr('Date', 'तारीख')} value={meetingDate} onChangeText={(v) => { setMeetingDate(v); setError(null); }} />
            </View>
            <View style={styles.colHalf}>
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

          {/* Optional venue location capture (never auto-marks attendance) */}
          <View style={styles.attBox}>
            <TouchableOpacity onPress={handleCaptureMeetingGps} disabled={capturingGps} style={styles.gpsBtn}>
              <MapPin size={15} color={color.accent} />
              <Text style={styles.gpsBtnText}>
                {capturingGps
                  ? tr('Getting venue location...', 'बैठक स्थळाचे ठिकाण घेत आहे...')
                  : meetingGps
                  ? tr('Venue Location Saved', 'स्थळ नोंदवले')
                  : tr('Save Venue Location (Optional)', 'स्थळाचे ठिकाण घ्या (ऐच्छिक)')}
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
              <Text style={[text.label, styles.flexMin]}>
                {tr(
                  'Mark My Attendance Present',
                  'माझी उपस्थिती नोंदवा'
                )}
              </Text>
            </TouchableOpacity>
          </View>

          {error ? (
            <Card tone="red">
              <Text style={[text.label, { color: color.redText }]}>{error}</Text>
            </Card>
          ) : null}

          <Button label={tr('Save Meeting & Attendance', 'बैठक व हजेरी जतन करा')} icon={CircleCheck} loading={savingMeeting} onPress={handleSaveMeeting} />
        </View>
      </Sheet>
    </View>
  );
};

const styles = StyleSheet.create({
  flex: { flex: 1 },
  flexMin: { flex: 1, minWidth: 0 },
  head: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  meta: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: space.sm, flexWrap: 'wrap' },
  pills: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm, marginTop: space.sm },
  form: { gap: space.md },
  row2: { flexDirection: 'row', flexWrap: 'wrap', gap: space.md },
  colHalf: { flex: 1, minWidth: 120 },
  uploadWrap: { gap: space.md },
  hero: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  progressRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: space.sm },
  failRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 6 },
  attBox: { borderWidth: 1, borderColor: color.line, borderRadius: 12, padding: 12, backgroundColor: color.canvas, gap: 10 },
  gpsBtn: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 44, paddingVertical: 8, paddingHorizontal: 10, borderRadius: 8, borderWidth: 1, borderColor: color.accentLine, backgroundColor: color.surface },
  gpsBtnText: { fontSize: 13, fontWeight: '700', color: color.accent, flexShrink: 1 },
  explicitAttRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 6, minHeight: 44 },
  checkSquare: { width: 24, height: 24, borderRadius: 6, borderWidth: 1.5, borderColor: color.accent, alignItems: 'center', justifyContent: 'center', backgroundColor: color.surface, flexShrink: 0 },
  checkSquareOn: { backgroundColor: color.green, borderColor: color.green },
});
