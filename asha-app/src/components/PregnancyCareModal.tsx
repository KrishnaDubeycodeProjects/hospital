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
import { useAuth } from '../context/AuthContext';
import { useLanguage } from '../context/LanguageContext';
import { useOfflineData } from '../context/OfflineDataContext';
import {
  FamilyProximityResult,
  validateProximityToFamily,
} from '../services/locationService';
import { generatePregnancyTimeline } from '../services/clinicalPriority';
import { calculateEdd, parseClinicalDate, toIsoDate } from '../services/maternalMath';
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
  { code: 'IFA', nameEn: 'IFA Tablets', nameMr: 'आयएफए गोळ्या' },
  { code: 'Calcium', nameEn: 'Calcium Tablets', nameMr: 'कॅल्शियम गोळ्या' },
  { code: 'USG', nameEn: 'Ultrasound (USG)', nameMr: 'सोनोग्राफी (USG)' },
  { code: 'Urine Test', nameEn: 'Urine Test', nameMr: 'लघवी तपासणी' },
  { code: 'Blood Sugar', nameEn: 'GDM Blood Sugar', nameMr: 'रक्तातील साखर' },
];

const TD_MILESTONE_IDS = ['Td-1', 'Td-2', 'Td-Booster'] as const;

function isStrictIsoDate(val: string): boolean {
  const s = val.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  return parseClinicalDate(s) != null;
}

