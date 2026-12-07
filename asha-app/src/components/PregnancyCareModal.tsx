/**
 * Interactive DB-Backed Pregnancy Care & High-Risk Card (mirrors ChildVaccinationModal UX).
 *
 * - Dynamic Month, Trimester, EDD & Delivery Near calculation via calculatePregnancyMetrics()
 * - Dynamic High-Risk (HRP) detection from recorded Hb, BP, Age, or manual HRP mark
 * - Instant 1-tap ANC & Medicine tags ('Not Given' -> 'Given' -> 'Due' -> 'Not Given')
 *   with optimistic UI state and debounced background SyncService sync.
 * - Strictly English + Marathi (EN + MR).
 */
import React, { useEffect, useMemo, useState } from 'react';
import {
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { Baby, Check, Clock, AlertCircle, ShieldAlert, X, Calendar, HeartPulse } from 'lucide-react-native';
import { CareTagStatus, FamilyMember } from '../types/storage';
import { useLanguage } from '../context/LanguageContext';
import { useOfflineData } from '../context/OfflineDataContext';
import {
  calculateEdd,
  calculatePregnancyMetrics,
  formatClinicalDate,
  parseClinicalDate,
  PregnancyRiskCode,
  toIsoDate,
} from '../services/maternalMath';
import { sanitizeDecimal } from '../services/formValidation';
import { Colors } from '../theme/colors';
import { useTr } from '../ui/useTr';

interface PregnancyCareModalProps {
  visible: boolean;
  member: FamilyMember | null;
  onClose: () => void;
}

interface CareTagItem {
  code: string;
  nameEn: string;
  nameMr: string;
}

interface CareSection {
  titleEn: string;
  titleMr: string;
  items: CareTagItem[];
}

const CARE_SECTIONS: CareSection[] = [
  {
    titleEn: 'ANC Check-ups & TT / Td',
    titleMr: 'ANC तपासणी व टीटी / टीडी लस',
    items: [
      { code: 'ANC-1', nameEn: 'ANC Check-up 1 (1st Trimester)', nameMr: 'ANC तपासणी १ (पहिली तिमाही)' },
      { code: 'ANC-2', nameEn: 'ANC Check-up 2 (14–26 wks)', nameMr: 'ANC तपासणी २ (१४–२६ आठवडे)' },
      { code: 'ANC-3', nameEn: 'ANC Check-up 3 (28–34 wks)', nameMr: 'ANC तपासणी ३ (२८–३४ आठवडे)' },
      { code: 'ANC-4', nameEn: 'ANC Check-up 4 (36+ wks)', nameMr: 'ANC तपासणी ४ (३६+ आठवडे)' },
      { code: 'Td-1', nameEn: 'Td / TT Dose 1', nameMr: 'टीडी / टीटी पहिला डोस (Td-1)' },
      { code: 'Td-2', nameEn: 'Td / TT Dose 2 / Booster', nameMr: 'टीडी / टीटी दुसरा डोस (Td-2)' },
    ],
  },
  {
    titleEn: 'Medicines & Lab Tests',
    titleMr: 'औषधे व प्रयोगशाळा तपासणी',
    items: [
      { code: 'IFA', nameEn: 'IFA (Iron-Folic Acid Tablets)', nameMr: 'आयएफए गोळ्या (लोह-फॉलिक अ‍ॅसिड)' },
      { code: 'Calcium', nameEn: 'Calcium + Vit D3 Tablets', nameMr: 'कॅल्शियम गोळ्या' },
      { code: 'Urine Test', nameEn: 'Urine Albumin / Sugar Test', nameMr: 'लघवी तपासणी (अल्ब्युमिन/साखर)' },
      { code: 'USG', nameEn: 'Ultrasound (Sonography)', nameMr: 'सोनोग्राफी (USG)' },
      { code: 'Blood Sugar', nameEn: 'GDM / Blood Sugar Test', nameMr: 'रक्तातील साखर तपासणी' },
    ],
  },
];

export const PregnancyCareModal: React.FC<PregnancyCareModalProps> = ({
  visible,
  member,
  onClose,
}) => {
  const tr = useTr();
  const { language } = useLanguage();
  const { updatePregnancyCare } = useOfflineData();
  const isMr = language === 'mr';

  const [localTags, setLocalTags] = useState<Record<string, CareTagStatus>>({});
  const [lmpInput, setLmpInput] = useState('');
  const [eddInput, setEddInput] = useState('');
  const [hbInput, setHbInput] = useState('');
  const [bpInput, setBpInput] = useState('');
  const [hrpFlag, setHrpFlag] = useState(false);
  const [vitalsSaved, setVitalsSaved] = useState(false);

  useEffect(() => {
    if (!visible || !member) return;
    setLocalTags({ ...(member.pregnancyCare?.tags || {}) });
    const parsedLmp = parseClinicalDate(member.lmpDate);
    const parsedEdd = parseClinicalDate(member.expectedDeliveryDate);
    setLmpInput(parsedLmp ? formatClinicalDate(parsedLmp) : member.lmpDate || '');
    setEddInput(parsedEdd ? formatClinicalDate(parsedEdd) : member.expectedDeliveryDate || '');
    setHbInput(member.pregnancyCare?.hb != null ? String(member.pregnancyCare.hb) : '');
    setBpInput(member.pregnancyCare?.bp || '');
    setHrpFlag(Boolean(member.isHrp));
    setVitalsSaved(false);
  }, [visible, member?.id]);

  const metrics = useMemo(
    () =>
      calculatePregnancyMetrics({
        lmpDate: lmpInput,
        expectedDeliveryDate: eddInput,
        isHrp: hrpFlag,
        hb: hbInput,
        bp: bpInput,
        age: member?.age,
      }),
    [lmpInput, eddInput, hrpFlag, hbInput, bpInput, member?.age]
  );

  if (!member) return null;

  const riskLabel = (code: PregnancyRiskCode): string => {
    switch (code) {
      case 'hrp_flag':
        return tr('HRP Marked', 'उच्च जोखीम नोंद');
      case 'severe_anemia':
        return tr('Severe Anemia (Hb < 7)', 'तीव्र रक्तक्षय (Hb < ७)');
      case 'anemia':
        return tr('Low Hb (< 11 g/dL)', 'कमी हिमोग्लोबिन (< ११)');
      case 'hypertension':
        return tr('High BP (≥ 140/90)', 'उच्च रक्तदाब (≥ १४०/९०)');
      case 'teen_pregnancy':
        return tr('Age < 18 yrs', 'वय १८ पेक्षा कमी');
      case 'advanced_maternal_age':
        return tr('Age > 35 yrs', 'वय ३५ पेक्षा जास्त');
    }
  };

  const handleToggleTag = (code: string) => {
    const current = localTags[code] || 'Not Given';
    const next: CareTagStatus = current === 'Given' ? 'Due' : current === 'Due' ? 'Not Given' : 'Given';
    const nextTags = { ...localTags, [code]: next };
    setLocalTags(nextTags);

    const parsedHb = hbInput.trim() ? Number(hbInput) : undefined;
    updatePregnancyCare(member.id, {
      lmpDate: toIsoDate(lmpInput) || undefined,
      expectedDeliveryDate: toIsoDate(eddInput) || (metrics.edd ? toIsoDate(formatClinicalDate(metrics.edd)) || undefined : undefined),
      isHrp: hrpFlag,
      pregnancyCare: {
        ...(member.pregnancyCare || {}),
        tags: nextTags,
        ...(parsedHb != null && Number.isFinite(parsedHb) ? { hb: parsedHb } : {}),
        ...(bpInput.trim() ? { bp: bpInput.trim() } : {}),
        highRiskFactors: metrics.riskReasons,
      },
    }).catch(() => {});
  };

  const handleLmpChange = (val: string) => {
    const cleaned = val.replace(/[^0-9/\-]/g, '');
    setLmpInput(cleaned);
    setVitalsSaved(false);
    const parsed = parseClinicalDate(cleaned);
    if (parsed) {
      setEddInput(formatClinicalDate(calculateEdd(parsed)));
    }
  };

  const handleToggleHrp = () => {
    const nextHrp = !hrpFlag;
    setHrpFlag(nextHrp);
    const parsedHb = hbInput.trim() ? Number(hbInput) : undefined;
    updatePregnancyCare(member.id, {
      isHrp: nextHrp,
      pregnancyCare: {
        ...(member.pregnancyCare || {}),
        tags: localTags,
        ...(parsedHb != null && Number.isFinite(parsedHb) ? { hb: parsedHb } : {}),
        ...(bpInput.trim() ? { bp: bpInput.trim() } : {}),
        highRiskFactors: metrics.riskReasons,
      },
    }).catch(() => {});
  };

  const handleSaveDetails = async () => {
    const parsedHb = hbInput.trim() ? Number(hbInput) : undefined;
    await updatePregnancyCare(member.id, {
      lmpDate: toIsoDate(lmpInput) || undefined,
      expectedDeliveryDate:
        toIsoDate(eddInput) ||
        (metrics.edd ? toIsoDate(formatClinicalDate(metrics.edd)) || undefined : undefined),
      isHrp: hrpFlag,
      pregnancyCare: {
        ...(member.pregnancyCare || {}),
        tags: localTags,
        hb: parsedHb != null && Number.isFinite(parsedHb) ? parsedHb : undefined,
        bp: bpInput.trim() || undefined,
        highRiskFactors: metrics.riskReasons,
      },
    });
    setVitalsSaved(true);
  };

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.modalOverlay}>
        <View style={styles.modalContent}>
          <View style={styles.modalHeader}>
            <View style={{ flex: 1 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <Baby size={20} color={Colors.primary} />
                <Text style={styles.modalTitle}>{member.name}</Text>
              </View>
              <Text style={styles.modalSub}>
                {tr('Pregnancy care & ANC card', 'गर्भधारणा सेवा व ANC कार्ड')}
                {member.age != null ? ` • ${member.age} ${tr('yrs', 'वर्षे')}` : ''}
              </Text>
            </View>
            <TouchableOpacity onPress={onClose} style={styles.closeBtn} activeOpacity={0.7}>
              <X size={22} color={Colors.textSecondary} />
            </TouchableOpacity>
          </View>

          <ScrollView contentContainerStyle={styles.scrollBody} keyboardShouldPersistTaps="handled">
            {/* Dynamic status card */}
            <View style={styles.summaryGrid}>
              <View style={styles.summaryTile}>
                <Text style={styles.metaLabel}>{tr('Month', 'महिना')}</Text>
                <Text style={styles.summaryVal}>
                  {metrics.pregnancyMonth != null ? `${metrics.pregnancyMonth}/9` : '—'}
                </Text>
              </View>
              <View style={styles.summaryTile}>
                <Text style={styles.metaLabel}>{tr('Trimester', 'तिमाही')}</Text>
                <Text style={styles.summaryVal}>
                  {metrics.trimester != null ? `${metrics.trimester}` : '—'}
                </Text>
              </View>
              <View style={styles.summaryTile}>
                <Text style={styles.metaLabel}>EDD</Text>
                <Text style={styles.summaryVal}>
                  {metrics.edd ? formatClinicalDate(metrics.edd) : '—'}
                </Text>
              </View>
            </View>

            {metrics.isDeliveryNear ? (
              <View style={styles.nearBanner}>
                <Calendar size={16} color="#B91C1C" />
                <Text style={styles.nearText}>
                  {tr('Delivery near', 'प्रसूती जवळ')}
                  {metrics.daysToEdd != null
                    ? metrics.daysToEdd >= 0
                      ? ` • ${metrics.daysToEdd} ${tr('days left', 'दिवस बाकी')}`
                      : ` • ${tr('EDD passed', 'तारीख उलटली')}`
                    : ''}
                </Text>
              </View>
            ) : null}

            {/* High Risk banner + toggle */}
            <View style={[styles.hrpCard, metrics.isHighRisk && styles.hrpCardActive]}>
              <View style={styles.hrpHeader}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flex: 1 }}>
                  <ShieldAlert size={18} color={metrics.isHighRisk ? '#DC2626' : Colors.textSecondary} />
                  <Text style={[styles.hrpTitle, metrics.isHighRisk && { color: '#991B1B' }]}>
                    {metrics.isHighRisk
                      ? tr('High Risk (HRP)', 'उच्च जोखीम (HRP)')
                      : tr('Normal risk', 'सामान्य स्थिती')}
                  </Text>
                </View>
                <TouchableOpacity
                  style={[styles.hrpToggleBtn, hrpFlag && styles.hrpToggleActive]}
                  onPress={handleToggleHrp}
                  activeOpacity={0.75}
                >
                  <Text style={[styles.hrpToggleText, hrpFlag && { color: '#FFFFFF' }]}>
                    {hrpFlag ? tr('HRP: ON', 'HRP: होय') : tr('Mark HRP', 'HRP नोंदवा')}
                  </Text>
                </TouchableOpacity>
              </View>
              {metrics.riskReasons.length > 0 ? (
                <View style={styles.riskChipWrap}>
                  {metrics.riskReasons.map((code) => (
                    <View key={code} style={styles.riskChip}>
                      <HeartPulse size={12} color="#B91C1C" />
                      <Text style={styles.riskChipText}>{riskLabel(code)}</Text>
                    </View>
                  ))}
                </View>
              ) : null}
            </View>

            {/* Dates & Vitals */}
            <View style={styles.vitalsCard}>
              <View style={styles.twoCol}>
                <View style={styles.inputCol}>
                  <Text style={styles.inputLabel}>{tr('LMP (DD/MM/YYYY)', 'LMP तारीख')}</Text>
                  <TextInput
                    style={styles.smallInput}
                    value={lmpInput}
                    onChangeText={handleLmpChange}
                    placeholder="DD/MM/YYYY"
                    maxLength={10}
                    keyboardType="numbers-and-punctuation"
                  />
                </View>
                <View style={styles.inputCol}>
                  <Text style={styles.inputLabel}>{tr('EDD (DD/MM/YYYY)', 'EDD तारीख')}</Text>
                  <TextInput
                    style={styles.smallInput}
                    value={eddInput}
                    onChangeText={(v) => { setEddInput(v.replace(/[^0-9/\-]/g, '')); setVitalsSaved(false); }}
                    placeholder="DD/MM/YYYY"
                    maxLength={10}
                    keyboardType="numbers-and-punctuation"
                  />
                </View>
              </View>
              <View style={[styles.twoCol, { marginTop: 8 }]}>
                <View style={styles.inputCol}>
                  <Text style={styles.inputLabel}>{tr('Hb (g/dL)', 'हिमोग्लोबिन (Hb)')}</Text>
                  <TextInput
                    style={styles.smallInput}
                    value={hbInput}
                    onChangeText={(v) => { setHbInput(sanitizeDecimal(v)); setVitalsSaved(false); }}
                    placeholder="11.5"
                    keyboardType="decimal-pad"
                    maxLength={5}
                  />
                </View>
                <View style={styles.inputCol}>
                  <Text style={styles.inputLabel}>{tr('BP (mmHg)', 'रक्तदाब (BP)')}</Text>
                  <TextInput
                    style={styles.smallInput}
                    value={bpInput}
                    onChangeText={(v) => { setBpInput(v.replace(/[^0-9/]/g, '')); setVitalsSaved(false); }}
                    placeholder="120/80"
                    maxLength={7}
                  />
                </View>
              </View>
              <TouchableOpacity style={styles.saveVitalsBtn} onPress={handleSaveDetails} activeOpacity={0.8}>
                <Text style={styles.saveVitalsText}>
                  {vitalsSaved
                    ? tr('Details saved ✓', 'तपशील जतन झाले ✓')
                    : tr('Save dates & vitals', 'तारीख व तपासणी जतन करा')}
                </Text>
              </TouchableOpacity>
            </View>

            {/* Instant 1-tap instruction banner */}
            <View style={styles.instructionBanner}>
              <Text style={styles.instructionText}>
                {tr(
                  'Tap any item once to cycle: Given → Due → Not given',
                  'स्थिती बदलण्यासाठी टॅप करा: दिली → देय → दिली नाही'
                )}
              </Text>
            </View>

            {/* Instant-tap ANC & Medicine Tags */}
            {CARE_SECTIONS.map((sec) => (
              <View key={sec.titleEn} style={styles.stageBlock}>
                <View style={styles.stageHeader}>
                  <Text style={styles.stageTitle}>{isMr ? sec.titleMr : sec.titleEn}</Text>
                </View>
                {sec.items.map((item) => {
                  const status: CareTagStatus = localTags[item.code] || 'Not Given';
                  const isGiven = status === 'Given';
                  const isDue = status === 'Due';
                  return (
                    <Pressable
                      key={item.code}
                      onPress={() => handleToggleTag(item.code)}
                      style={({ pressed }) => [
                        styles.tagRow,
                        isGiven && styles.tagRowGiven,
                        isDue && styles.tagRowDue,
                        pressed && { opacity: 0.78 },
                      ]}
                    >
                      <View style={{ flex: 1 }}>
                        <Text style={styles.tagName}>{isMr ? item.nameMr : item.nameEn}</Text>
                        <Text style={styles.tagCode}>{item.code}</Text>
                      </View>
                      <View
                        style={[
                          styles.statusPill,
                          isGiven ? styles.pillGiven : isDue ? styles.pillDue : styles.pillNotGiven,
                        ]}
                      >
                        {isGiven ? (
                          <>
                            <Check size={12} color="#15803D" style={{ marginRight: 4 }} />
                            <Text style={styles.textGiven}>{tr('Given', 'दिली')}</Text>
                          </>
                        ) : isDue ? (
                          <>
                            <Clock size={12} color="#B45309" style={{ marginRight: 4 }} />
                            <Text style={styles.textDue}>{tr('Due', 'देय')}</Text>
                          </>
                        ) : (
                          <>
                            <AlertCircle size={12} color="#B91C1C" style={{ marginRight: 4 }} />
                            <Text style={styles.textNotGiven}>{tr('Not given', 'दिली नाही')}</Text>
                          </>
                        )}
                      </View>
                    </Pressable>
                  );
                })}
              </View>
            ))}
          </ScrollView>

          <TouchableOpacity style={styles.doneBtn} onPress={onClose} activeOpacity={0.85}>
            <Text style={styles.doneBtnText}>{tr('Done (Close)', 'पूर्ण (बंद करा)')}</Text>
          </TouchableOpacity>
        </View>
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  modalOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', justifyContent: 'flex-end' },
  modalContent: {
    backgroundColor: '#FFFFFF',
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    paddingTop: 18,
    paddingHorizontal: 16,
    paddingBottom: 24,
    maxHeight: '92%',
  },
  modalHeader: { flexDirection: 'row', alignItems: 'center', marginBottom: 10 },
  modalTitle: { fontSize: 17, fontWeight: '700', color: Colors.textPrimary },
  modalSub: { fontSize: 12, color: Colors.textSecondary, marginTop: 2 },
  closeBtn: { padding: 6 },
  scrollBody: { paddingBottom: 16, gap: 10 },
  summaryGrid: { flexDirection: 'row', gap: 8 },
  summaryTile: {
    flex: 1,
    backgroundColor: '#F8FAFC',
    borderRadius: 8,
    paddingVertical: 8,
    paddingHorizontal: 10,
    borderWidth: 1,
    borderColor: Colors.border,
  },
  metaLabel: { fontSize: 11, color: Colors.textSecondary },
  summaryVal: { fontSize: 14, fontWeight: '800', color: Colors.textPrimary, marginTop: 2 },
  nearBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#FEE2E2',
    borderColor: '#FCA5A5',
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  nearText: { fontSize: 12, fontWeight: '700', color: '#991B1B' },
  hrpCard: {
    backgroundColor: '#F9FAFB',
    borderWidth: 1,
    borderColor: Colors.border,
    borderRadius: 10,
    padding: 10,
    gap: 8,
  },
  hrpCardActive: { backgroundColor: '#FEF2F2', borderColor: '#FECACA' },
  hrpHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  hrpTitle: { fontSize: 13, fontWeight: '700', color: Colors.textPrimary },
  hrpToggleBtn: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: Colors.border,
    backgroundColor: '#FFFFFF',
  },
  hrpToggleActive: { backgroundColor: '#DC2626', borderColor: '#DC2626' },
  hrpToggleText: { fontSize: 11, fontWeight: '700', color: Colors.textPrimary },
  riskChipWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  riskChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
    backgroundColor: '#FEE2E2',
  },
  riskChipText: { fontSize: 11, fontWeight: '700', color: '#991B1B' },
  vitalsCard: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: Colors.border,
    borderRadius: 10,
    padding: 10,
  },
  twoCol: { flexDirection: 'row', gap: 8 },
  inputCol: { flex: 1 },
  inputLabel: { fontSize: 11, fontWeight: '600', color: Colors.textSecondary, marginBottom: 4 },
  smallInput: {
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 8,
    backgroundColor: '#FFFFFF',
    paddingHorizontal: 10,
    paddingVertical: 6,
    fontSize: 13,
    fontWeight: '600',
    color: Colors.textPrimary,
  },
  saveVitalsBtn: {
    marginTop: 10,
    backgroundColor: Colors.primaryLight,
    borderRadius: 8,
    paddingVertical: 8,
    alignItems: 'center',
  },
  saveVitalsText: { fontSize: 12, fontWeight: '700', color: Colors.primary },
  instructionBanner: { backgroundColor: '#EFF6FF', borderRadius: 8, padding: 8 },
  instructionText: { fontSize: 11, color: '#1E40AF' },
  stageBlock: { gap: 6 },
  stageHeader: { backgroundColor: '#F3F4F6', paddingHorizontal: 10, paddingVertical: 5, borderRadius: 6 },
  stageTitle: { fontSize: 12, fontWeight: '700', color: Colors.textSecondary },
  tagRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: Colors.border,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 9,
  },
  tagRowGiven: { backgroundColor: '#F0FDF4', borderColor: '#BBF7D0' },
  tagRowDue: { backgroundColor: '#FFFBEB', borderColor: '#FDE68A' },
  tagName: { fontSize: 13, fontWeight: '600', color: Colors.textPrimary },
  tagCode: { fontSize: 10, color: Colors.textMuted, marginTop: 1 },
  statusPill: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 8, paddingVertical: 4, borderRadius: 6 },
  pillGiven: { backgroundColor: '#DCFCE7' },
  pillDue: { backgroundColor: '#FEF3C7' },
  pillNotGiven: { backgroundColor: '#FEE2E2' },
  textGiven: { fontSize: 11, fontWeight: '700', color: '#15803D' },
  textDue: { fontSize: 11, fontWeight: '700', color: '#B45309' },
  textNotGiven: { fontSize: 11, fontWeight: '700', color: '#B91C1C' },
  doneBtn: { backgroundColor: Colors.primary, paddingVertical: 12, borderRadius: 10, alignItems: 'center', marginTop: 6 },
  doneBtnText: { color: '#FFFFFF', fontSize: 14, fontWeight: '700' },
});
