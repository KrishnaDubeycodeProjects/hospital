import { FamilyMember, SurveyResponse } from '../types/storage';
import { LanguageCode } from '../context/LanguageContext';
import {
  parseClinicalDate,
  formatClinicalDate,
  calculateEdd,
  gestationalWeeks,
  trimesterFromWeeks,
  classifyHb,
  HbGrade,
  parseNumber,
  parseBp,
  isHypertensive,
  parseAffirmative,
} from './maternalMath';

export interface SummaryHighlight {
  id: string;
  label: string;
  value: string;
  isAlert?: boolean;
  isNormal?: boolean;
  statusType: 'check' | 'alert' | 'info';
}

export interface DetailedFormEntry {
  questionNumber: number;
  questionText: string;
  answerText: string;
  isNormal: boolean;
  note?: string;
}

export interface MemberClinicalSummary {
  memberId: string;
  memberName: string;
  categoryTitle: string;
  surveyDate: string;
  highlights: SummaryHighlight[];
  spokenText: string;
  detailedEntries: DetailedFormEntry[];
  hasData: boolean;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

type Tri = true | false | null;

/** Interpret a recorded answer as yes / no / not recorded (shared with the sync payload builder). */
const triState = (value: unknown): Tri => parseAffirmative(value);

/** First non-empty value among the given answer keys. */
function pick(answers: Record<string, any>, keys: string[]): any {
  for (const k of keys) {
    const v = answers[k];
    if (v !== undefined && v !== null && v !== '') return v;
  }
  return undefined;
}

/** Latest ANC-visit-scoped key first (anc4X … anc1X), then the plain keys. */
function ancKeys(suffix: string, plain: string[]): string[] {
  return [...plain, `anc4${suffix}`, `anc3${suffix}`, `anc2${suffix}`, `anc1${suffix}`];
}

