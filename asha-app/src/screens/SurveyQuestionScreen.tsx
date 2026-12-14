import React, { useEffect, useRef, useState } from 'react';
import { View, Text, StyleSheet, TextInput, Pressable, Alert, Platform } from 'react-native';
import { setBackGuard } from '../navigation/backGuard';
import {
  Volume2,
  Check,
  Mic,
  Square,
  FileText,
  CalendarDays,
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  CircleCheck,
  Info,
} from 'lucide-react-native';
import { AppBar, Screen, Card, Button, IconButton, Field, StatusPill, useTr, color, radius, space, text, type, touch } from '../ui';
import { SpeechEngine } from '../voice/speechEngine';
import { Dictation } from '../voice/dictation';
import { emitVoiceNotice, getTtsDisabledMessage, getVoiceErrorMessage } from '../voice/voiceFeedback';
import { applySpokenValue, type VoiceKind } from '../voice/smartExtract';
import { useLanguage } from '../context/LanguageContext';
import { useOfflineData } from '../context/OfflineDataContext';
import { getStorageWorkerPhone } from '../storage/OfflineStorageService';
import {
  sanitizeDecimal,
  sanitizeInteger,
  validateAdultWeight,
  validateBp,
  validateChildWeight,
  validateHb,
  validateTablets,
} from '../services/formValidation';
import { validateSurveyInput } from '../services/syncValidation';
import {
  FamilyProximityResult,
  validateOrCaptureFamilyLocation,
} from '../services/locationService';
import { LocationGateBanner } from '../components/LocationGateBanner';
import { SpeakButton } from '../components/SpeakButton';
import {
  parseClinicalDate,
  formatClinicalDate,
  calculateEdd,
  gestationalWeeks,
  trimesterFromWeeks,
} from '../services/maternalMath';

interface SurveyQuestionScreenProps {
  onBack: () => void;
  onComplete: () => void;
  familyUnitId?: string;
  familyMemberId?: string;
  memberName?: string;
  formType?: 'PREGNANCY' | 'CHILD' | 'OTHER';
}

interface QuestionDef {
  id: string;
  number: number;
  title: string;
  type: 'binary' | 'options' | 'number' | 'text' | 'dual_number' | 'custom_clinical' | 'date';
  options?: string[];
  fieldKey: string;
  helperText?: string;
}

