import React, { useEffect, useMemo, useState } from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import {
  AlertCircle,
  Check,
  Clock,
  ShieldAlert,
  ShieldCheck,
  X,
} from 'lucide-react-native';
import {
  ChildVaccinationRecord,
  ChildVaccineDoseRecord,
  ChildVaccineDoseStatus,
} from '../types/storage';
import { useLanguage } from '../context/LanguageContext';
import { useOfflineData } from '../context/OfflineDataContext';
import { setBackGuard } from '../navigation/backGuard';
import {
  ComputedChildVaccineDose,
  generateChildImmunisationTimeline,
} from '../services/clinicalPriority';
import {
  FamilyProximityResult,
  validateOrCaptureFamilyLocation,
} from '../services/locationService';
import { formatClinicalDate } from '../services/maternalMath';
import { color, useTr } from '../ui';
import { LocationGateBanner } from './LocationGateBanner';
import { SpeakButton } from './SpeakButton';
import { MetricStrip } from './VisualCharts';

interface ChildVaccinationModalProps {
  visible: boolean;
  childRecord?: ChildVaccinationRecord | null;
  onClose: () => void;
}

const DOSE_STATUS_OPTIONS: {
  status: ChildVaccineDoseStatus;
  labelEn: string;
  labelMr: string;
}[] = [
  { status: 'Administered', labelEn: 'Given', labelMr: 'दिलेली' },
  { status: 'Deferred', labelEn: 'Postponed', labelMr: 'पुढे ढकलली' },
  { status: 'Missed', labelEn: 'Missed', labelMr: 'चुकली' },
  { status: 'Record Verification Required', labelEn: 'Needs Check', labelMr: 'तपासणी आवश्यक' },
];