  const NCD_NAMES: Record<string, { en: string; mr: string }> = {
    hypertension: { en: 'Hypertension', mr: 'उच्च रक्तदाब' },
    diabetes: { en: 'Diabetes', mr: 'मधुमेह' },
    'oral cancer': { en: 'Oral cancer', mr: 'तोंडाचा कर्करोग' },
    'breast cancer': { en: 'Breast cancer', mr: 'स्तनाचा कर्करोग' },
    'cervical cancer': { en: 'Cervical cancer', mr: 'गर्भाशय मुखाचा कर्करोग' },
    'other cancer': { en: 'Other cancer', mr: 'इतर कर्करोग' },
    'other ncd': { en: 'Other NCD', mr: 'इतर असंसर्गजन्य आजार' },
  };

export function generateClinicalSummary(
  member: FamilyMember,
  survey: SurveyResponse | undefined,
  lang: LanguageCode = 'en'
): MemberClinicalSummary {
  const tr = (en: string, mr: string) => (lang === 'mr' ? mr : en);
  const NOT_RECORDED = tr('Not recorded', 'नोंद नाही');
  const yesNo = (v: Tri) => (v === null ? NOT_RECORDED : v ? tr('Yes', 'होय') : tr('No', 'नाही'));
  const sentenceEnd = '.';

  const localizeCondition = (raw: unknown): string => {
    if (raw == null || raw === '') return NOT_RECORDED;
    const s = String(raw);
    const key = s.replace(/\s*\(.*\)\s*$/, '').trim().toLowerCase();
    const hit = NCD_NAMES[key];
    return hit ? tr(hit.en, hit.mr) : s;
  };

  const hbLabel = (g: HbGrade) =>
    g === 'NORMAL'
        ? tr('Normal', 'सामान्य')
        : g === 'MILD'
            ? tr('Mild anaemia', 'सौम्य रक्तक्षय')
            : g === 'MODERATE'
      ?tr('Moderate anaemia', 'मध्यम रक्तक्षय')
      : tr('Severe anaemia', 'तीव्र रक्तक्षय');

  const hbAdvice = (g: HbGrade) =>
    g === 'NORMAL'
        ? tr('IFA 180 tablets', 'IFA १८० गोळ्या')
        : g === 'MILD'
            ? tr('IFA 360 tablets', 'IFA ३६० गोळ्या')
            : g === 'MODERATE'
      ?tr('Close monitoring, nutrition counselling', 'जवळून देखरेख, पोषण समुपदेशन')
      : tr('Immediate FRU referral', 'तातडीने FRU संदर्भ');

  const surveyDateOf = (s: SurveyResponse) => {
    const d = new Date(s.createdAt);
    return isNaN(d.getTime()) ? NOT_RECORDED : formatClinicalDate(d);
  };

  const pendingSurveyLabel = member.lastSurveyDate || tr('Survey pending', 'सर्वेक्षण बाकी');

  // =========================================================================
  // 1. No survey yet — summarise only what is actually on the member record
  // =========================================================================
  if (!survey) {
    const isFemalePregnant = member.gender === 'Female' && member.isPregnant && (!member.age || member.age >= 12);

    if (isFemalePregnant) {
      const eddDate = parseClinicalDate(member.expectedDeliveryDate);
      const eddText = eddDate ? formatClinicalDate(eddDate) : member.expectedDeliveryDate || NOT_RECORDED;
      const hrp = member.isHrp === true;

      const highlights: SummaryHighlight[] = [
        {
          id: 'preg',
          label: tr('Pregnancy status', 'गर्भधारणा स्थिती'),
          value: tr('Pregnant ✓', 'गरोदर ✓'),
          isNormal: true,
          statusType: 'check',
        },
        {
          id: 'edd',
          label: tr('Expected delivery date (EDD)', 'संभाव्य प्रसूती तारीख (EDD)'),
          value: eddText,
          statusType: 'info',
        },
        {
          id: 'hrp',
          label: tr('High risk', 'उच्च जोखीम'),
          value: hrp ? `${tr('Yes', 'होय')} ⚠️` : NOT_RECORDED,
          isAlert: hrp,
          statusType: hrp ? 'alert' : 'info',
        },
      ];

      const spokenText =
      `${member.name}${tr("'s summary: ", 'चा सारांश: ')}` +
        `${tr('Pregnant', 'गरोदर')}${sentenceEnd} ` +
        `${tr('Expected delivery date', 'संभाव्य प्रसूती तारीख')}: ${eddText}${sentenceEnd} ` +
        (hrp ? `${tr('High-risk pregnancy', 'उच्च जोखमीची गर्भधारणा')}${sentenceEnd} ` : '') +
        `${tr('Antenatal check-up not recorded yet', 'प्रसूतीपूर्व तपासणी अद्याप नोंदवलेली नाही')}${sentenceEnd}`;

      return {
        memberId: member.id,
        memberName: member.name,
        categoryTitle: tr('Maternal & child health', 'मातृ व बाल आरोग्य'),
        surveyDate: pendingSurveyLabel,
        highlights,
        spokenText,
        detailedEntries: [],
        hasData: true,
      };
    }

    if (member.isChild || (member.age != null && member.age <= 5)) {
      const ageText =
        member.age == null
          ? NOT_RECORDED
          : member.age < 1
          ?tr('Under 1 year', '१ वर्षापेक्षा कमी')
          : `${member.age} ${tr('yrs', 'वर्षे')}`;
      const highlights: SummaryHighlight[] = [
        {
          id: 'child_age',
          label: tr('Age', 'वय'),
          value: ageText,
          statusType: 'info',
        },
        {
          id: 'child_vax',
          label: tr('Immunisation', 'लसीकरण'),
          value: tr('View vaccine card', 'लस कार्ड पहा'),
          statusType: 'info',
        },
      ];
      const spokenText =
      `${member.name}${tr("'s summary: ", 'चा सारांश: ')}${tr('Age', 'वय')} ${ageText}${sentenceEnd} ` +
        `${tr('Child survey not recorded yet', 'बाल सर्वेक्षण अद्याप नोंदवलेले नाही')}${sentenceEnd}`;

      return {
        memberId: member.id,
        memberName: member.name,
        categoryTitle: tr('Child health & immunisation', 'बाल आरोग्य व लसीकरण'),
        surveyDate: pendingSurveyLabel,
        highlights,
        spokenText,
        detailedEntries: [],
        hasData: true,
      };
    }

    if (member.hasChronicCondition || member.isNcdPatient) {
      const condition = localizeCondition(member.chronicConditionType || member.ncdDiagnosis);
      const highlights: SummaryHighlight[] = [
        {
          id: 'chronic',
          label: tr('Chronic disease', 'दीर्घकालीन आजार'),
          value: `${condition} ⚠️`,
          isAlert: true,
          statusType: 'alert',
        },
        {
          id: 'bp',
          label: tr('Blood pressure (BP)', 'रक्तदाब (बी.पी.)'),
          value: NOT_RECORDED,
          statusType: 'info',
        },
      ];

      const spokenText =
      `${member.name}${tr("'s summary: ", 'चा सारांश: ')}${tr('Chronic disease', 'दीर्घकालीन आजार')}: ${condition}${sentenceEnd} ` +
        `${tr('Blood pressure not recorded yet', 'रक्तदाब अद्याप नोंदवलेला नाही')}${sentenceEnd}`;

      return {
        memberId: member.id,
        memberName: member.name,
        categoryTitle: tr('Non-communicable disease (NCD)', 'असंसर्गजन्य आजार (NCD)'),
        surveyDate: pendingSurveyLabel,
        highlights,
        spokenText,
        detailedEntries: [],
        hasData: true,
      };
    }

    return {
      memberId: member.id,
      memberName: member.name,
      categoryTitle: tr('General health', 'सामान्य आरोग्य'),
      surveyDate: member.lastSurveyDate || tr('Registered', 'नोंदणीकृत'),
      highlights: [
        {
          id: 'gen',
          label: tr('Health status', 'आरोग्य स्थिती'),
          value: tr('No risk recorded', 'कोणतीही जोखीम नोंद नाही'),
          statusType: 'info',
        },
      ],
      spokenText: `${member.name}${tr("'s summary: ", 'चा सारांश: ')}${tr('No risk recorded', 'कोणतीही जोखीम नोंद नाही')}${sentenceEnd}`,
      detailedEntries: [],
      hasData: true,
    };
  }

  // =========================================================================
  // 2. Submitted survey — every value below comes from recorded answers only
  // =========================================================================
  const answers: Record<string, any> = survey.answers || {};
  const remarksText = survey.voiceNotes || answers.remarks || answers.clinicalNote || NOT_RECORDED;

  // ---------------------------- CHILD ----------------------------
  if (survey.categoryCode === 'CHILD') {
    const vaccineGiven = triState(answers.vaccineGiven);
    const weight = parseNumber(answers.childWeight);
    const condition: string | undefined = answers.childCondition;
    const isDanger = condition ? /गंभीर|रेफरल|संदर्भ|severe|serious|referral/i.test(condition) : false;
    const isSick = condition ? !/स्वस्थ|निरोगी|healthy/i.test(condition) : false;
    const sessionStatus: string | undefined = answers.childStatus;

    const highlights: SummaryHighlight[] = [
      {
        id: 'c_vax',
        label: tr('Vaccine today', 'आजची लस'),
        value: vaccineGiven === null ? NOT_RECORDED : vaccineGiven ? `${tr('Given', 'दिली')} ✓` : tr('Not given', 'दिली नाही'),
        isNormal: vaccineGiven === true,
        statusType: vaccineGiven === null ? 'info' : 'check',
      },
      {
        id: 'c_wt',
        label: tr('Weight', 'वजन'),
        value: weight === null ? NOT_RECORDED : `${weight} kg`,
        statusType: 'info',
      },
      {
        id: 'c_cond',
        label: tr('Danger signs', 'धोक्याची लक्षणे'),
        value: condition ? (isDanger ? `${condition} ⚠️` : condition) : NOT_RECORDED,
        isAlert: isDanger || isSick,
        isNormal: condition ? !isSick : undefined,
        statusType: !condition ? 'info' : isDanger || isSick ? 'alert' : 'check',
      },
    ];

    const spokenText =
    `${member.name}${tr("'s child summary: ", 'चा बाल सारांश: ')}` +
      `${tr('Vaccine', 'लस')}: ${yesNo(vaccineGiven)}${sentenceEnd} ` +
      `${tr('Weight', 'वजन')}: ${weight === null ? NOT_RECORDED : `${weight} ${tr('kg', 'किलो')}`}${sentenceEnd} ` +
      `${tr('Symptoms', 'लक्षणे')}: ${condition || NOT_RECORDED}${sentenceEnd}`;

    return {
      memberId: member.id,
      memberName: member.name,
      categoryTitle: tr('Child health & immunisation', 'बाल आरोग्य व लसीकरण'),
      surveyDate: surveyDateOf(survey),
      highlights,
      spokenText,
      detailedEntries: [
        { questionNumber: 1, questionText: tr('Vaccine given today?', 'आज लस दिली का?'), answerText: yesNo(vaccineGiven), isNormal: vaccineGiven !== false },
        { questionNumber: 2, questionText: tr('Infant weight', 'बाळाचे वजन'), answerText: weight === null ? NOT_RECORDED : `${weight} kg`, isNormal: true },
        {
          questionNumber: 3,
          questionText: tr('Illness / danger signs', 'आजार / धोक्याची लक्षणे'),
          answerText: condition || NOT_RECORDED,
          isNormal: !isSick,
          note: isDanger ? tr('Immediate referral', 'तातडीने संदर्भ') : undefined,
        },
        { questionNumber: 4, questionText: tr('Session status', 'सत्राची स्थिती'), answerText: sessionStatus || NOT_RECORDED, isNormal: true },
        { questionNumber: 5, questionText: tr('Voice notes', 'तोंडी नोंदी'), answerText: remarksText, isNormal: true },
      ],
      hasData: true,
    };
  }

  // ---------------------------- GENERAL (Other services) ----------------------------
  if (survey.categoryCode === 'GENERAL' && !member.isPregnant) {
    const service: string | undefined = answers.otherCategory;
    const supplies: string | undefined = answers.suppliesGiven;
    const status: string | undefined = answers.otherStatus;
    const isReferral = status ? /रेफरल|संदर्भ|referral/i.test(status) : false;

    return {
      memberId: member.id,
      memberName: member.name,
      categoryTitle: tr('Other services', 'इतर सेवा'),
      surveyDate: surveyDateOf(survey),
      highlights: [
        { id: 'o_svc', label: tr('Service', 'सेवा'), value: service || NOT_RECORDED, statusType: 'info' },
        { id: 'o_sup', label: tr('Supplies distributed', 'साहित्य वाटप'), value: supplies || NOT_RECORDED, statusType: 'info' },
        {
          id: 'o_status',
          label: tr('Status', 'स्थिती'),
          value: status || NOT_RECORDED,
          isAlert: isReferral,
          statusType: !status ? 'info' : isReferral ? 'alert' : 'check',
        },
      ],
      spokenText:
        `${member.name}${tr("'s summary: ", 'चा सारांश: ')}` +
      `${tr('Service', 'सेवा')}: ${service || NOT_RECORDED}${sentenceEnd} ` +
      `${tr('Status', 'स्थिती')}: ${status || NOT_RECORDED}${sentenceEnd}`,
      detailedEntries: [
        { questionNumber: 1, questionText: tr('Service type', 'सेवेचा प्रकार'), answerText: service || NOT_RECORDED, isNormal: true },
        { questionNumber: 2, questionText: tr('Supplies / medicine distribution', 'साहित्य / औषध वाटप'), answerText: supplies || NOT_RECORDED, isNormal: true },
        { questionNumber: 3, questionText: tr('Verification', 'पडताळणी'), answerText: status || NOT_RECORDED, isNormal: !isReferral },
        { questionNumber: 4, questionText: tr('Voice notes', 'तोंडी नोंदी'), answerText: remarksText, isNormal: true },
      ],
        hasData: true,
    };
}

// ---------------------------- PREGNANCY / ANC ----------------------------
const isPregnancySurvey =
  (survey.categoryCode === 'PREGNANCY' || member.isPregnant) &&
  survey.categoryCode !== 'DISEASE' &&
  member.gender === 'Female' &&
  (!member.age || member.age >= 12);

if (isPregnancySurvey) {
  // LMP / EDD — EDD strictly derived via Naegele's rule when LMP is known
  const lmpDate = parseClinicalDate(pick(answers, ['lmpDate', 'lmp']));
  const recordedEdd = parseClinicalDate(pick(answers, ['eddDate', 'edd'])) || parseClinicalDate(member.expectedDeliveryDate);
  const eddDate = lmpDate ? calculateEdd(lmpDate) : recordedEdd;
  const weeks = lmpDate ? gestationalWeeks(lmpDate) : null;
  const trimester = weeks !== null ? trimesterFromWeeks(weeks) : null;
  const lmpText = lmpDate ? formatClinicalDate(lmpDate) : NOT_RECORDED;
  const eddText = eddDate ? formatClinicalDate(eddDate) : NOT_RECORDED;
  const gaText =
    weeks !== null
        ? `${weeks} ${tr('weeks', 'आठवडे')} • ${tr('Trimester', 'तिमाही')} ${trimester}`
        : null;

  const firstPreg = triState(pick(answers, ['isFirstPregnancy', 'firstPregnancy']));

  // Danger signs / complications
  const compList: string[] | null = Array.isArray(answers.complicationsList)
    ? answers.complicationsList.filter((c: any) => c && c !== 'None')
    : null;
  const hrpFlag = triState(pick(answers, ['hasComplications', 'isHrp'])) === true || member.isHrp === true;
  const hasComplications = hrpFlag || (compList !== null && compList.length > 0);
  const compText =
    compList && compList.length > 0
      ? compList.join(', ')
        : answers.highRiskSymptoms || (hasComplications ? tr('Yes', 'होय') : null);
  const compKnown = compList !== null || answers.highRiskSymptoms != null || pick(answers, ['hasComplications', 'isHrp']) != null || member.isHrp != null;

  // Blood pressure
  const sysNum = parseNumber(answers.bpSystolic);
  const diaNum = parseNumber(answers.bpDiastolic);
  const bp =
    sysNum !== null && diaNum !== null
      ? { sys: sysNum, dia: diaNum }
      : parseBp(pick(answers, ancKeys('Bp', ['bp'])));
  const bpHigh = bp ? isHypertensive(bp) : false;
  const bpText = bp ? `${bp.sys}/${bp.dia} mmHg` : NOT_RECORDED;

  // Hemoglobin
  const hb = parseNumber(pick(answers, ancKeys('Hb', ['hemoglobin', 'hb'])));
  const hbGrade = hb !== null ? classifyHb(hb) : null;
  const hbText = hb !== null && hbGrade ? `${hb} g/dL • ${hbLabel(hbGrade)}` : NOT_RECORDED;

  // Td / TT
  const td = triState(pick(answers, ancKeys('TtDose', ['ttGiven', 'ttVaccination', 'ttDone'])));

  // Institutional delivery plan
  const inst = triState(answers.institutionalDelivery);
  const instPlace: string | undefined = answers.deliveryPlace || answers.plannedDeliveryPlace;

  const anyAlert = hasComplications || bpHigh || hbGrade === 'SEVERE';

  const highlights: SummaryHighlight[] = [
    {
      id: 'p1',
      label: tr('First pregnancy', 'पहिली गर्भधारणा'),
      value: yesNo(firstPreg),
      statusType: 'info',
    },
    {
      id: 'edd',
      label: tr('Expected delivery (EDD)', 'संभाव्य प्रसूती (EDD)'),
      value: gaText ? `${eddText} • ${gaText}` : eddText,
      statusType: 'info',
    },
    {
      id: 'comp',
      label: tr('Risk signs', 'धोक्याची लक्षणे'),
      value: !compKnown ? NOT_RECORDED : hasComplications ? `${compText} ⚠️` : `${tr('None', 'काहीही नाही')} ✓`,
      isAlert: hasComplications,
      isNormal: compKnown && !hasComplications,
      statusType: !compKnown ? 'info' : hasComplications ? 'alert' : 'check',
    },
    {
      id: 'bp',
      label: tr('Blood pressure (BP)', 'रक्तदाब (बी.पी.)'),
      value: bp ? `${bpText} ${bpHigh ? '⚠️' : '✓'}` : NOT_RECORDED,
      isAlert: bpHigh,
      isNormal: bp ? !bpHigh : undefined,
      statusType: !bp ? 'info' : bpHigh ? 'alert' : 'check',
    },
    {
      id: 'hb',
      label: tr('Haemoglobin (Hb)', 'हिमोग्लोबिन (Hb)'),
      value: hbGrade ? `${hbText} ${hbGrade === 'NORMAL' ? '✓' : '⚠️'}` : NOT_RECORDED,
      isAlert: hbGrade !== null && hbGrade !== 'NORMAL',
      isNormal: hbGrade === 'NORMAL' ? true : hbGrade ? false : undefined,
      statusType: !hbGrade ? 'info' : hbGrade === 'NORMAL' ? 'check' : 'alert',
    },
    {
      id: 'tt',
      label: tr('Td vaccine', 'Td लस'),
      value: td === null ? NOT_RECORDED : td ? `${tr('Given', 'दिली')} ✓` : tr('Pending', 'प्रलंबित'),
      isNormal: td === true,
      statusType: td === null ? 'info' : td ? 'check' : 'alert',
    },
    {
      id: 'del',
      label: tr('Institutional delivery', 'संस्थात्मक प्रसूती'),
      value: inst === null ? NOT_RECORDED : inst ? `${instPlace || tr('Planned', 'नियोजन निश्चित')} ✓` : tr('Not planned', 'निश्चित नाही'),
      isNormal: inst === true,
      statusType: inst === null ? 'info' : inst ? 'check' : 'alert',
    },
  ];

  if (hbGrade === 'SEVERE' || bpHigh) {
    highlights.unshift({
      id: 'urgent',
      label: tr('High risk', 'उच्च जोखीम'),
      value: `${tr('Immediate referral', 'तातडीने संदर्भ')} ⚠️`,
      isAlert: true,
      statusType: 'alert',
    });
  }

  const spokenParts = [
    `${member.name}${tr("'s clinical summary", 'चा वैद्यकीय सारांश')}`,
    `${tr('First pregnancy', 'पहिली गर्भधारणा')}: ${yesNo(firstPreg)}`,
    `${tr('Last menstrual period', 'शेवटची मासिक पाळी')}: ${lmpText}`,
    `${tr('Expected delivery date', 'संभाव्य प्रसूती तारीख')}: ${eddText}`,
    ...(weeks !== null ? [`${tr('Gestation', 'गर्भ कालावधी')}: ${weeks} ${tr('weeks', 'आठवडे')}`] : []),
    `${tr('Risk signs', 'धोक्याची लक्षणे')}: ${!compKnown ? NOT_RECORDED : hasComplications ? compText : tr('None', 'काहीही नाही')}`,
    `${tr('Blood pressure', 'रक्तदाब')}: ${bp ? `${bp.sys} ${tr('over', 'बाय')} ${bp.dia}${bpHigh ? `, ${tr('High', 'जास्त')}` : ''}` : NOT_RECORDED}`,
    `${tr('Haemoglobin', 'हिमोग्लोबिन')}: ${hb !== null && hbGrade ? `${hb}, ${hbLabel(hbGrade)}` : NOT_RECORDED}`,
    `${tr('Td vaccine', 'टीडी लस')}: ${yesNo(td)}`,
    ...(anyAlert ? [tr('Referral advised', 'संदर्भाचा सल्ला दिला आहे')] : []),
  ];
  const spokenText = spokenParts.join(`${sentenceEnd} `) + sentenceEnd;

  const ancVisit: string | undefined = answers.ancVisit;
  const urine: string | undefined = pick(answers, ancKeys('UrineTest', ['urine']));

  const detailedEntries: DetailedFormEntry[] = [
    { questionNumber: 1, questionText: tr('First pregnancy?', 'पहिली गर्भधारणा?'), answerText: yesNo(firstPreg), isNormal: true },
    { questionNumber: 2, questionText: tr('Last menstrual period date (LMP)', 'शेवटच्या मासिक पाळीची तारीख (LMP)'), answerText: lmpText, isNormal: true },
    {
      questionNumber: 3,
      questionText: tr('Expected delivery date (EDD)', 'संभाव्य प्रसूतीची तारीख (EDD)'),
      answerText: eddText,
      isNormal: true,
      note: lmpDate ? tr('LMP + 9 months + 7 days', 'LMP + ९ महिने + ७ दिवस') : undefined,
    },
    { questionNumber: 4, questionText: tr('ANC visit', 'ANC भेट'), answerText: ancVisit || NOT_RECORDED, isNormal: true },
    {
      questionNumber: 5,
      questionText: tr('Risk signs', 'धोक्याची लक्षणे'),
      answerText: !compKnown ? NOT_RECORDED : hasComplications ? String(compText) : tr('None', 'काहीही नाही'),
      isNormal: !hasComplications,
      note: hasComplications ? tr('PHC referral advised', 'PHC संदर्भ सल्ला') : undefined,
    },
    {
      questionNumber: 6,
      questionText: tr('Blood pressure (BP)', 'रक्तदाब (बी.पी.)'),
      answerText: bpText,
      isNormal: !bpHigh,
      note: bpHigh ? tr('≥140/90 — referral', '≥140/90 — संदर्भ') : undefined,
    },
    {
      questionNumber: 7,
      questionText: tr('Haemoglobin level', 'हिमोग्लोबिन पातळी'),
      answerText: hbText,
      isNormal: hbGrade === null || hbGrade === 'NORMAL',
      note: hbGrade ? hbAdvice(hbGrade) : undefined,
    },
    { questionNumber: 8, questionText: tr('Urine test', 'लघवी तपासणी'), answerText: urine || NOT_RECORDED, isNormal: urine ? !/असामान्य|प्रोटीन|प्रथिने|protein|albumin|sugar|abnormal/i.test(urine) : true },
    { questionNumber: 9, questionText: tr('Td vaccine given?', 'Td लस दिली का?'), answerText: yesNo(td), isNormal: td !== false },
    { questionNumber: 10, questionText: tr('Institutional delivery plan', 'संस्थात्मक प्रसूती नियोजन'), answerText: inst === null ? NOT_RECORDED : instPlace || yesNo(inst), isNormal: inst !== false },
    { questionNumber: 11, questionText: tr('Voice notes', 'तोंडी नोंदी'), answerText: remarksText, isNormal: true },
  ];

  return {
    memberId: member.id,
    memberName: member.name,
    categoryTitle: tr('Antenatal check-up (ANC)', 'प्रसूतीपूर्व तपासणी (ANC)'),
    surveyDate: surveyDateOf(survey),
    highlights,
    spokenText,
    detailedEntries,
    hasData: true,
  };
}

// ---------------------------- NCD / DISEASE ----------------------------
const condition = localizeCondition(
  pick(answers, ['chronicCondition', 'diagnosis']) || member.ncdDiagnosis || member.chronicConditionType
);
const sysN = parseNumber(answers.bpSystolic);
const diaN = parseNumber(answers.bpDiastolic);
const ncdBp = sysN !== null && diaN !== null ? { sys: sysN, dia: diaN } : parseBp(answers.bp);
const ncdBpHigh = ncdBp ? isHypertensive(ncdBp) : false;
const meds = triState(pick(answers, ['onRegularMedication', 'medication', 'treatmentStarted']));
const saltDiet = triState(answers.dietSaltReduced);
const dizziness = triState(answers.chestPainOrDizziness);

const highlights: SummaryHighlight[] = [
  {
    id: 'ncd_cond',
    label: tr('Chronic disease', 'दीर्घकालीन आजार'),
    value: condition === NOT_RECORDED ? condition : `${condition} ⚠️`,
    isAlert: condition !== NOT_RECORDED,
    statusType: condition === NOT_RECORDED ? 'info' : 'alert',
  },
  {
    id: 'ncd_bp',
    label: tr('Blood pressure (BP)', 'रक्तदाब (बी.पी.)'),
    value: ncdBp ? `${ncdBp.sys}/${ncdBp.dia} mmHg ${ncdBpHigh ? '⚠️' : '✓'}` : NOT_RECORDED,
    isAlert: ncdBpHigh,
    isNormal: ncdBp ? !ncdBpHigh : undefined,
    statusType: !ncdBp ? 'info' : ncdBpHigh ? 'alert' : 'check',
  },
  {
    id: 'ncd_med',
    label: tr('Regular medicine', 'नियमित औषध'),
    value: meds === null ? NOT_RECORDED : meds ? `${tr('Yes', 'होय')} ✓` : `${tr('No', 'नाही')} ⚠️`,
    isNormal: meds === true,
    isAlert: meds === false,
    statusType: meds === null ? 'info' : meds ? 'check' : 'alert',
  },
  {
    id: 'ncd_salt',
    label: tr('Salt control', 'मीठ नियंत्रण'),
    value: yesNo(saltDiet),
    isNormal: saltDiet === true,
    statusType: saltDiet === null ? 'info' : 'check',
  },
  {
    id: 'ncd_dizz',
    label: tr('Chest pain / dizziness', 'छातीत दुखणे / चक्कर'),
    value: dizziness === null ? NOT_RECORDED : dizziness ? `${tr('Yes', 'होय')} ⚠️` : `${tr('No', 'नाही')} ✓`,
    isAlert: dizziness === true,
    isNormal: dizziness === false,
    statusType: dizziness === null ? 'info' : dizziness ? 'alert' : 'check',
  },
];

const ncdSpoken = [
  `${member.name}${tr("'s clinical summary", 'चा वैद्यकीय सारांश')}`,
  `${tr('Chronic disease', 'दीर्घकालीन आजार')}: ${condition}`,
  `${tr('Blood pressure', 'रक्तदाब')}: ${ncdBp ? `${ncdBp.sys} ${tr('over', 'बाय')} ${ncdBp.dia}${ncdBpHigh ? `, ${tr('High', 'जास्त')}` : ''}` : NOT_RECORDED}`,
  `${tr('Regular medicine', 'नियमित औषध')}: ${yesNo(meds)}`,
  `${tr('Salt control', 'मीठ नियंत्रण')}: ${yesNo(saltDiet)}`,
  `${tr('Chest pain', 'छातीत दुखणे')}: ${yesNo(dizziness)}`,
  ...(member.followUpDueDate ? [`${tr('Next follow-up', 'पुढील पाठपुरावा')}: ${member.followUpDueDate}`] : []),
];

const detailedEntries: DetailedFormEntry[] = [
  { questionNumber: 1, questionText: tr('Identified disease', 'ओळखलेला आजार'), answerText: condition, isNormal: condition === NOT_RECORDED },
  {
    questionNumber: 2,
    questionText: tr('Blood pressure (BP)', 'रक्तदाब (बी.पी.)'),
    answerText: ncdBp ? `${ncdBp.sys}/${ncdBp.dia} mmHg` : NOT_RECORDED,
    isNormal: !ncdBpHigh,
    note: ncdBpHigh ? tr('≥140/90 — high', '≥140/90 — जास्त') : undefined,
  },
  { questionNumber: 3, questionText: tr('Taking regular medicine?', 'नियमित औषध घेतात का?'), answerText: yesNo(meds), isNormal: meds !== false },
  { questionNumber: 4, questionText: tr('Reduced salt?', 'मीठ कमी केले आहे का?'), answerText: yesNo(saltDiet), isNormal: saltDiet !== false },
  { questionNumber: 5, questionText: tr('Chest pain or dizziness?', 'छातीत दुखणे किंवा चक्कर?'), answerText: yesNo(dizziness), isNormal: dizziness !== true },
  { questionNumber: 6, questionText: tr('Voice counselling notes', 'तोंडी समुपदेशन नोंदी'), answerText: remarksText, isNormal: true },
];

return {
  memberId: member.id,
  memberName: member.name,
  categoryTitle: tr('Non-communicable disease (NCD)', 'असंसर्गजन्य आजार (NCD)'),
  surveyDate: surveyDateOf(survey),
  highlights,
  spokenText: ncdSpoken.join(`${sentenceEnd} `) + sentenceEnd,
  detailedEntries,
  hasData: true,
};
}