export const SurveyQuestionScreen: React.FC<SurveyQuestionScreenProps> = ({
  onBack,
  onComplete,
  familyUnitId = '',
  familyMemberId = '',
  memberName = '',
  formType = 'PREGNANCY',
}) => {
  const { language, ttsEnabled, localeCode } = useLanguage();
  const tr = useTr();
  const { families, submitSurvey } = useOfflineData();
  const targetFamily = React.useMemo(
    () => (familyUnitId ? families.find((f) => f.id === familyUnitId) || null : null),
    [families, familyUnitId]
  );
  const [proximity, setProximity] = useState<FamilyProximityResult | null>(null);

  const pregnancyQuestions: QuestionDef[] = [
    {
      id: 'p1',
      number: 1,
      title: tr('Is the woman pregnant? (ANC)', 'स्त्री गरोदर आहे का? (ANC)'),
      type: 'binary',
      fieldKey: 'isPregnant',
      options: [tr('Yes', 'होय'), tr('No', 'नाही')],
    },
    {
      id: 'p_lmp',
      number: 2,
      title: tr('Last menstrual period date (LMP)', 'शेवटची मासिक पाळीची तारीख (LMP)'),
      type: 'date',
      fieldKey: 'lmpDate',
      helperText: tr('EDD = LMP + 9 months + 7 days', 'EDD = LMP + 9 महिने + 7 दिवस'),
    },
    {
      id: 'p2',
      number: 2,
      title: tr('Antenatal check-up (ANC visit)', 'प्रसूतीपूर्व तपासणी (ANC भेट)'),
      type: 'options',
      fieldKey: 'ancVisit',
      options: ['ANC 1', 'ANC 2', 'ANC 3', 'ANC 4', tr('All done', 'सर्व पूर्ण')],
    },
    {
      id: 'p3',
      number: 3,
      title: tr('Td vaccine given?', 'Td लस दिली का?'),
      type: 'binary',
      fieldKey: 'ttGiven',
      options: [tr('✓ Given', '✓ दिली'), tr('✕ Not given', '✕ दिली नाही')],
    },
    {
      id: 'p4',
      number: 4,
      title: tr('BP & Weight', 'बी.पी. व वजन'),
      type: 'custom_clinical',
      fieldKey: 'bpAndWeight',
      helperText: tr('Normal BP: 120/80', 'सामान्य बी.पी.: 120/80'),
    },
    {
      id: 'p5',
      number: 5,
      title: tr('Haemoglobin (g/dL)', 'हिमोग्लोबिन (g/dL)'),
      type: 'number',
      fieldKey: 'hemoglobin',
      helperText: tr('Below 11 → anaemia (high risk)', '11 पेक्षा कमी → रक्तक्षय (उच्च जोखीम)'),
    },
    {
      id: 'p6',
      number: 6,
      title: tr('Urine test', 'लघवी तपासणी'),
      type: 'options',
      fieldKey: 'urine',
      options: [tr('Normal', 'सामान्य'), tr('Abnormal (protein+)', 'असामान्य (प्रथिने+)'), tr('Not tested', 'तपासणी झाली नाही')],
    },
    {
      id: 'p7',
      number: 7,
      title: tr('Abdominal exam done?', 'पोटाची तपासणी झाली का?'),
      type: 'binary',
      fieldKey: 'abdominalExam',
      options: [tr('✓ Done', '✓ केली'), tr('✕ Not done', '✕ केली नाही')],
    },
    {
      id: 'p8',
      number: 8,
      title: tr('IFA & calcium tablets', 'IFA व कॅल्शियम गोळ्या'),
      type: 'dual_number',
      fieldKey: 'tablets',
      helperText: tr('Target: 180 tablets each', 'लक्ष्य: प्रत्येकी 180 गोळ्या'),
    },
    {
      id: 'p9',
      number: 9,
      title: tr('Service status', 'सेवेची स्थिती'),
      type: 'options',
      fieldKey: 'serviceStatus',
      options: [
        tr('✓ Service complete', '✓ सेवा पूर्ण'),
        tr('Beneficiary absent', 'लाभार्थी अनुपस्थित'),
        tr('Beneficiary refused', 'लाभार्थीचा नकार'),
        tr('Hospital referral', 'रुग्णालय संदर्भ'),
      ],
    },
  ];

  const childQuestions: QuestionDef[] = [
    {
      id: 'c1',
      number: 1,
      title: tr('Vaccine given today?', 'आज लस दिली का?'),
      type: 'binary',
      fieldKey: 'vaccineGiven',
      options: [tr('✓ Yes, vaccinated', '✓ होय, लस दिली'), tr('✕ Not given', '✕ दिली नाही')],
    },
    {
      id: 'c2',
      number: 2,
      title: tr('Infant weight (kg)', 'बाळाचे वजन (kg)'),
      type: 'number',
      fieldKey: 'childWeight',
      helperText: tr('Growth monitoring', 'वाढ निरीक्षण'),
    },
    {
      id: 'c3',
      number: 3,
      title: tr('Illness / danger signs', 'आजार / धोक्याची लक्षणे'),
      type: 'options',
      fieldKey: 'childCondition',
      options: [
        tr('Fully healthy', 'पूर्णपणे निरोगी'),
        tr('Cough / cold / fever', 'खोकला / सर्दी / ताप'),
        tr('Diarrhoea (ORS due)', 'जुलाब (ORS देणे आवश्यक)'),
        tr('Serious — referral needed', 'गंभीर — संदर्भ आवश्यक'),
      ],
    },
    {
      id: 'c4',
      number: 4,
      title: tr('Session status (Register 18A)', 'सत्राची स्थिती (रजिस्टर 18 अ)'),
      type: 'options',
      fieldKey: 'childStatus',
      options: [
        tr('✓ Immunisation complete', '✓ लसीकरण पूर्ण'),
        tr('Parents absent', 'पालक अनुपस्थित'),
        tr('Vaccine refused', 'लसीला नकार'),
      ],
    },
  ];

  const otherQuestions: QuestionDef[] = [
    {
      id: 'o1',
      number: 1,
      title: tr('Service type', 'सेवेचा प्रकार'),
      type: 'options',
      fieldKey: 'otherCategory',
      options: [
        tr('Family planning', 'कुटुंब नियोजन'),
        tr('Lactating mother (PNC)', 'स्तनदा माता (PNC)'),
        tr('Adolescent iron (WIFS)', 'किशोरी लोह (WIFS)'),
        tr('NCD screening', 'NCD तपासणी'),
      ],
    },
    {
      id: 'o2',
      number: 2,
      title: tr('Supplies / medicine distribution', 'साहित्य / औषध वाटप'),
      type: 'options',
      fieldKey: 'suppliesGiven',
      options: [
        tr('Chhaya / Antara / condom', 'छाया / अंतरा / निरोध'),
        tr('Iron (WIFS) tablets given', 'लोह (WIFS) गोळ्या दिल्या'),
        tr('Counselling only', 'फक्त समुपदेशन केले'),
        tr('Medicine unavailable', 'औषध उपलब्ध नाही'),
      ],
    },
    {
      id: 'o3',
      number: 3,
      title: tr('Verification (Register 18C)', 'पडताळणी (रजिस्टर 18 स)'),
      type: 'options',
      fieldKey: 'otherStatus',
      options: [
        tr('✓ Service successful', '✓ सेवा यशस्वी'),
        tr('Follow-up next week', 'पुढील आठवड्यात पाठपुरावा'),
        tr('Health centre referral', 'आरोग्य केंद्र संदर्भ'),
      ],
    },
  ];

  const questions = (
    formType === 'CHILD'
      ? childQuestions
      : formType === 'OTHER'
      ? otherQuestions
      : pregnancyQuestions
  ).map((q, i) => ({ ...q, number: i + 1 }));

  const [currentIndex, setCurrentIndex] = useState(0);
  const currentQ = questions[currentIndex];
  const totalQuestions = questions.length;

  // Start empty: unanswered questions must stay unrecorded, never pre-filled with sample clinical values.
  const [answers, setAnswers] = useState<Record<string, any>>({});

  // LMP entry as three large numeric boxes (DD / MM / YYYY); EDD auto-derived by Naegele's rule.
  const [lmpParts, setLmpParts] = useState({ d: '', m: '', y: '' });
  const lmpComplete = lmpParts.d.length > 0 && lmpParts.m.length > 0 && lmpParts.y.length === 4;
  const lmpDate = lmpComplete ? parseClinicalDate(`${lmpParts.d}/${lmpParts.m}/${lmpParts.y}`) : null;
  const lmpWeeks = lmpDate ? gestationalWeeks(lmpDate) : null;
  const lmpIsFuture = lmpDate ? lmpDate.getTime() > Date.now() : false;
  const lmpError: string | null = !lmpComplete
    ? null
    : !lmpDate
    ? tr('Invalid date', 'अवैध तारीख')
    : lmpIsFuture
    ? tr('Date cannot be in the future', 'भविष्यातील तारीख चालणार नाही')
    : lmpWeeks === null
    ? tr('Older than 45 weeks', '45 आठवड्यांपेक्षा जुनी तारीख')
    : null;
  const lmpEdd = lmpDate && !lmpError ? calculateEdd(lmpDate) : null;

  const updateLmpPart = (part: 'd' | 'm' | 'y', raw: string) => {
    const next = { ...lmpParts, [part]: raw.replace(/[^0-9]/g, '') };
    setLmpParts(next);
    const complete = next.d.length > 0 && next.m.length > 0 && next.y.length === 4;
    const parsed = complete ? parseClinicalDate(`${next.d}/${next.m}/${next.y}`) : null;
    const valid = parsed !== null && parsed.getTime() <= Date.now() && gestationalWeeks(parsed) !== null;
    setAnswers((prev) => {
      const { lmpDate: _l, eddDate: _e, ...rest } = prev;
      return valid && parsed
        ? { ...rest, lmpDate: formatClinicalDate(parsed), eddDate: formatClinicalDate(calculateEdd(parsed)) }
        : rest;
    });
  };

  const [isSaving, setIsSaving] = useState(false);
  const [isListening, setIsListening] = useState(false);
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const [clinicalNote, setClinicalNote] = useState('');
  const noteSessionRef = useRef<number | null>(null);
  const manualStopRef = useRef(false);

  useEffect(() => () => {
    if (noteSessionRef.current !== null) Dictation.cancel(noteSessionRef.current);
    SpeechEngine.stop();
  }, []);

  const toggleVoiceRecognition = () => {
    if (isListening) {
      manualStopRef.current = true;
      Dictation.stop();
      setIsListening(false);
      return;
    }
    manualStopRef.current = false;
    setVoiceError(null);
    setIsListening(true);
    let errMsg: string | null = null;
    const speechLang = localeCode;
    noteSessionRef.current = Dictation.start(speechLang, {
      onFinal: (transcript) => {
        errMsg = null;
        setClinicalNote((prev) => {
          const updated =
            applySpokenValue('long', prev, transcript, language) ??
            (prev ? `${prev} ${transcript}` : transcript);
          setAnswers((a) => ({ ...a, clinicalNote: updated, remarks: updated }));
          return updated;
        });
      },
      onError: (code) => {
        if (code === 'aborted') return;
        errMsg = getVoiceErrorMessage(code, speechLang);
      },
      onEnd: (heardSomething) => {
        noteSessionRef.current = null;
        setIsListening(false);
        if (errMsg) {
          setVoiceError(errMsg);
        } else if (!heardSomething && !manualStopRef.current) {
          setVoiceError(getVoiceErrorMessage('no-speech', speechLang));
        }
      },
    });
  };

  const speak = (text: string) => {
    if (!ttsEnabled) {
      const msg = getTtsDisabledMessage(localeCode);
      emitVoiceNotice(msg.title, msg.message, 'amber', true);
      return;
    }
    SpeechEngine.speak(text, localeCode);
  };

  const handleSpeakQuestion = () => {
    speak(`${tr('Question', 'प्रश्न')} ${currentQ.number}: ${currentQ.title}`);
  };

  const handleSpeakOption = (option: string) => {
    speak(option);
  };

  // Range checks per question; blocks Next/Save so impossible values never reach the outbox.
  const [fieldError, setFieldError] = useState<string | null>(null);
  const errorFor = (q: QuestionDef): string | null => {
    switch (q.type) {
      case 'date':
        if (lmpError) return lmpError;
        // Partly typed date (e.g. day only) must be completed or cleared.
        if ((lmpParts.d || lmpParts.m || lmpParts.y) && !lmpComplete) return tr('Enter the full date', 'पूर्ण तारीख लिहा');
        return null;
      case 'custom_clinical':
        return validateBp(answers.bp, tr) || validateAdultWeight(answers.weight, tr);
      case 'number':
        return q.fieldKey === 'hemoglobin'
          ? validateHb(answers.hemoglobin, tr)
          : q.fieldKey === 'childWeight'
          ? validateChildWeight(answers.childWeight, tr)
          : null;
      case 'dual_number':
        return validateTablets(answers.ironTablets, tr) || validateTablets(answers.calciumTablets, tr);
      default:
        return null;
    }
  };

  const handleNext = () => {
    const err = errorFor(currentQ);
    setFieldError(err);
    if (err) return;
    if (currentIndex < totalQuestions - 1) {
      setCurrentIndex(currentIndex + 1);
    }
  };

  const handlePrev = () => {
    setFieldError(null);
    if (currentIndex > 0) {
      setCurrentIndex(currentIndex - 1);
    }
  };

  // Leaving a half-filled form by one stray tap loses everything — ask first.
  const isDirty = Object.keys(answers).length > 0 || clinicalNote.trim().length > 0;
  const confirmExit = () => {
    if (!isDirty) {
      onBack();
      return;
    }
    const title = tr('Leave form?', 'फॉर्म सोडायचा?');
    const message = tr('Unsaved answers will be lost', 'भरलेली उत्तरे निघून जातील');
    if (Platform.OS === 'web') {
      if (typeof window !== 'undefined' && window.confirm(`${title}\n${message}`)) onBack();
      return;
    }
    Alert.alert(title, message, [
      { text: tr('Stay', 'थांबा'), style: 'cancel' },
      { text: tr('Leave', 'सोडा'), style: 'destructive', onPress: onBack },
    ]);
  };

  // Android back: step to the previous question first; on question 1, confirm before leaving.
  const hardwareBackRef = useRef<() => boolean>(() => false);
  hardwareBackRef.current = () => {
    if (isSaving) return true;
    if (currentIndex > 0) handlePrev();
    else confirmExit();
    return true;
  };
  useEffect(() => {
    setBackGuard(() => hardwareBackRef.current());
    return () => setBackGuard(null);
  }, []);

  const [saveError, setSaveError] = useState<string | null>(null);

  const handleSave = async () => {
    setSaveError(null);
    const badIndex = questions.findIndex((q) => errorFor(q) !== null);
    if (badIndex >= 0) {
      setCurrentIndex(badIndex);
      setFieldError(errorFor(questions[badIndex]));
      return;
    }
    const payloadAnswers = {
      ...answers,
      clinicalNote,
      remarks: clinicalNote || answers.remarks || '',
      recordedAt: new Date().toISOString(),
      memberName,
    };
    const validationErr = validateSurveyInput(
      { familyUnitId, familyMemberId, answers: payloadAnswers },
      tr
    );
    if (validationErr) {
      setSaveError(validationErr);
      return;
    }
    setIsSaving(true);
    try {
      const locCheck = targetFamily
        ? proximity?.valid
          ? proximity
          : await validateOrCaptureFamilyLocation(targetFamily.location)
        : null;
      if (locCheck) setProximity(locCheck);
      if (locCheck && !locCheck.valid) {
        setSaveError(locCheck.message);
        return;
      }
      await submitSurvey(
        {
          familyUnitId,
          familyMemberId,
          categoryCode: formType === 'OTHER' ? 'GENERAL' : formType,
          ashaWorkerPhone: getStorageWorkerPhone(),
          answers: payloadAnswers,
        },
        locCheck?.evidence
      );
      onComplete();
    } catch (e: any) {
      console.error('Error submitting survey:', e);
      setSaveError(
        e?.message ||
          tr(
            'Could not save survey. Please check the entries and try again.',
            'सर्वे जतन करता आला नाही. कृपया माहिती तपासा आणि पुन्हा प्रयत्न करा.'
          )
      );
    } finally {
      setIsSaving(false);
    }
  };

  const isLastQuestion = currentIndex === totalQuestions - 1;
  const progress = (currentIndex + 1) / totalQuestions;

  const headerTitle =
    formType === 'PREGNANCY'
      ? tr('Antenatal (18B)', 'प्रसूतीपूर्व (18 ब)')
      : formType === 'CHILD'
      ? tr('Child health (18A)', 'बाल आरोग्य (18 अ)')
      : tr('Other services (18C)', 'इतर सेवा (18 स)');

  /** Big tappable option card (≥56dp) with radio check. Stored value = shown label. */
  const renderOption = (opt: string) => {
    const selected = answers[currentQ.fieldKey] === opt;
    return (
      <Pressable
        key={opt}
        onPress={() => setAnswers({ ...answers, [currentQ.fieldKey]: opt })}
        accessibilityRole="radio"
        accessibilityState={{ selected }}
        accessibilityLabel={opt}
        style={({ pressed }) => [styles.option, selected && styles.optionActive, pressed && styles.pressed]}
      >
        <View style={[styles.radio, selected && styles.radioActive]}>
          {selected ? <Check size={16} color={color.white} strokeWidth={2.4} /> : null}
        </View>
        <Text style={[styles.optionText, selected && styles.optionTextActive]}>{opt}</Text>
        <IconButton icon={Volume2} label={tr('Listen', 'ऐका')} onPress={() => handleSpeakOption(opt)} />
      </Pressable>
    );
  };

  const renderNumberInput = (
    label: string,
    value: string | undefined,
    onChange: (v: string) => void,
    keyboard: 'numeric' | 'decimal-pad' | 'default',
    spoken: string,
    placeholder?: string,
    voiceKind: VoiceKind = keyboard === 'numeric' ? 'number' : 'decimal'
  ) => (
    <Field
      label={label}
      value={value ? String(value) : ''}
      onChangeText={onChange}
      keyboardType={keyboard}
      placeholder={placeholder}
      voice={voiceKind}
      right={<IconButton icon={Volume2} label={tr('Listen', 'ऐका')} onPress={() => speak(spoken)} />}
    />
  );

  const footer = (
    <View style={styles.footerRow}>
      <View style={styles.footerBtn}>
        <Button
          label={tr('Previous', 'मागे')}
          icon={ChevronLeft}
          variant="secondary"
          disabled={currentIndex === 0}
          onPress={handlePrev}
        />
      </View>
      <View style={styles.footerBtn}>
        {isLastQuestion ? (
          <Button label={tr('Save', 'जतन करा')} icon={CircleCheck} loading={isSaving} onPress={handleSave} />
        ) : (
          <Button label={tr('Next', 'पुढे')} icon={ChevronRight} onPress={handleNext} />
        )}
      </View>
    </View>
  );

  return (
    <View style={styles.container}>
      <AppBar
        title={headerTitle}
        subtitle={memberName || undefined}
        onBack={confirmExit}
        backLabel={tr('Back', 'मागे')}
        right={<IconButton icon={Volume2} label={tr('Listen to question', 'प्रश्न ऐका')} tone="accent" onPress={handleSpeakQuestion} />}
      />

      {/* Progress */}
      <View style={styles.progressWrap}>
        <View style={styles.progressRow}>
          <Text style={text.label}>
            {tr('Question', 'प्रश्न')} {currentIndex + 1} / {totalQuestions}
          </Text>
          <Text style={text.caption}>{Math.round(progress * 100)}%</Text>
        </View>
        <View style={styles.track}>
          <View style={[styles.fill, { width: `${progress * 100}%` as any }]} />
        </View>
      </View>

      <Screen footer={footer}>
        {isLastQuestion && targetFamily ? (
          <LocationGateBanner family={targetFamily} onStatusChange={setProximity} />
        ) : null}
        <Text style={styles.question}>{currentQ.title}</Text>

        {/* Binary / options */}
        {(currentQ.type === 'binary' || currentQ.type === 'options') && currentQ.options ? (
          <View style={styles.options}>{currentQ.options.map(renderOption)}</View>
        ) : null}

        {/* LMP date → Naegele EDD, weeks, trimester */}
        {currentQ.type === 'date' ? (
          <View style={styles.block}>
            <View style={styles.lmpRow}>
              {([
                ['d', tr('Day', 'दिवस'), 2, '--'],
                ['m', tr('Month', 'महिना'), 2, '--'],
                ['y', tr('Year', 'वर्ष'), 4, '----'],
              ] as const).map(([part, label, max, hint]) => (
                <View key={part} style={[styles.lmpCell, part === 'y' && styles.lmpCellWide]}>
                  <Text style={text.label}>{label}</Text>
                  <TextInput
                    style={[styles.lmpInput, lmpError ? styles.lmpInputError : null]}
                    value={lmpParts[part]}
                    onChangeText={(v) => updateLmpPart(part, v)}
                    keyboardType="number-pad"
                    maxLength={max}
                    placeholder={hint}
                    placeholderTextColor={color.faint}
                    accessibilityLabel={label}
                  />
                </View>
              ))}
            </View>

            {lmpError ? (
              <View style={styles.inlineRow}>
                <AlertTriangle size={16} color={color.red} strokeWidth={2} />
                <Text style={styles.errorText}>{lmpError}</Text>
              </View>
            ) : null}

            {lmpEdd && lmpWeeks !== null ? (
              <Card tone="green">
                <View style={styles.inlineRow}>
                  <CalendarDays size={18} color={color.green} strokeWidth={2} />
                  <Text style={[text.label, { color: color.greenText }]}>{tr('Expected delivery (EDD)', 'संभाव्य प्रसूती (EDD)')}</Text>
                </View>
                <Text style={[text.display, { color: color.green, marginTop: space.sm }]}>{formatClinicalDate(lmpEdd)}</Text>
                <View style={[styles.inlineRow, { marginTop: space.md }]}>
                  <StatusPill tone="green" label={`${lmpWeeks} ${tr('weeks', 'आठवडे')}`} />
                  <StatusPill tone="green" label={`${tr('Trimester', 'तिमाही')} ${trimesterFromWeeks(lmpWeeks)}`} />
                </View>
              </Card>
            ) : null}
          </View>
        ) : null}

        {/* BP & weight */}
        {currentQ.type === 'custom_clinical' ? (
          <View style={styles.block}>
            {renderNumberInput(tr('BP (mmHg)', 'बी.पी. (mmHg)'), answers.bp, (v) => { setFieldError(null); setAnswers({ ...answers, bp: v.replace(/[^0-9/]/g, '') }); }, 'default', tr('Blood pressure', 'रक्तदाब'), '120/80', 'bp')}
            {renderNumberInput(tr('Weight (kg)', 'वजन (kg)'), answers.weight, (v) => { setFieldError(null); setAnswers({ ...answers, weight: sanitizeDecimal(v) }); }, 'numeric', tr('Weight in kilograms', 'वजन किलोग्रॅममध्ये'))}
          </View>
        ) : null}

        {/* Single number */}
        {currentQ.type === 'number' ? (
          <View style={styles.block}>
            <TextInput
              style={styles.bigNumber}
              value={String(answers[currentQ.fieldKey] || '')}
              onChangeText={(v) => { setFieldError(null); setAnswers({ ...answers, [currentQ.fieldKey]: sanitizeDecimal(v) }); }}
              maxLength={5}
              keyboardType="decimal-pad"
              placeholder="0.0"
              placeholderTextColor={color.faint}
              accessibilityLabel={currentQ.title}
            />
          </View>
        ) : null}

        {/* IFA & calcium */}
        {currentQ.type === 'dual_number' ? (
          <View style={styles.block}>
            {renderNumberInput(tr('IFA tablets (count)', 'IFA गोळ्या (संख्या)'), answers.ironTablets, (v) => { setFieldError(null); setAnswers({ ...answers, ironTablets: sanitizeInteger(v) }); }, 'numeric', tr('Number of iron tablets', 'लोह गोळ्यांची संख्या'))}
            {renderNumberInput(tr('Calcium tablets (count)', 'कॅल्शियम गोळ्या (संख्या)'), answers.calciumTablets, (v) => { setFieldError(null); setAnswers({ ...answers, calciumTablets: sanitizeInteger(v) }); }, 'numeric', tr('Number of calcium tablets', 'कॅल्शियम गोळ्यांची संख्या'))}
          </View>
        ) : null}

        {/* LMP errors already render beside the date boxes; avoid showing them twice. */}
        {fieldError && fieldError !== lmpError ? (
          <View style={styles.inlineRow}>
            <AlertTriangle size={16} color={color.red} strokeWidth={2} />
            <Text style={[styles.errorText, styles.flex]}>{fieldError}</Text>
          </View>
        ) : null}

        {currentQ.helperText ? (
          <View style={styles.inlineRow}>
            <Info size={16} color={color.muted} strokeWidth={2} />
            <Text style={[text.caption, styles.flex]}>{currentQ.helperText}</Text>
          </View>
        ) : null}

        {/* Optional voice / typed note on the last question */}
        {isLastQuestion ? (
          <Card>
            <View style={styles.noteHeader}>
              <View style={styles.inlineRow}>
                <FileText size={18} color={color.accent} strokeWidth={2} />
                <Text style={text.label}>{tr('Note (optional)', 'टीप (ऐच्छिक)')}</Text>
              </View>
              <Pressable
                onPress={toggleVoiceRecognition}
                accessibilityRole="button"
                accessibilityLabel={isListening ? tr('Stop', 'थांबवा') : tr('Dictate', 'बोलून लिहा')}
                style={[styles.micBtn, isListening && styles.micBtnActive]}
              >
                {isListening ? (
                  <Square size={16} color={color.white} fill={color.white} strokeWidth={2} />
                ) : (
                  <Mic size={18} color={color.accent} strokeWidth={2} />
                )}
                <Text style={[styles.micText, isListening && styles.micTextActive]}>
                  {isListening ? tr('Stop', 'थांबवा') : tr('Dictate', 'बोलून लिहा')}
                </Text>
              </Pressable>
            </View>
            {isListening ? (
              <Text style={[text.caption, { marginTop: space.sm }]}>{tr('Speak…', 'बोला…')}</Text>
            ) : voiceError ? (
              <Text style={[text.caption, { color: color.redText, fontWeight: '700', marginTop: space.sm }]} accessibilityLiveRegion="polite">
                {voiceError}
              </Text>
            ) : null}
            <TextInput
              style={styles.noteInput}
              value={clinicalNote}
              onChangeText={(txt) => {
                setSaveError(null);
                setClinicalNote(txt);
                setAnswers((prev) => ({ ...prev, clinicalNote: txt, remarks: txt }));
              }}
              placeholder={tr('Speak or type here', 'येथे बोला किंवा लिहा')}
              placeholderTextColor={color.faint}
              multiline
              numberOfLines={3}
              accessibilityLabel={tr('Note', 'टीप')}
            />
          </Card>
        ) : null}

        {saveError ? (
          <Card tone="red">
            <View style={styles.inlineRow}>
              <AlertTriangle size={18} color={color.red} strokeWidth={2} />
              <Text style={[text.label, styles.flex, { color: color.redText }]}>{saveError}</Text>
            </View>
          </Card>
        ) : null}
      </Screen>
    </View>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: color.canvas },
  flex: { flex: 1 },
  pressed: { transform: [{ scale: 0.98 }] },
  progressWrap: {
    backgroundColor: color.surface,
    paddingHorizontal: space.lg,
    paddingVertical: space.md,
    gap: space.sm,
    borderBottomWidth: 1,
    borderBottomColor: color.line,
  },
  progressRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  track: { height: 8, borderRadius: radius.pill, backgroundColor: color.lineSoft, overflow: 'hidden' },
  fill: { height: 8, borderRadius: radius.pill, backgroundColor: color.accent },
  question: { ...type(22, '800'), marginTop: space.xs },
  options: { gap: space.md },
  option: {
    minHeight: 64,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    paddingLeft: space.lg,
    paddingRight: space.xs,
    backgroundColor: color.surface,
    borderRadius: radius.card,
    borderWidth: 1.5,
    borderColor: color.line,
  },
  optionActive: { borderColor: color.accent, backgroundColor: color.accentSoft },
  radio: {
    width: 26,
    height: 26,
    borderRadius: 13,
    borderWidth: 2,
    borderColor: color.faint,
    alignItems: 'center',
    justifyContent: 'center',
  },
  radioActive: { backgroundColor: color.accent, borderColor: color.accent },
  optionText: { ...type(17, '700'), flex: 1 },
  optionTextActive: { color: color.accentPressed },
  block: { gap: space.lg },
  inlineRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm, flexWrap: 'wrap' },
  errorText: { ...text.label, color: color.redText },
  lmpRow: { flexDirection: 'row', gap: space.md },
  lmpCell: { flex: 1, gap: space.sm },
  lmpCellWide: { flex: 1.6 },
  lmpInput: {
    minHeight: 64,
    borderWidth: 1.5,
    borderColor: '#CBD5E1',
    borderRadius: radius.control,
    backgroundColor: color.surface,
    fontSize: 24,
    fontWeight: '800',
    color: color.ink,
    textAlign: 'center',
  },
  lmpInputError: { borderColor: color.red, backgroundColor: color.redSoft },
  bigNumber: {
    minHeight: 80,
    borderWidth: 1.5,
    borderColor: '#CBD5E1',
    borderRadius: radius.card,
    backgroundColor: color.surface,
    fontSize: 36,
    fontWeight: '800',
    color: color.ink,
    textAlign: 'center',
  },
  noteHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.sm, flexWrap: 'wrap' },
  micBtn: {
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
  micBtnActive: { backgroundColor: color.red, borderColor: color.red },
  micText: { ...type(14, '700', color.accent) },
  micTextActive: { color: color.white },
  noteInput: {
    marginTop: space.md,
    minHeight: 96,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: radius.control,
    padding: space.md,
    fontSize: 16,
    color: color.ink,
    textAlignVertical: 'top',
  },
  footerRow: { flexDirection: 'row', gap: space.md },
  footerBtn: { flex: 1 },
});