export const ChildVaccinationModal: React.FC<ChildVaccinationModalProps> = ({
  visible,
  childRecord,
  onClose,
}) => {
  const tr = useTr();
  const { language } = useLanguage();
  const { childVaccinations, members, families, updateChildVaccine, updateFamily } = useOfflineData();

  const liveChild = useMemo(() => {
    if (!childRecord) return null;
    return (
      childVaccinations.find((c) => c.childMemberId === childRecord.childMemberId) ||
      childRecord
    );
  }, [childRecord, childVaccinations]);

  const childMember = useMemo(() => {
    if (!liveChild) return undefined;
    return members.find((m) => m.id === liveChild.childMemberId);
  }, [liveChild, members]);

  const family = useMemo(() => {
    const fid = liveChild?.familyUnitId || childMember?.familyUnitId;
    return families.find((f) => f.id === fid) || null;
  }, [families, liveChild?.familyUnitId, childMember?.familyUnitId]);

  const timeline = useMemo(() => {
    if (!liveChild) return null;
    return generateChildImmunisationTimeline(
      {
        id: liveChild.childMemberId,
        name: liveChild.childName,
        dob: childMember?.dob || liveChild.dob,
        age: childMember?.age,
        childVaccinations: childMember?.childVaccinations,
      },
      liveChild,
      new Date()
    );
  }, [liveChild, childMember]);

  const [proximity, setProximity] = useState<FamilyProximityResult | null>(null);
  const [editingDose, setEditingDose] = useState<ComputedChildVaccineDose | null>(null);
  const [draftStatus, setDraftStatus] = useState<ChildVaccineDoseStatus>('Administered');
  const [draftAdminDate, setDraftAdminDate] = useState('');
  const [draftFacility, setDraftFacility] = useState('');
  const [draftDeferralReason, setDraftDeferralReason] = useState('');
  const [draftNotes, setDraftNotes] = useState('');
  const [draftAuthorised, setDraftAuthorised] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [saving, setSaving] = useState(false);
  const [doseTab, setDoseTab] = useState<'due' | 'all'>('due');

  useEffect(() => {
    if (!visible || !liveChild || !timeline) return;
    setEditingDose(null);
    setSaveError('');
    setBackGuard(() => {
      onClose();
      return true;
    });
    return () => setBackGuard(null);
  }, [visible, liveChild?.childMemberId, !!timeline, onClose]);

  const actionableDoses = useMemo(() => {
    if (!timeline) return [];
    return timeline.doses.filter(
      (d) =>
        d.status === 'Overdue' ||
        d.status === 'Missed' ||
        d.status === 'Due' ||
        d.status === 'Record Verification Required'
    );
  }, [timeline]);

  const displayedDoses = useMemo(() => {
    if (!timeline) return [];
    if (doseTab === 'due' && actionableDoses.length > 0) return actionableDoses;
    return timeline.doses;
  }, [timeline, doseTab, actionableDoses]);

  if (!visible || !liveChild || !timeline) return null;

  const openEditor = (dose: ComputedChildVaccineDose) => {
    setSaveError('');
    setEditingDose(dose);
    setDraftStatus(
      dose.status === 'Not Yet Due' || dose.status === 'Due' || dose.status === 'Overdue'
        ? 'Administered'
        : dose.status
    );
    setDraftAdminDate(dose.actualDateIso || formatClinicalDate(new Date()));
    setDraftFacility(dose.facilityOrProvider || '');
    setDraftDeferralReason(dose.deferralReason || '');
    setDraftNotes(dose.notes || '');
    setDraftAuthorised(dose.authorisedRecord);
  };

  const handleSaveDose = async () => {
    if (!editingDose) return;
    setSaveError('');

    if (draftStatus === 'Administered' && !draftAuthorised) {
      setSaveError(
        tr(
          'Confirm an authorised vaccination record (MCP card / ANM register) before marking Administered.',
          'लस दिल्याची नोंद करण्यापूर्वी अधिकृत MCP कार्ड किंवा ANM नोंदवही तपासल्याची खात्री करा.'
        )
      );
      return;
    }

    if (draftStatus === 'Deferred' && !draftDeferralReason.trim()) {
      setSaveError(
        tr(
          'Please enter the reason why this dose was deferred.',
          'कृपया ही लस पुढे का ढकलली याचे कारण लिहा.'
        )
      );
      return;
    }

    setSaving(true);
    try {
      // Always perform a fresh per-mutation GPS validation (never reuse cached mount proximity)
      const locCheck = await validateOrCaptureFamilyLocation(family?.location, async (pt, ev) => {
        if (family) await updateFamily({ ...family, location: pt }, ev);
      });
      setProximity(locCheck);
      if (!locCheck.valid) {
        // Preserve draft edits without clearing inputs!
        setSaveError(locCheck.message);
        return;
      }

      const legacyStatus: 'Given' | 'Due' | 'Not Given' =
        draftStatus === 'Administered'
          ? 'Given'
          : draftStatus === 'Deferred'
          ? 'Not Given'
          : 'Due';

      const doseRecord: ChildVaccineDoseRecord = {
        vaccineKey: editingDose.key,
        doseNumber: editingDose.doseNumber,
        scheduledAge: editingDose.scheduledAgeEn,
        dueDate: editingDose.dueDateIso || undefined,
        administeredDate: draftStatus === 'Administered' ? draftAdminDate.trim() || formatClinicalDate(new Date()) : undefined,
        status: draftStatus,
        facilityOrProvider: draftFacility.trim() || undefined,
        notes: draftNotes.trim() || undefined,
        deferralReason: draftStatus === 'Deferred' || draftStatus === 'Missed' ? draftDeferralReason.trim() || undefined : undefined,
        authorisedRecord: draftStatus === 'Administered' && draftAuthorised,
        recordedAt: new Date().toISOString(),
      };

      await updateChildVaccine(liveChild.childMemberId, editingDose.key, legacyStatus, {
        familyUnitId: liveChild.familyUnitId,
        childName: liveChild.childName,
        fatherName: liveChild.fatherName,
        gender: liveChild.gender,
        dob: liveChild.dob,
        ageMonths: liveChild.ageMonths,
        phone: liveChild.phone,
        doseRecord,
        locationEvidence: locCheck.evidence,
      });

      setEditingDose(null);
    } catch (e: any) {
      setSaveError(e?.message || tr('Could not save dose update.', 'लसीची नोंद जतन करता आली नाही.'));
    } finally {
      setSaving(false);
    }
  };

  const statusMeta = (status: ChildVaccineDoseStatus) => {
    switch (status) {
      case 'Administered':
        return { bg: color.greenSoft, border: color.green, text: color.greenText, label: tr('Administered', 'दिलेली') };
      case 'Overdue':
        return { bg: color.redSoft, border: color.red, text: color.redText, label: tr('Overdue', 'थकीत') };
      case 'Missed':
        return { bg: color.redSoft, border: color.red, text: color.redText, label: tr('Missed', 'चुकलेली') };
      case 'Due':
        return { bg: color.amberSoft, border: color.amber, text: color.amberText, label: tr('Due', 'देय') };
      case 'Deferred':
        return { bg: color.canvas, border: color.line, text: color.muted, label: tr('Deferred', 'पुढे ढकलली') };
      case 'Record Verification Required':
        return { bg: color.accentSoft, border: color.accent, text: color.accentPressed, label: tr('Verify Record', 'पडताळणी आवश्यक') };
      default:
        return { bg: color.canvas, border: color.line, text: color.muted, label: tr('Not Yet Due', 'अद्याप देय नाही') };
    }
  };

  const summarySpeech =
    language === 'mr'
      ? `${liveChild.childName} लसीकरण वेळापत्रक. पूर्ण डोस: ${timeline.counts.administered}. देय डोस: ${timeline.counts.due}. थकीत डोस: ${timeline.counts.overdue}. ${
          timeline.nextScheduledDose
            ? `पुढील डोस ${timeline.nextScheduledDose.vaccineNameMr}, देय तारीख ${timeline.nextScheduledDose.dueDateIso || 'तपासा'}.`
            : ''
        }`
      : `${liveChild.childName} immunisation timeline. Administered: ${timeline.counts.administered}. Due: ${timeline.counts.due}. Overdue: ${timeline.counts.overdue}. ${
          timeline.nextScheduledDose
            ? `Next dose ${timeline.nextScheduledDose.vaccineNameEn}, due date ${timeline.nextScheduledDose.dueDateIso || 'check DOB'}.`
            : ''
        }`;

  return (
    <View style={styles.overlay}>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={styles.sheetKbd}
      >
        <View style={styles.sheet}>
          <View style={styles.header}>
            <View style={styles.headerText}>
              <Text style={styles.title} numberOfLines={1}>{liveChild.childName}</Text>
              <Text style={styles.subtitle} numberOfLines={1}>
                {timeline.dobIso ? `${tr('DOB', 'जन्मतारीख')}: ${timeline.dobIso}` : tr('DOB Missing', 'जन्मतारीख नाही')}
              </Text>
            </View>
            <SpeakButton id={`child-vax-${liveChild.childMemberId}`} text={summarySpeech} />
            <TouchableOpacity onPress={onClose} style={styles.closeBtn} accessibilityRole="button" accessibilityLabel={tr('Close', 'बंद करा')}>
              <X size={20} color={color.ink} />
            </TouchableOpacity>
          </View>

          <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
            <LocationGateBanner family={family} onStatusChange={setProximity} />

            {!timeline.dobReliable ? (
              <View style={styles.warnBox}>
                <ShieldAlert size={16} color={color.accent} />
                <Text style={styles.warnText} numberOfLines={2}>
                  {tr('DOB verification needed', 'जन्मतारीख पडताळणी आवश्यक')}
                </Text>
              </View>
            ) : null}

            <MetricStrip
              items={[
                { key: 'given', value: timeline.counts.administered, label: tr('Given', 'दिलेल्या'), icon: Check, tone: 'green' },
                { key: 'due', value: timeline.counts.due, label: tr('Due', 'देय'), icon: Clock, tone: 'amber' },
                { key: 'over', value: timeline.counts.overdue + timeline.counts.missed, label: tr('Overdue', 'थकीत'), icon: AlertCircle, tone: 'red' },
                { key: 'tot', value: timeline.counts.total, label: tr('Total', 'एकूण'), icon: ShieldCheck, tone: 'neutral' },
              ]}
            />

            <View style={styles.filterRow}>
              <TouchableOpacity
                onPress={() => setDoseTab('due')}
                style={[styles.filterPill, doseTab === 'due' && styles.filterPillActive]}
              >
                <Text style={[styles.filterText, doseTab === 'due' && styles.filterTextActive]}>
                  {tr(`Due (${actionableDoses.length})`, `देय (${actionableDoses.length})`)}
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={() => setDoseTab('all')}
                style={[styles.filterPill, doseTab === 'all' && styles.filterPillActive]}
              >
                <Text style={[styles.filterText, doseTab === 'all' && styles.filterTextActive]}>
                  {tr(`All (${timeline.doses.length})`, `सर्व (${timeline.doses.length})`)}
                </Text>
              </TouchableOpacity>
            </View>

            {editingDose ? (
              <View style={styles.editorCard}>
                <View style={styles.editorHeader}>
                  <Text style={styles.editorTitle}>
                    {tr(editingDose.vaccineNameEn, editingDose.vaccineNameMr)} ({editingDose.doseNumber})
                  </Text>
                  <TouchableOpacity onPress={() => setEditingDose(null)}>
                    <Text style={styles.cancelLink}>{tr('Cancel', 'रद्द करा')}</Text>
                  </TouchableOpacity>
                </View>

                <Text style={styles.fieldLabel}>{tr('Select Official Status', 'लस स्थिती निवडा')}</Text>
                <View style={styles.statusGrid}>
                  {DOSE_STATUS_OPTIONS.map((opt) => {
                    const selected = draftStatus === opt.status;
                    return (
                      <TouchableOpacity
                        key={opt.status}
                        onPress={() => setDraftStatus(opt.status)}
                        style={[styles.statusOpt, selected && styles.statusOptSelected]}
                      >
                        <Text style={[styles.statusOptText, selected && { color: color.accent, fontWeight: '700' }]}>
                          {tr(opt.labelEn, opt.labelMr)}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>

                {draftStatus === 'Administered' ? (
                  <>
                    <Text style={styles.fieldLabel}>{tr('Administration Date (YYYY-MM-DD)', 'लस दिल्याची तारीख')}</Text>
                    <TextInput
                      value={draftAdminDate}
                      onChangeText={setDraftAdminDate}
                      placeholder="YYYY-MM-DD"
                      style={styles.input}
                    />
                    <Text style={styles.fieldLabel}>{tr('Facility / ANM Provider', 'आरोग्य केंद्र / ANM नाव')}</Text>
                    <TextInput
                      value={draftFacility}
                      onChangeText={setDraftFacility}
                      placeholder={tr('e.g. PHC Sub-Centre / ANM Sunita', 'उदा. उपकेंद्र / ANM सुनीता')}
                      style={styles.input}
                    />
                    <TouchableOpacity
                      onPress={() => setDraftAuthorised(!draftAuthorised)}
                      style={styles.checkRow}
                    >
                      <View style={[styles.checkbox, draftAuthorised && styles.checkboxOn]}>
                        {draftAuthorised ? <Check size={14} color="#FFF" /> : null}
                      </View>
                      <Text style={styles.checkText}>
                        {tr(
                          'Verified against authorised MCP card / ANM immunisation register',
                          'अधिकृत MCP कार्ड किंवा ANM नोंदीनुसार खात्री केली आहे'
                        )}
                      </Text>
                    </TouchableOpacity>
                  </>
                ) : null}

                {draftStatus === 'Deferred' || draftStatus === 'Missed' ? (
                  <>
                    <Text style={styles.fieldLabel}>{tr('Deferral / Missed Reason', 'पुढे ढकलण्याचे किंवा चुकण्याचे कारण')}</Text>
                    <TextInput
                      value={draftDeferralReason}
                      onChangeText={setDraftDeferralReason}
                      placeholder={tr('e.g. Child unwell / temporarily out of village', 'उदा. बाळ आजारी आहे / गावी गेले आहेत')}
                      style={styles.input}
                    />
                  </>
                ) : null}

                <Text style={styles.fieldLabel}>{tr('Notes (Optional)', 'टीप (ऐच्छिक)')}</Text>
                <TextInput
                  value={draftNotes}
                  onChangeText={setDraftNotes}
                  placeholder={tr('Additional follow-up notes', 'अतिरिक्त पाठपुरावा टीप')}
                  style={styles.input}
                />

                {saveError ? <Text style={styles.errText}>{saveError}</Text> : null}

                <TouchableOpacity
                  onPress={handleSaveDose}
                  disabled={saving}
                  style={[styles.saveBtn, saving && { opacity: 0.6 }]}
                >
                  <Text style={styles.saveBtnText}>
                    {saving ? tr('Saving...', 'जतन होत आहे...') : tr('Save Authorised Dose Update', 'लसीची नोंद जतन करा')}
                  </Text>
                </TouchableOpacity>
              </View>
            ) : null}

            {displayedDoses.map((dose) => {
              const meta = statusMeta(dose.status);
              return (
                <View key={dose.key} style={styles.doseCard}>
                  <View style={styles.doseTop}>
                    <View style={styles.doseInfo}>
                      <Text style={styles.doseName} numberOfLines={1}>{tr(dose.vaccineNameEn, dose.vaccineNameMr)}</Text>
                      <Text style={styles.doseMeta} numberOfLines={1}>
                        {tr(dose.scheduledAgeEn, dose.scheduledAgeMr)}
                        {dose.dueDateIso ? ` · ${dose.dueDateIso}` : ''}
                      </Text>
                    </View>
                    <View style={[styles.badge, { backgroundColor: meta.bg, borderColor: meta.border }]}>
                      <Text style={[styles.badgeText, { color: meta.text }]}>
                        {meta.label}{dose.daysOverdue > 0 ? ` ${dose.daysOverdue}d` : ''}
                      </Text>
                    </View>
                    <TouchableOpacity onPress={() => openEditor(dose)} style={styles.updateBtn}>
                      <Text style={styles.updateBtnText}>{tr('Edit', 'नोंद')}</Text>
                    </TouchableOpacity>
                  </View>
                  {dose.actualDateIso ? (
                    <Text style={styles.detailLine}>{tr('Given:', 'दिले:')} {dose.actualDateIso}</Text>
                  ) : null}
                </View>
              );
            })}
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
      </View>
  );
};

const styles = StyleSheet.create({
  overlay: {
    ...StyleSheet.absoluteFillObject,
    zIndex: 100,
    elevation: 24,
    backgroundColor: 'rgba(15,23,42,0.55)',
    justifyContent: 'flex-end',
  },
  filterRow: { flexDirection: 'row', gap: 8 },
  filterPill: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 36,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: color.line,
    backgroundColor: color.canvas,
  },
  filterPillActive: {
    borderColor: color.accent,
    backgroundColor: color.accentSoft,
  },
  filterText: { fontSize: 12, fontWeight: '700', color: color.muted },
  filterTextActive: { color: color.accentPressed },
  sheetKbd: { width: '100%', maxHeight: '92%' },
  sheet: { backgroundColor: color.surface, borderTopLeftRadius: 20, borderTopRightRadius: 20, maxHeight: '100%' },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 18,
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: color.line,
  },
  headerText: { flex: 1, minWidth: 0 },
  title: { fontSize: 18, fontWeight: '700', color: color.ink, lineHeight: 24 },
  subtitle: { fontSize: 12, color: color.muted, marginTop: 2, lineHeight: 17 },
  closeBtn: { padding: 8, minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center', flexShrink: 0 },
  body: { padding: 16, paddingBottom: 64, gap: 10 },
  warnBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: color.accentSoft,
    borderColor: color.accent,
    borderWidth: 1,
    borderRadius: 10,
    padding: 10,
  },
  warnText: { flex: 1, minWidth: 0, fontSize: 13, color: color.ink, lineHeight: 19 },
  countsRow: { flexDirection: 'row', gap: 8 },
  countPill: { flex: 1, borderRadius: 10, paddingVertical: 10, alignItems: 'center' },
  countNum: { fontSize: 18, fontWeight: '800' },
  countLabel: { fontSize: 11, color: color.muted, fontWeight: '600' },
  editorCard: {
    backgroundColor: color.canvas,
    borderColor: color.accent,
    borderWidth: 1.5,
    borderRadius: 14,
    padding: 14,
    gap: 8,
  },
  editorHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 },
  editorTitle: { fontSize: 15, fontWeight: '700', color: color.ink, flex: 1, minWidth: 0 },
  cancelLink: { fontSize: 13, fontWeight: '700', color: color.accent, paddingVertical: 8, paddingHorizontal: 4 },
  fieldLabel: { fontSize: 12, fontWeight: '700', color: color.ink, marginTop: 4 },
  statusGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  statusOpt: {
    paddingHorizontal: 12,
    paddingVertical: 10,
    minHeight: 44,
    justifyContent: 'center',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: color.line,
    backgroundColor: color.surface,
  },
  statusOptSelected: { borderColor: color.accent, backgroundColor: color.accentSoft },
  statusOptText: { fontSize: 13, color: color.ink },
  input: {
    borderWidth: 1,
    borderColor: color.line,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    minHeight: 46,
    backgroundColor: color.surface,
    fontSize: 15,
    color: color.ink,
  },
  checkRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 6, minHeight: 44 },
  checkbox: {
    width: 24,
    height: 24,
    borderRadius: 6,
    borderWidth: 1.5,
    borderColor: color.accent,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: color.surface,
    flexShrink: 0,
  },
  checkboxOn: { backgroundColor: color.accent },
  checkText: { flex: 1, minWidth: 0, fontSize: 13, color: color.ink, lineHeight: 19 },
  errText: { fontSize: 13, color: color.redText, fontWeight: '600' },
  saveBtn: {
    backgroundColor: color.accent,
    borderRadius: 12,
    minHeight: 48,
    paddingVertical: 12,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 4,
  },
  saveBtnText: { color: '#FFF', fontSize: 15, fontWeight: '700' },
  doseCard: {
    borderWidth: 1,
    borderColor: color.line,
    borderRadius: 12,
    backgroundColor: color.surface,
    padding: 12,
    gap: 6,
  },
  doseTop: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 8 },
  doseInfo: { flex: 1, minWidth: 0 },
  doseName: { fontSize: 15, fontWeight: '700', color: color.ink, lineHeight: 21 },
  doseMeta: { fontSize: 12, color: color.muted, marginTop: 2, lineHeight: 17 },
  localApprovalNote: { fontSize: 12, color: color.amberText, backgroundColor: color.amberSoft, padding: 8, borderRadius: 8, lineHeight: 17 },
  doseBottom: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8, marginTop: 2 },
  badge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 5,
    flexShrink: 1,
  },
  badgeText: { fontSize: 12, fontWeight: '700', flexShrink: 1 },
  updateBtn: {
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 10,
    backgroundColor: color.canvas,
    borderWidth: 1,
    borderColor: color.line,
    minHeight: 44,
    justifyContent: 'center',
  },
  updateBtnText: { fontSize: 13, fontWeight: '700', color: color.accent },
  detailLine: { fontSize: 12, color: color.muted, lineHeight: 17 },
});
