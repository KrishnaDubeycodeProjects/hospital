import React, { useEffect, useMemo, useState } from 'react';
import {
  KeyboardAvoidingView,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import {
  AlertTriangle,
  Baby,
  Check,
  Clock,
  HeartPulse,
  ShieldAlert,
  X,
} from 'lucide-react-native';
import {
  CareTagStatus,
  DeliveryOutcome,
  FamilyMember,
  PregnancyCareRecord,
} from '../types/storage';
import { useLanguage } from '../context/LanguageContext';
import { useOfflineData } from '../context/OfflineDataContext';
import {
  FamilyProximityResult,
  validateProximityToFamily,
} from '../services/locationService';
import { generatePregnancyTimeline } from '../services/clinicalPriority';
import { calculateEdd, formatClinicalDate, parseClinicalDate } from '../services/maternalMath';
import { color, useTr } from '../ui';
import { LocationGateBanner } from './LocationGateBanner';
import { SpeakButton } from './SpeakButton';
import { MetricStrip, StepProgressTrack } from './VisualCharts';

interface PregnancyCareModalProps {
  visible: boolean;
  member: FamilyMember | null;
  onClose: () => void;
}

const DELIVERY_OUTCOMES: { key: DeliveryOutcome; labelEn: string; labelMr: string }[] = [
  { key: 'live_birth', labelEn: 'Live Birth', labelMr: 'जीवंत जन्म' },
  { key: 'stillbirth', labelEn: 'Stillbirth', labelMr: 'मृत जन्म' },
  { key: 'miscarriage', labelEn: 'Miscarriage', labelMr: 'गर्भपात' },
  { key: 'abortion', labelEn: 'MTP', labelMr: 'वैद्यकीय गर्भपात' },
];

const QUICK_CARE_ITEMS: { code: string; nameEn: string; nameMr: string }[] = [
  { code: 'Td-1', nameEn: 'Td Dose 1', nameMr: 'टीडी डोस १' },
  { code: 'Td-2', nameEn: 'Td Dose 2', nameMr: 'टीडी डोस २' },
  { code: 'IFA', nameEn: 'IFA Tablets', nameMr: 'आयएफए गोळ्या' },
  { code: 'Calcium', nameEn: 'Calcium Tablets', nameMr: 'कॅल्शियम गोळ्या' },
  { code: 'USG', nameEn: 'Ultrasound (USG)', nameMr: 'सोनोग्राफी (USG)' },
  { code: 'Urine Test', nameEn: 'Urine Test', nameMr: 'लघवी तपासणी' },
  { code: 'Blood Sugar', nameEn: 'GDM Blood Sugar', nameMr: 'रक्तातील साखर' },
];

export const PregnancyCareModal: React.FC<PregnancyCareModalProps> = ({
  visible,
  member,
  onClose,
}) => {
  const tr = useTr();
  const { language } = useLanguage();
  const { members, families, updatePregnancyCare } = useOfflineData();

  const liveMember = useMemo(() => {
    if (!member) return null;
    return members.find((m) => m.id === member.id) || member;
  }, [member, members]);

  const family = useMemo(() => {
    if (!liveMember) return null;
    return families.find((f) => f.id === liveMember.familyUnitId) || null;
  }, [families, liveMember]);

  const timeline = useMemo(() => {
    if (!liveMember) return null;
    return generatePregnancyTimeline(liveMember, new Date());
  }, [liveMember]);

  const [proximity, setProximity] = useState<FamilyProximityResult | null>(null);
  const [regDate, setRegDate] = useState('');
  const [lmpInput, setLmpInput] = useState('');
  const [eddInput, setEddInput] = useState('');
  const [formalHrp, setFormalHrp] = useState(false);
  const [hrpRecordedBy, setHrpRecordedBy] = useState('');
  const [ancDates, setAncDates] = useState<Record<number, string>>({});
  const [ancHb, setAncHb] = useState('');
  const [ancBp, setAncBp] = useState('');
  const [referralNote, setReferralNote] = useState('');
  const [deliveryDate, setDeliveryDate] = useState('');
  const [deliveryOutcome, setDeliveryOutcome] = useState<DeliveryOutcome | undefined>(undefined);
  const [pncDays, setPncDays] = useState<number[]>([]);
  const [careTags, setCareTags] = useState<Record<string, CareTagStatus>>({});
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!liveMember) return;
    setError('');
    setRegDate(liveMember.pregnancyRegistrationDate || '');
    setLmpInput(liveMember.lmpDate || '');
    setEddInput(liveMember.expectedDeliveryDate || '');
    setFormalHrp(Boolean(liveMember.isHrp));
    setHrpRecordedBy(liveMember.hrpRecordedBy || '');
    const map: Record<number, string> = {};
    for (const v of liveMember.pregnancyCare?.ancVisits || []) {
      map[v.visitNumber] = v.date;
    }
    setAncDates(map);
    setDeliveryDate(liveMember.deliveryDate || '');
    setDeliveryOutcome(liveMember.deliveryOutcome);
    setPncDays(liveMember.pregnancyCare?.pncDays || []);
    setCareTags(liveMember.pregnancyCare?.careTags || {});
  }, [liveMember?.id, visible]);

  if (!liveMember || !timeline) return null;

  const handleLmpChange = (val: string) => {
    setLmpInput(val);
    const parsed = parseClinicalDate(val);
    if (parsed) {
      setEddInput(formatClinicalDate(calculateEdd(parsed)));
    }
  };

  const toggleAncDone = (num: 1 | 2 | 3 | 4) => {
    setAncDates((prev) => {
      const next = { ...prev };
      if (next[num]) delete next[num];
      else next[num] = formatClinicalDate(new Date());
      return next;
    });
  };

  const togglePncDay = (day: number) => {
    setPncDays((prev) => (prev.includes(day) ? prev.filter((d) => d !== day) : [...prev, day]));
  };

  const cycleCareTag = (code: string) => {
    setCareTags((prev) => {
      const cur = prev[code] || 'Not Given';
      const next: CareTagStatus =
        cur === 'Not Given' ? 'Given' : cur === 'Given' ? 'Due' : 'Not Given';
      return { ...prev, [code]: next };
    });
  };

  const handleSave = async () => {
    setError('');
    if (formalHrp && !hrpRecordedBy.trim()) {
      setError(
        tr(
          'High-risk pregnancy status can only be saved with the authorising clinician / ANM / CHO name.',
          'उच्च-जोखीम गर्भधारणा स्थिती नोंदवण्यासाठी प्रमाणित करणाऱ्या ANM / वैद्यकीय अधिकाऱ्याचे नाव आवश्यक आहे.'
        )
      );
      return;
    }

    setSaving(true);
    try {
      const locCheck = proximity?.valid
        ? proximity
        : await validateProximityToFamily(family?.location);
      setProximity(locCheck);
      if (!locCheck.valid) {
        // Draft stays untouched!
        setError(locCheck.message);
        return;
      }

      const existingVisits = [...(liveMember.pregnancyCare?.ancVisits || [])];
      const byNum = new Map(existingVisits.map((v) => [v.visitNumber, v]));
      ([1, 2, 3, 4] as const).forEach((num) => {
        if (ancDates[num]) {
          const prev = byNum.get(num);
          byNum.set(num, {
            ...(prev || {}),
            visitNumber: num,
            date: ancDates[num],
            ...(num === 1 || !prev
              ? {
                  ...(ancHb.trim() ? { hb: Number(ancHb) } : {}),
                  ...(ancBp.includes('/')
                    ? {
                        bpSys: Number(ancBp.split('/')[0]),
                        bpDia: Number(ancBp.split('/')[1]),
                      }
                    : {}),
                }
              : {}),
            ...(referralNote.trim() ? { notes: referralNote.trim() } : {}),
          });
        } else {
          byNum.delete(num);
        }
      });

      const hasDelivered = Boolean(deliveryOutcome || deliveryDate.trim());
      const nextCare: PregnancyCareRecord = {
        ...(liveMember.pregnancyCare || {}),
        careTags,
        ancVisits: Array.from(byNum.values()),
        pncDays,
        outcome:
          deliveryOutcome === 'live_birth' || deliveryOutcome === 'stillbirth'
            ? 'Delivered'
            : deliveryOutcome === 'miscarriage' || deliveryOutcome === 'abortion'
            ? 'Abortion'
            : 'Ongoing',
        outcomeDate: deliveryDate.trim() || undefined,
        updatedAt: new Date().toISOString(),
      };

      await updatePregnancyCare(
        liveMember.id,
        {
          isPregnant: hasDelivered ? false : true,
          pregnancyRegistrationDate: regDate.trim() || undefined,
          lmpDate: lmpInput.trim() || undefined,
          expectedDeliveryDate: eddInput.trim() || undefined,
          isHrp: formalHrp,
          hrpRecordedBy: formalHrp ? hrpRecordedBy.trim() : undefined,
          deliveryDate: deliveryDate.trim() || undefined,
          deliveryOutcome,
          pregnancyCare: nextCare,
        },
        locCheck.evidence
      );

      onClose();
    } catch (e: any) {
      setError(e?.message || tr('Could not save pregnancy care record.', 'मातृत्व काळजी नोंद जतन करता आली नाही.'));
    } finally {
      setSaving(false);
    }
  };

  const progressSpeech =
    language === 'mr'
      ? `${liveMember.name} मातृत्व काळजी प्रगती. आवश्यक टप्पे ${timeline.requiredMilestonesCount}, पूर्ण टप्पे ${timeline.completedMilestonesCount}, बाकी टप्पे ${timeline.pendingMilestonesCount}. ${
          timeline.nextActionMilestone ? `पुढील आवश्यक तपासणी: ${timeline.nextActionMilestone.titleMr}.` : ''
        }`
      : `${liveMember.name} pregnancy care progress. Required milestones: ${timeline.requiredMilestonesCount}, completed: ${timeline.completedMilestonesCount}, pending: ${timeline.pendingMilestonesCount}. ${
          timeline.nextActionMilestone ? `Next action: ${timeline.nextActionMilestone.titleEn}.` : ''
        }`;

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.overlay}>
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
          style={styles.sheetKbd}
        >
          <View style={styles.sheet}>
            <View style={styles.header}>
              <View style={styles.headerText}>
                <Text style={styles.title} numberOfLines={2}>{liveMember.name}</Text>
                <Text style={styles.subtitle} numberOfLines={2}>
                  {timeline.phase === 'POSTNATAL'
                    ? tr('Postnatal Care (HBNC)', 'प्रसूतीपश्चात काळजी (HBNC)')
                    : tr('Pregnancy Care (ANC)', 'गर्भवती काळजी (ANC)')}
                  {timeline.gestationalWeeks != null ? ` · ${timeline.gestationalWeeks} ${tr('wks', 'आठवडे')}` : ''}
                </Text>
              </View>
              <SpeakButton id={`preg-summary-${liveMember.id}`} text={progressSpeech} />
              <TouchableOpacity onPress={onClose} style={styles.closeBtn} accessibilityRole="button" accessibilityLabel={tr('Close', 'बंद करा')}>
                <X size={20} color={color.ink} />
              </TouchableOpacity>
            </View>

            <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
            <LocationGateBanner family={family} onStatusChange={setProximity} />

            {/* Visual Progress & Milestone Track */}
            <MetricStrip
              items={[
                {
                  key: 'wks',
                  value: timeline.gestationalWeeks != null ? `${timeline.gestationalWeeks}w` : timeline.phase === 'POSTNATAL' ? 'PNC' : '—',
                  label: timeline.phase === 'POSTNATAL' ? tr('Phase', 'टप्पा') : tr('Weeks', 'आठवडे'),
                  icon: Baby,
                  tone: 'accent',
                },
                {
                  key: 'done',
                  value: timeline.completedMilestonesCount,
                  label: tr('Done', 'पूर्ण'),
                  icon: Check,
                  tone: 'green',
                },
                {
                  key: 'pend',
                  value: timeline.pendingMilestonesCount,
                  label: tr('Pending', 'बाकी'),
                  icon: Clock,
                  tone: timeline.pendingMilestonesCount > 0 ? 'amber' : 'neutral',
                },
                {
                  key: 'edd',
                  value: timeline.eddIso ? timeline.eddIso.slice(5) : timeline.deliveryDateIso ? timeline.deliveryDateIso.slice(5) : '—',
                  label: timeline.phase === 'POSTNATAL' ? tr('Delivered', 'प्रसूती') : 'EDD',
                  icon: HeartPulse,
                  tone: timeline.formallyHighRisk ? 'red' : 'neutral',
                },
              ]}
            />

            <View style={styles.progressCard}>
              <View style={styles.progressTop}>
                <Text style={styles.sectionTitle}>
                  {timeline.phase === 'POSTNATAL' ? tr('HBNC Stepper', 'प्रसूतीपश्चात टप्पे') : tr('ANC Stepper', 'ANC तपासणी टप्पे')}
                </Text>
                <SpeakButton id={`preg-progress-${liveMember.id}`} text={progressSpeech} />
              </View>
              <StepProgressTrack
                steps={timeline.milestones.slice(0, 6).map((m, idx) => ({
                  key: m.id,
                  label: timeline.phase === 'POSTNATAL' ? m.id.replace('PNC-', '') : `ANC ${idx + 1}`,
                  status:
                    m.status === 'Completed'
                      ? 'done'
                      : m.status === 'Overdue'
                      ? 'overdue'
                      : m.status === 'Due'
                      ? 'active'
                      : 'pending',
                }))}
              />
              {timeline.nextActionMilestone ? (
                <Text style={styles.nextActionText}>
                  {tr('Next:', 'पुढील:')} {tr(timeline.nextActionMilestone.titleEn, timeline.nextActionMilestone.titleMr)}
                  {timeline.nextActionMilestone.dueDateIso ? ` (${timeline.nextActionMilestone.dueDateIso})` : ''}
                </Text>
              ) : null}
            </View>

            {/* Screening Alerts (Distinct from formal HRP diagnosis) */}
            {timeline.screeningAlerts.map((alert, i) => (
              <View key={i} style={styles.alertBox}>
                <AlertTriangle size={16} color="#B45309" />
                <Text style={styles.alertText}>{tr(alert.en, alert.mr)}</Text>
              </View>
            ))}

            {/* Dates & Registration */}
            <Text style={styles.sectionTitle}>{tr('Registration & Gestation Dates', 'नोंदणी व तारखा')}</Text>
            <View style={styles.row2}>
              <View style={{ flex: 1 }}>
                <Text style={styles.lbl}>{tr('Registration Date', 'नोंदणी तारीख')}</Text>
                <TextInput
                  value={regDate}
                  onChangeText={setRegDate}
                  placeholder="YYYY-MM-DD"
                  style={styles.input}
                />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.lbl}>{tr('LMP Date', 'शेवटची मासिक पाळी')}</Text>
                <TextInput
                  value={lmpInput}
                  onChangeText={handleLmpChange}
                  placeholder="YYYY-MM-DD"
                  style={styles.input}
                />
              </View>
            </View>
            <View>
              <Text style={styles.lbl}>{tr('Expected Delivery Date (EDD)', 'संभाव्य प्रसूती तारीख (EDD)')}</Text>
              <TextInput
                value={eddInput}
                onChangeText={setEddInput}
                placeholder="YYYY-MM-DD"
                style={styles.input}
              />
            </View>

            {/* Formally Recorded HRP */}
            <View style={styles.cardBox}>
              <TouchableOpacity onPress={() => setFormalHrp(!formalHrp)} style={styles.checkRow}>
                <View style={[styles.checkbox, formalHrp && styles.checkboxDanger]}>
                  {formalHrp ? <Check size={14} color="#FFF" /> : null}
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.checkTitle}>
                    {tr('Formally Recorded High-Risk Pregnancy (HRP)', 'अधिकृत नोंदवलेली उच्च-जोखीम गर्भधारणा (HRP)')}
                  </Text>
                  <Text style={styles.checkSub}>
                    {tr(
                      'Select only if diagnosed & documented by an ANM / Medical Officer.',
                      'केवळ ANM किंवा वैद्यकीय अधिकाऱ्यांनी प्रमाणित केल्यास निवडा.'
                    )}
                  </Text>
                </View>
              </TouchableOpacity>
              {formalHrp ? (
                <TextInput
                  value={hrpRecordedBy}
                  onChangeText={setHrpRecordedBy}
                  placeholder={tr('Recorded by (Doctor / CHO / ANM name)', 'प्रमाणित करणाऱ्या डॉक्टर / ANM चे नाव')}
                  style={styles.input}
                />
              ) : null}
            </View>

            {/* Milestones Checklist */}
            <Text style={styles.sectionTitle}>
              {timeline.phase === 'POSTNATAL'
                ? tr('Postnatal Care (HBNC) Visits', 'प्रसूतीपश्चात गृहभेट टप्पे')
                : tr('ANC Care Milestones', 'प्रसूतीपूर्व तपासणी टप्पे (ANC)')}
            </Text>

            {timeline.phase !== 'POSTNATAL' ? (
              <View style={{ gap: 8 }}>
                {timeline.milestones.map((ms, idx) => {
                  const num = (idx + 1) as 1 | 2 | 3 | 4;
                  const doneDate = ancDates[num];
                  return (
                    <TouchableOpacity
                      key={ms.id}
                      onPress={() => toggleAncDone(num)}
                      style={[styles.msCard, doneDate && styles.msCardDone]}
                    >
                      <View style={{ flex: 1 }}>
                        <Text style={styles.msTitle}>{tr(ms.titleEn, ms.titleMr)}</Text>
                        <Text style={styles.msSub}>
                          {doneDate
                            ? `${tr('Completed:', 'पूर्ण:')} ${doneDate}`
                            : `${tr(ms.windowLabelEn, ms.windowLabelMr)}${
                                ms.dueDateIso ? ` • ${tr('Due', 'देय')}: ${ms.dueDateIso}` : ''
                              } • ${ms.status}`}
                        </Text>
                      </View>
                      <View style={[styles.checkbox, doneDate && styles.checkboxOk]}>
                        {doneDate ? <Check size={14} color="#FFF" /> : null}
                      </View>
                    </TouchableOpacity>
                  );
                })}
                <View style={styles.row2}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.lbl}>{tr('Latest Hb (g/dL)', 'नवीनतम हिमोग्लोबिन')}</Text>
                    <TextInput
                      value={ancHb}
                      onChangeText={setAncHb}
                      keyboardType="decimal-pad"
                      placeholder="11.5"
                      style={styles.input}
                    />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.lbl}>{tr('Latest BP (mmHg)', 'नवीनतम रक्तदाब')}</Text>
                    <TextInput
                      value={ancBp}
                      onChangeText={setAncBp}
                      placeholder="120/80"
                      style={styles.input}
                    />
                  </View>
                </View>
              </View>
            ) : (
              <View style={styles.pncWrap}>
                {([3, 7, 14, 21, 28, 42] as const).map((day) => {
                  const active = pncDays.includes(day);
                  return (
                    <TouchableOpacity
                      key={day}
                      onPress={() => togglePncDay(day)}
                      style={[styles.pncChip, active && styles.pncChipOn]}
                    >
                      <Text style={[styles.pncText, active && { color: '#FFF' }]}>
                        {tr(`Day ${day}`, `दिवस ${day}`)}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            )}

            {/* Quick Medicines & Labs */}
            <Text style={styles.sectionTitle}>{tr('Td, Medicines & Tests', 'लस, औषधे व तपासण्या')}</Text>
            <View style={styles.tagsWrap}>
              {QUICK_CARE_ITEMS.map((item) => {
                const st = careTags[item.code] || 'Not Given';
                return (
                  <TouchableOpacity
                    key={item.code}
                    onPress={() => cycleCareTag(item.code)}
                    style={[
                      styles.tagPill,
                      st === 'Given' && { backgroundColor: color.greenSoft, borderColor: color.green },
                      st === 'Due' && { backgroundColor: color.amberSoft, borderColor: color.amber },
                    ]}
                  >
                    <Text style={styles.tagText}>
                      {tr(item.nameEn, item.nameMr)}: {st === 'Given' ? tr('Given', 'दिले') : st === 'Due' ? tr('Due', 'देय') : tr('No', 'नाही')}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>

            {/* Delivery Outcome & PNC Transition */}
            <Text style={styles.sectionTitle}>{tr('Delivery Outcome & Postnatal Transition', 'प्रसूती परिणाम व प्रसूतीपश्चात नोंद')}</Text>
            <View style={styles.tagsWrap}>
              {DELIVERY_OUTCOMES.map((o) => {
                const selected = deliveryOutcome === o.key;
                return (
                  <TouchableOpacity
                    key={o.key}
                    onPress={() => setDeliveryOutcome(selected ? undefined : o.key)}
                    style={[styles.tagPill, selected && { borderColor: color.accent, backgroundColor: color.accentSoft }]}
                  >
                    <Text style={[styles.tagText, selected && { color: color.accent, fontWeight: '700' }]}>
                      {tr(o.labelEn, o.labelMr)}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>
            {deliveryOutcome ? (
              <TextInput
                value={deliveryDate}
                onChangeText={setDeliveryDate}
                placeholder={tr('Delivery Date (YYYY-MM-DD)', 'प्रसूतीची तारीख (YYYY-MM-DD)')}
                style={styles.input}
              />
            ) : null}

            <TextInput
              value={referralNote}
              onChangeText={setReferralNote}
              placeholder={tr('Referral / Clinical follow-up notes', 'संदर्भ किंवा तपासणी टीप')}
              style={styles.input}
            />

            {error ? <Text style={styles.errText}>{error}</Text> : null}

            <TouchableOpacity
              onPress={handleSave}
              disabled={saving}
              style={[styles.saveBtn, saving && { opacity: 0.6 }]}
            >
              <Text style={styles.saveBtnText}>
                {saving ? tr('Saving...', 'जतन होत आहे...') : tr('Save Maternal Care Record', 'मातृत्व काळजी नोंद जतन करा')}
              </Text>
            </TouchableOpacity>
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  overlay: { flex: 1, backgroundColor: 'rgba(15,23,42,0.55)', justifyContent: 'flex-end' },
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
  progressCard: {
    borderWidth: 1,
    borderColor: color.line,
    borderRadius: 12,
    padding: 12,
    backgroundColor: color.canvas,
    gap: 8,
  },
  progressTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  sectionTitle: { fontSize: 14, fontWeight: '700', color: color.ink, marginTop: 4, flexShrink: 1 },
  metricsRow: { flexDirection: 'row', gap: 8 },
  metricBox: { flex: 1, backgroundColor: color.surface, borderRadius: 10, padding: 10, alignItems: 'center', borderWidth: 1, borderColor: color.line },
  metricNum: { fontSize: 18, fontWeight: '800', color: color.ink },
  metricLbl: { fontSize: 11, color: color.muted, fontWeight: '600' },
  nextActionText: { fontSize: 12, color: color.accent, fontWeight: '700', lineHeight: 17 },
  alertBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    padding: 10,
    borderRadius: 10,
    backgroundColor: color.amberSoft,
    borderWidth: 1,
    borderColor: color.amber,
  },
  alertText: { flex: 1, minWidth: 0, fontSize: 12, color: color.amberText, lineHeight: 18 },
  row2: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  lbl: { fontSize: 12, fontWeight: '600', color: color.muted, marginBottom: 4 },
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
  cardBox: {
    borderWidth: 1,
    borderColor: color.line,
    borderRadius: 12,
    padding: 12,
    gap: 8,
    backgroundColor: color.surface,
  },
  checkRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 10, minHeight: 44 },
  checkbox: {
    width: 24,
    height: 24,
    borderRadius: 6,
    borderWidth: 1.5,
    borderColor: color.line,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: color.surface,
    flexShrink: 0,
  },
  checkboxDanger: { borderColor: color.red, backgroundColor: color.red },
  checkboxOk: { borderColor: color.green, backgroundColor: color.green },
  checkTitle: { fontSize: 13, fontWeight: '700', color: color.ink, lineHeight: 19 },
  checkSub: { fontSize: 12, color: color.muted, marginTop: 2, lineHeight: 17 },
  msCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderWidth: 1,
    borderColor: color.line,
    borderRadius: 10,
    padding: 12,
    minHeight: 48,
    backgroundColor: color.surface,
  },
  msCardDone: { borderColor: color.green, backgroundColor: color.greenSoft },
  msTitle: { fontSize: 13, fontWeight: '700', color: color.ink, lineHeight: 19 },
  msSub: { fontSize: 12, color: color.muted, marginTop: 2, lineHeight: 17 },
  pncWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  pncChip: {
    paddingHorizontal: 14,
    paddingVertical: 10,
    minHeight: 44,
    justifyContent: 'center',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: color.line,
    backgroundColor: color.surface,
  },
  pncChipOn: { backgroundColor: color.green, borderColor: color.green },
  pncText: { fontSize: 13, fontWeight: '700', color: color.ink },
  tagsWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  tagPill: {
    paddingHorizontal: 12,
    paddingVertical: 10,
    minHeight: 44,
    justifyContent: 'center',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: color.line,
    backgroundColor: color.canvas,
  },
  tagText: { fontSize: 13, color: color.ink },
  errText: { fontSize: 13, color: color.redText, fontWeight: '700' },
  saveBtn: {
    backgroundColor: color.accent,
    borderRadius: 12,
    minHeight: 48,
    paddingVertical: 13,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 6,
  },
  saveBtnText: { color: '#FFF', fontSize: 15, fontWeight: '700' },
});