export const PregnancyCareModal: React.FC<PregnancyCareModalProps> = ({
  visible,
  member,
  onClose,
}) => {
  const tr = useTr();
  const { user } = useAuth();
  const canAuthoriseHrp = user?.role === 'CHO' || user?.role === 'ANM';
  const { language } = useLanguage();
  const { members, families, updatePregnancyCare, createReferralToCho } = useOfflineData();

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
  const [screeningAlert, setScreeningAlert] = useState(false);
  const [ancChecked, setAncChecked] = useState<Record<number, boolean>>({});
  const [ancDates, setAncDates] = useState<Record<number, string>>({});
  const [tdChecked, setTdChecked] = useState<Record<string, boolean>>({});
  const [tdDates, setTdDates] = useState<Record<string, string>>({});
  const [ancHb, setAncHb] = useState('');
  const [ancBp, setAncBp] = useState('');
  const [referralNote, setReferralNote] = useState('');
  const [deliveryDate, setDeliveryDate] = useState('');
  const [deliveryOutcome, setDeliveryOutcome] = useState<DeliveryOutcome | undefined>(undefined);
  const [pncDays, setPncDays] = useState<number[]>([]);
  const [pncDates, setPncDates] = useState<Record<number, string>>({});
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
    setScreeningAlert(
      Boolean(
        liveMember.screeningAlert ||
          liveMember.pregnancyCare?.screeningAlert ||
          liveMember.pregnancyCare?.careTags?.screeningAlert === 'Given' ||
          (Array.isArray(liveMember.pregnancyCare?.highRiskFactors) && liveMember.pregnancyCare!.highRiskFactors.length > 0)
      )
    );
    const ancDoneMap: Record<number, boolean> = {};
    const map: Record<number, string> = {};
    const ancVisits = Array.isArray(liveMember.pregnancyCare?.ancVisits) ? liveMember.pregnancyCare!.ancVisits : [];
    for (const v of ancVisits) {
      ancDoneMap[v.visitNumber] = true;
      map[v.visitNumber] = toIsoDate(v.date) || v.date || '';
    }
    setAncChecked(ancDoneMap);
    setAncDates(map);

    const tdDoneMap: Record<string, boolean> = {};
    const tdDateMap: Record<string, string> = {};
    const storedTd = liveMember.pregnancyCare?.tdVisits || {};
    for (const tdId of TD_MILESTONE_IDS) {
      const rec = storedTd[tdId];
      const tag = liveMember.pregnancyCare?.careTags?.[tdId] || liveMember.pregnancyCare?.tags?.[tdId];
      if (rec?.status === 'Given' || tag === 'Given') {
        tdDoneMap[tdId] = true;
        tdDateMap[tdId] = rec?.date ? toIsoDate(rec.date) || rec.date : '';
      }
    }
    setTdChecked(tdDoneMap);
    setTdDates(tdDateMap);

    setDeliveryDate(liveMember.deliveryDate || liveMember.pregnancyCare?.outcomeDate || '');
    setDeliveryOutcome(liveMember.deliveryOutcome);
    setPncDays(Array.isArray(liveMember.pregnancyCare?.pncDays) ? liveMember.pregnancyCare!.pncDays : []);
    const pncDateMap: Record<number, string> = {};
    const storedPnc = liveMember.pregnancyCare?.pncVisits || {};
    for (const day of [3, 7, 14, 21, 28, 42]) {
      const rec = storedPnc[String(day)] || storedPnc[`D${day}`] || storedPnc[`PNC-D${day}`];
      if (rec?.date) {
        pncDateMap[day] = toIsoDate(rec.date) || rec.date;
      }
    }
    setPncDates(pncDateMap);
    setCareTags(liveMember.pregnancyCare?.careTags || {});
  }, [liveMember?.id, visible]);

  if (!liveMember || !timeline) return null;

  const handleLmpChange = (val: string) => {
    setLmpInput(val);
    const parsed = parseClinicalDate(val);
    if (parsed) {
      setEddInput(toIsoDate(calculateEdd(parsed)) || '');
    }
  };

  const toggleAncDone = (num: 1 | 2 | 3 | 4) => {
    setAncChecked((prev) => {
      const nextOn = !prev[num];
      return { ...prev, [num]: nextOn };
    });
  };

  const toggleTdDone = (tdId: string) => {
    setTdChecked((prev) => ({ ...prev, [tdId]: !prev[tdId] }));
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
    if (canAuthoriseHrp && formalHrp && !hrpRecordedBy.trim()) {
      setError(
        tr(
          'High-risk pregnancy status can only be saved with the authorising clinician / ANM / CHO name.',
          'उच्च-जोखीम गर्भधारणा स्थिती नोंदवण्यासाठी प्रमाणित करणाऱ्या ANM / वैद्यकीय अधिकाऱ्याचे नाव आवश्यक आहे.'
        )
      );
      return;
    }

    // Validate completion ISO dates for checked ANC, Td, and PNC milestones
    for (const num of [1, 2, 3, 4] as const) {
      if (ancChecked[num] && !isStrictIsoDate(ancDates[num] || '')) {
        setError(
          tr(
            `Enter actual completion date (YYYY-MM-DD) for ANC-${num}.`,
            `ANC-${num} पूर्ण झाल्याची खरी तारीख (YYYY-MM-DD) नोंदवा.`
          )
        );
        return;
      }
    }
    for (const tdId of TD_MILESTONE_IDS) {
      if (tdChecked[tdId] && !isStrictIsoDate(tdDates[tdId] || '')) {
        setError(
          tr(
            `Enter actual completion date (YYYY-MM-DD) for ${tdId}.`,
            `${tdId} दिल्याची खरी तारीख (YYYY-MM-DD) नोंदवा.`
          )
        );
        return;
      }
    }
    for (const day of pncDays) {
      if (!isStrictIsoDate(pncDates[day] || '')) {
        setError(
          tr(
            `Enter actual completion date (YYYY-MM-DD) for HBNC Day ${day}.`,
            `HBNC दिवस ${day} पूर्ण झाल्याची खरी तारीख (YYYY-MM-DD) नोंदवा.`
          )
        );
        return;
      }
    }

    if (deliveryDate.trim() && !parseClinicalDate(deliveryDate.trim())) {
      setError(
        tr(
          'Enter a valid delivery date (YYYY-MM-DD).',
          'कृपया प्रसूतीची योग्य तारीख (YYYY-MM-DD) नोंदवा.'
        )
      );
      return;
    }
    if (deliveryOutcome && !deliveryDate.trim()) {
      setError(
        tr(
          'Record Verification Required: Enter actual delivery date before scheduling HBNC visits.',
          'नोंद पडताळणी आवश्यक: HBNC गृहभेटींचे वेळापत्रक ठरवण्यापूर्वी प्रसूतीची खरी तारीख नोंदवा.'
        )
      );
      return;
    }

    setSaving(true);
    try {
      // Fresh per-mutation GPS validation at exact submit time (never reuse cached proximity)
      const locCheck = await validateProximityToFamily(family?.location);
      setProximity(locCheck);
      if (!locCheck.valid) {
        // Draft stays untouched!
        setError(locCheck.message);
        return;
      }

      const nowIso = new Date().toISOString();
      const existingVisits = [...(liveMember.pregnancyCare?.ancVisits || [])];
      const byNum = new Map(existingVisits.map((v) => [v.visitNumber, v]));
      ([1, 2, 3, 4] as const).forEach((num) => {
        if (ancChecked[num] && ancDates[num]?.trim()) {
          const prev = byNum.get(num);
          byNum.set(num, {
            ...(prev || {}),
            visitNumber: num,
            date: ancDates[num].trim(),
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

      const nextTdVisits: Record<string, { status: CareTagStatus; date?: string }> = {};
      const nextCareTags: Record<string, CareTagStatus> = { ...careTags };
      for (const tdId of TD_MILESTONE_IDS) {
        if (tdChecked[tdId] && tdDates[tdId]?.trim()) {
          nextTdVisits[tdId] = { status: 'Given', date: tdDates[tdId].trim() };
          nextCareTags[tdId] = 'Given';
        } else {
          delete nextCareTags[tdId];
        }
      }

      const nextPncVisits: Record<string, { status: CareTagStatus; date?: string }> = {};
      for (const day of pncDays) {
        nextPncVisits[String(day)] = { status: 'Given', date: pncDates[day].trim() };
      }

      const normalizedDeliveryDate = deliveryDate.trim()
        ? toIsoDate(deliveryDate.trim()) || deliveryDate.trim()
        : undefined;
      const hasDelivered = Boolean(deliveryOutcome || normalizedDeliveryDate);
      const prevHighRisk = (liveMember.pregnancyCare?.highRiskFactors || []).filter(
        (f) => f !== 'Suspected High-Risk Screening Alert'
      );
      if (screeningAlert) {
        prevHighRisk.push('Suspected High-Risk Screening Alert');
      }

      const nextCare: PregnancyCareRecord = {
        ...(liveMember.pregnancyCare || {}),
        careTags: nextCareTags,
        ancVisits: Array.from(byNum.values()),
        tdVisits: nextTdVisits,
        pncDays,
        pncVisits: nextPncVisits,
        screeningAlert,
        screeningAlertAt: screeningAlert ? liveMember.pregnancyCare?.screeningAlertAt || nowIso : undefined,
        highRiskFactors: prevHighRisk.length > 0 ? prevHighRisk : undefined,
        outcome:
          deliveryOutcome === 'live_birth' || deliveryOutcome === 'stillbirth'
            ? 'Delivered'
            : deliveryOutcome === 'miscarriage' || deliveryOutcome === 'abortion'
            ? 'Abortion'
            : 'Ongoing',
        outcomeDate: normalizedDeliveryDate,
        updatedAt: nowIso,
      };

      const wasAlertActive = Boolean(
        liveMember.screeningAlert || liveMember.pregnancyCare?.screeningAlert
      );

      await updatePregnancyCare(
        liveMember.id,
        {
          isPregnant: hasDelivered ? false : true,
          pregnancyRegistrationDate: regDate.trim() || undefined,
          lmpDate: lmpInput.trim() || undefined,
          expectedDeliveryDate: eddInput.trim() || undefined,
          ...(canAuthoriseHrp
            ? {
                isHrp: formalHrp,
                hrpRecordedBy: formalHrp ? hrpRecordedBy.trim() : undefined,
                hrpReviewedBy: user?.name || user?.role,
              }
            : {}),
          screeningAlert,
          screeningAlertAt: screeningAlert ? liveMember.screeningAlertAt || nowIso : undefined,
          deliveryDate: normalizedDeliveryDate,
          deliveryOutcome,
          pregnancyCare: nextCare,
        },
        locCheck.evidence
      );

      if (screeningAlert && !wasAlertActive) {
        await createReferralToCho({
          familyUnitId: liveMember.familyUnitId,
          familyMemberId: liveMember.id,
          name: liveMember.name,
          phone: liveMember.phone,
          houseNumber: family?.houseNumber,
          villageName: family?.areaName || family?.villageName,
          reason:
            referralNote.trim() ||
            'Suspected High-Risk Pregnancy Screening Alert (ANM/CHO review required)',
        });
      }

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
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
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
                steps={timeline.milestones.slice(0, 7).map((m) => ({
                  key: m.id,
                  label:
                    timeline.phase === 'POSTNATAL'
                      ? m.id.replace('PNC-', '')
                      : m.id.replace('ANC-', 'ANC '),
                  status:
                    m.status === 'Completed'
                      ? 'done'
                      : m.status === 'Overdue' || m.status === 'Record Verification Required'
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

            {/* Verification Alert (e.g. missing delivery date on postnatal record) */}
            {timeline.verificationIssueEn ? (
              <View style={styles.alertBox}>
                <ShieldAlert size={16} color="#B91C1C" />
                <Text style={[styles.alertText, { color: color.redText, fontWeight: '700' }]}>
                  {tr(timeline.verificationIssueEn, timeline.verificationIssueMr || timeline.verificationIssueEn)}
                </Text>
              </View>
            ) : null}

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

            {/* Read-only Formal HRP + Suspected High-Risk Screening Alert Toggle */}
            <View style={styles.cardBox}>
              <Text style={styles.checkTitle}>
                {tr('Formal High-Risk Pregnancy (HRP) Status', 'अधिकृत उच्च-जोखीम गर्भधारणा (HRP) स्थिती')}
              </Text>
              <Text style={styles.checkSub}>
                {liveMember.isHrp
                  ? tr(
                      `Formally diagnosed HRP${liveMember.hrpRecordedBy ? ` (${liveMember.hrpRecordedBy})` : ''}.`,
                      `अधिकृत HRP नोंदवलेले${liveMember.hrpRecordedBy ? ` (${liveMember.hrpRecordedBy})` : ''}.`
                    )
                  : tr(
                      'Not formally diagnosed as HRP. Only CHO / ANM can authorise formal HRP status.',
                      'अधिकृत HRP नोंदवलेले नाही. केवळ CHO / ANM अधिकृत HRP नोंदवू शकतात.'
                    )}
              </Text>

              {canAuthoriseHrp ? (
                <>
                  <TouchableOpacity onPress={() => setFormalHrp(!formalHrp)} style={styles.checkRow}>
                    <View style={[styles.checkbox, formalHrp && styles.checkboxDanger]}>
                      {formalHrp ? <Check size={14} color="#FFF" /> : null}
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.checkTitle}>
                        {tr('Authorise Formal HRP Status (CHO / ANM)', 'अधिकृत HRP स्थिती प्रमाणित करा (CHO / ANM)')}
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
                </>
              ) : null}

              <TouchableOpacity onPress={() => setScreeningAlert(!screeningAlert)} style={styles.checkRow}>
                <View style={[styles.checkbox, screeningAlert && styles.checkboxWarn]}>
                  {screeningAlert ? <Check size={14} color="#FFF" /> : null}
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.checkTitle}>
                    {tr('Suspected High-Risk Screening Alert', 'उच्च-जोखीम संशय तपासणी इशारा')}
                  </Text>
                  <Text style={styles.checkSub}>
                    {tr(
                      'Creates an ANM/CHO review referral without setting formal HRP diagnosis.',
                      'अधिकृत HRP न लावता ANM/CHO तपासणीसाठी संदर्भ इशारा पाठवते.'
                    )}
                  </Text>
                </View>
              </TouchableOpacity>
            </View>

            {/* Milestones Checklist */}
            <Text style={styles.sectionTitle}>
              {timeline.phase === 'POSTNATAL'
                ? tr('Postnatal Care (HBNC) Visits', 'प्रसूतीपश्चात गृहभेट टप्पे')
                : tr('ANC & Td Care Milestones', 'प्रसूतीपूर्व व टीडी तपासणी टप्पे')}
            </Text>

            {timeline.phase !== 'POSTNATAL' ? (
              <View style={{ gap: 8 }}>
                {timeline.milestones
                  .filter((ms) => ms.id.startsWith('ANC-'))
                  .map((ms, idx) => {
                    const num = (idx + 1) as 1 | 2 | 3 | 4;
                    const checked = Boolean(ancChecked[num]);
                    const doneDate = ancDates[num] || '';
                    return (
                      <View key={ms.id} style={[styles.msCardCol, checked && styles.msCardDone]}>
                        <TouchableOpacity onPress={() => toggleAncDone(num)} style={styles.msTopRow}>
                          <View style={{ flex: 1 }}>
                            <Text style={styles.msTitle}>{tr(ms.titleEn, ms.titleMr)}</Text>
                            <Text style={styles.msSub}>
                              {checked && doneDate
                                ? `${tr('Completed:', 'पूर्ण:')} ${doneDate}`
                                : `${tr(ms.windowLabelEn, ms.windowLabelMr)}${
                                    ms.dueDateIso ? ` • ${tr('Due', 'देय')}: ${ms.dueDateIso}` : ''
                                  } • ${ms.status}`}
                            </Text>
                          </View>
                          <View style={[styles.checkbox, checked && styles.checkboxOk]}>
                            {checked ? <Check size={14} color="#FFF" /> : null}
                          </View>
                        </TouchableOpacity>
                        {checked ? (
                          <TextInput
                            value={doneDate}
                            onChangeText={(v) => setAncDates((prev) => ({ ...prev, [num]: v }))}
                            placeholder={tr('Completed Date (YYYY-MM-DD)', 'पूर्ण तारीख (YYYY-MM-DD)')}
                            style={styles.input}
                          />
                        ) : null}
                      </View>
                    );
                  })}

                <Text style={styles.sectionTitle}>{tr('Maternal Td Vaccination Milestones', 'माता टीडी लसीकरण टप्पे')}</Text>
                {timeline.milestones
                  .filter((ms) => ms.id.startsWith('Td-'))
                  .map((ms) => {
                    const checked = Boolean(tdChecked[ms.id]);
                    const doneDate = tdDates[ms.id] || '';
                    return (
                      <View key={ms.id} style={[styles.msCardCol, checked && styles.msCardDone]}>
                        <TouchableOpacity onPress={() => toggleTdDone(ms.id)} style={styles.msTopRow}>
                          <View style={{ flex: 1 }}>
                            <Text style={styles.msTitle}>{tr(ms.titleEn, ms.titleMr)}</Text>
                            <Text style={styles.msSub}>
                              {checked && doneDate
                                ? `${tr('Completed:', 'पूर्ण:')} ${doneDate}`
                                : `${tr(ms.windowLabelEn, ms.windowLabelMr)}${
                                    ms.dueDateIso ? ` • ${tr('Due', 'देय')}: ${ms.dueDateIso}` : ''
                                  } • ${ms.status}`}
                            </Text>
                          </View>
                          <View style={[styles.checkbox, checked && styles.checkboxOk]}>
                            {checked ? <Check size={14} color="#FFF" /> : null}
                          </View>
                        </TouchableOpacity>
                        {checked ? (
                          <TextInput
                            value={doneDate}
                            onChangeText={(v) => setTdDates((prev) => ({ ...prev, [ms.id]: v }))}
                            placeholder={tr('Completed Date (YYYY-MM-DD)', 'पूर्ण तारीख (YYYY-MM-DD)')}
                            style={styles.input}
                          />
                        ) : null}
                      </View>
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
              <View style={{ gap: 8 }}>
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
                {pncDays.map((day) => (
                  <View key={`pnc-date-${day}`}>
                    <Text style={styles.lbl}>
                      {tr(`Day ${day} Visit Completed Date (YYYY-MM-DD)`, `दिवस ${day} भेट पूर्ण तारीख (YYYY-MM-DD)`)}
                    </Text>
                    <TextInput
                      value={pncDates[day] || ''}
                      onChangeText={(v) => setPncDates((prev) => ({ ...prev, [day]: v }))}
                      placeholder="YYYY-MM-DD"
                      style={styles.input}
                    />
                  </View>
                ))}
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
  checkboxWarn: { borderColor: color.amber, backgroundColor: color.amber },
  checkboxOk: { borderColor: color.green, backgroundColor: color.green },
  checkTitle: { fontSize: 13, fontWeight: '700', color: color.ink, lineHeight: 19 },
  checkSub: { fontSize: 12, color: color.muted, marginTop: 2, lineHeight: 17 },
  msCardCol: {
    borderWidth: 1,
    borderColor: color.line,
    borderRadius: 10,
    padding: 12,
    gap: 8,
    backgroundColor: color.surface,
  },
  msTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minHeight: 40,
  },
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
