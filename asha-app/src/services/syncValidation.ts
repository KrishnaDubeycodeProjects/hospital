/**
 * Pre-commit validation for all ASHA offline mutations (English + Marathi only).
 *
 * Mirrors every server-side constraint in SyncService.java and schema.sql so workers
 * receive immediate, clear explanations before an invalid record enters the outbox.
 */
import { FamilyMember, VisitStatus } from '../types/storage';
import { cachedLanguage } from '../utils/storedLanguage';
import {
  LIMITS,
  Tr,
  strictNumber,
  validateAge,
  validateAgeMatchesDob,
  validateBuildingName,
  validateDob,
  validateFlatUnitNumber,
  validateFloor,
  validateHouseNumber,
  validateName,
  validatePhone,
  validatePregnancyAge,
  validateWing,
} from './formValidation';
import { toIsoDate } from './maternalMath';

export const CANONICAL_VISIT_STATUSES: readonly VisitStatus[] = [
  'Completed',
  'House Locked',
  'Follow-up Needed',
  'Not Available',
];

const defaultTr: Tr = (en: string, mr: string) => (cachedLanguage() === 'mr' ? mr : en);

export function isSyntheticMemberId(id: string | undefined | null): boolean {
  return typeof id === 'string' && id.startsWith('head-');
}

export function validateFamilyInput(
  input: {
    headName: string;
    houseNumber: number | string;
    primaryPhone?: string;
    buildingName?: string;
    wing?: string;
    floor?: string;
    flatUnitNumber?: string;
  },
  tr: Tr = defaultTr
): string | null {
  return (
    validateName(input.headName || '', tr, true) ||
    validateHouseNumber(input.houseNumber != null ? String(input.houseNumber) : '', tr) ||
    validatePhone(input.primaryPhone || '', tr, false) ||
    validateBuildingName(input.buildingName || '', tr) ||
    validateWing(input.wing || '', tr) ||
    validateFloor(input.floor || '', tr) ||
    validateFlatUnitNumber(input.flatUnitNumber || '', tr)
  );
}

export function validateMemberInput(
  input: {
    id?: string;
    familyUnitId: string;
    name: string;
    fatherOrHusbandName?: string;
    relationship: string;
    age?: number | string | null;
    dob?: string;
    phone?: string;
    gender?: string;
    isPregnant?: boolean;
    isChild?: boolean;
  },
  existingFamilyMembers: Pick<FamilyMember, 'id' | 'name' | 'relationship'>[] = [],
  tr: Tr = defaultTr
): string | null {
  if (!input.familyUnitId || isSyntheticMemberId(input.familyUnitId)) {
    return tr('Select a valid family before adding a member', 'सदस्य जोडण्यापूर्वी वैध कुटुंब निवडा');
  }

  const nameErr = validateName(input.name || '', tr, true);
  if (nameErr) return nameErr;

  const parentErr = validateName(input.fatherOrHusbandName || '', tr, false);
  if (parentErr) return parentErr;

  const rel = (input.relationship || '').trim().replace(/\s+/g, ' ');
  if (!rel) {
    return tr('Enter relationship (e.g. Head, Wife, Son)', 'नाते भरा (उदा. कुटुंबप्रमुख, पत्नी, मुलगा)');
  }
  if ([...rel].length > 50) {
    return tr('Relationship must be under 50 characters', 'नाते ५० अक्षरांपेक्षा कमी असावे');
  }
  if (/[0-9०-९]/.test(rel)) {
    return tr('Relationship must not contain digits', 'नात्यात अंक नसावेत');
  }

  const ageStr = input.age != null && input.age !== '' ? String(input.age) : '';
  const dobStr = (input.dob || '').trim();
  const ageErr = validateAge(ageStr, tr);
  if (ageErr) return ageErr;

  const dobErr = validateDob(dobStr, tr);
  if (dobErr) return dobErr;

  const matchErr = validateAgeMatchesDob(ageStr, dobStr, tr);
  if (matchErr) return matchErr;

  const phoneErr = validatePhone(input.phone || '', tr, false);
  if (phoneErr) return phoneErr;

  if (input.isPregnant && input.gender && input.gender !== 'Female') {
    return tr('Only a female member can be marked pregnant', 'फक्त स्त्री सदस्याची गर्भवती म्हणून नोंद होऊ शकते');
  }

  const ageNum = strictNumber(ageStr);
  if (input.isPregnant) {
    const pregErr = validatePregnancyAge(ageNum, tr);
    if (pregErr) return pregErr;
  }

  if (input.isChild && ageNum != null && ageNum > LIMITS.childAgeMax) {
    return tr(
      `Child age must be ${LIMITS.childAgeMax} years or less`,
      `मुलाचे वय ${LIMITS.childAgeMax} वर्षे किंवा त्यापेक्षा कमी असावे`
    );
  }

  const cleanName = (input.name || '').trim().replace(/\s+/g, ' ').toLowerCase();
  const cleanRel = rel.toLowerCase();
  const duplicate = existingFamilyMembers.some(
    (m) =>
      m.id !== input.id &&
      (m.name || '').trim().replace(/\s+/g, ' ').toLowerCase() === cleanName &&
      (m.relationship || '').trim().replace(/\s+/g, ' ').toLowerCase() === cleanRel
  );
  if (duplicate) {
    return tr(
      'A member with this name and relationship already exists in this family',
      'या नावाचा व नात्याचा सदस्य या कुटुंबात आधीच आहे'
    );
  }

  return null;
}

export function validateSurveyInput(
  input: {
    familyUnitId?: string;
    familyMemberId?: string;
    answers?: Record<string, any>;
  },
  tr: Tr = defaultTr
): string | null {
  if (!input.familyUnitId) {
    return tr('Select a family before saving the survey', 'सर्वे जतन करण्यापूर्वी कुटुंब निवडा');
  }
  if (!input.familyMemberId || isSyntheticMemberId(input.familyMemberId)) {
    return tr(
      'Please add this person as a family member before saving a survey',
      'सर्वे जतन करण्यापूर्वी कृपया या व्यक्तीची कुटुंबात सदस्य म्हणून नोंद करा'
    );
  }

  const answers = input.answers || {};
  const ignoredKeys = new Set(['recordedAt', 'memberName']);
  const hasMeaningfulAnswer = Object.entries(answers).some(([key, val]) => {
    if (ignoredKeys.has(key)) return false;
    if (val === null || val === undefined) return false;
    if (typeof val === 'string') return val.trim().length > 0;
    return true;
  });

  if (!hasMeaningfulAnswer) {
    return tr(
      'Please answer at least one question before saving',
      'जतन करण्यापूर्वी कृपया किमान एका प्रश्नाचे उत्तर द्या'
    );
  }

  return null;
}

export function validateReferralInput(
  input: {
    familyUnitId?: string;
    familyMemberId?: string;
    name?: string;
    reason?: string;
  },
  tr: Tr = defaultTr
): string | null {
  if (!input.familyUnitId) {
    return tr('Select a family before creating a referral', 'संदर्भ तयार करण्यापूर्वी कुटुंब निवडा');
  }
  if (!input.familyMemberId || isSyntheticMemberId(input.familyMemberId)) {
    return tr(
      'Please add this person as a family member before referring to CHO',
      'सीएचओकडे संदर्भ पाठवण्यापूर्वी कृपया या व्यक्तीची सदस्य म्हणून नोंद करा'
    );
  }
  if (!input.name || !input.name.trim()) {
    return tr('Member name is required for referral', 'संदर्भासाठी सदस्याचे नाव आवश्यक आहे');
  }
  const reason = (input.reason || '').trim();
  if (reason.length < 2) {
    return tr('Enter referral reason (at least 2 characters)', 'संदर्भाचे कारण लिहा (किमान २ अक्षरे)');
  }
  if (reason.length > 200) {
    return tr('Referral reason must be under 200 characters', 'संदर्भाचे कारण २०० अक्षरांपेक्षा कमी असावे');
  }
  return null;
}

export function validateVisitLogInput(
  input: {
    familyMemberId?: string;
    visitStatus: string;
    buildingName?: string;
    wing?: string;
    floor?: string;
    flatUnitNumber?: string;
    notes?: string;
  },
  tr: Tr = defaultTr
): string | null {
  if (!CANONICAL_VISIT_STATUSES.includes(input.visitStatus as VisitStatus)) {
    return tr('Choose a valid visit status', 'भेटीची वैध स्थिती निवडा');
  }
  if (isSyntheticMemberId(input.familyMemberId)) {
    return tr('Select a saved family member for the visit', 'भेटीसाठी नोंदवलेला कुटुंब सदस्य निवडा');
  }
  const addrErr =
    validateBuildingName(input.buildingName || '', tr) ||
    validateWing(input.wing || '', tr) ||
    validateFloor(input.floor || '', tr) ||
    validateFlatUnitNumber(input.flatUnitNumber || '', tr);
  if (addrErr) return addrErr;

  if (input.notes && input.notes.trim().length > 1000) {
    return tr('Visit notes must be under 1000 characters', 'भेटीची टीप १००० अक्षरांपेक्षा कमी असावी');
  }
  return null;
}

export function validateMeetingInput(
  input: {
    meetingDate: string;
    attendeesCount: number | string;
    venue: string;
    decisionsTaken: string;
  },
  tr: Tr = defaultTr
): string | null {
  if (!input.meetingDate || !toIsoDate(input.meetingDate)) {
    return tr('Enter a valid meeting date (DD/MM/YYYY)', 'बैठकीची वैध तारीख लिहा (DD/MM/YYYY)');
  }
  const countStr = input.attendeesCount != null ? String(input.attendeesCount).trim() : '';
  if (countStr !== '') {
    const n = strictNumber(countStr);
    if (n === null || !Number.isInteger(n) || n < 0 || n > 10000) {
      return tr('Enter a valid number of attendees', 'उपस्थित सदस्यांची वैध संख्या लिहा');
    }
  }
  const venue = (input.venue || '').trim();
  if ([...venue].length < 2) {
    return tr('Enter meeting location (at least 2 characters)', 'बैठकीचे स्थळ लिहा (किमान २ अक्षरे)');
  }
  const decisions = (input.decisionsTaken || '').trim();
  if ([...decisions].length < 2) {
    return tr('Enter decisions taken in the meeting', 'बैठकीतील निर्णय लिहा');
  }
  return null;
}

export function validateChildVaccineInput(
  input: {
    childMemberId?: string;
    vaccineName?: string;
    status?: string;
  },
  tr: Tr = defaultTr
): string | null {
  if (!input.childMemberId || isSyntheticMemberId(input.childMemberId)) {
    return tr(
      'Please add this child as a family member before updating vaccines',
      'लसीकरण नोंदवण्यापूर्वी कृपया बाळाची कुटुंबात सदस्य म्हणून नोंद करा'
    );
  }
  if (!input.vaccineName || !input.vaccineName.trim()) {
    return tr('Select a vaccine to update', 'अपडेट करण्यासाठी लस निवडा');
  }
  if (!['Given', 'Due', 'Not Given'].includes(String(input.status))) {
    return tr('Invalid vaccine status', 'लसीची स्थिती अवैध आहे');
  }
  return null;
}

export function validateAnmIdentifier(raw: string, tr: Tr = defaultTr): string | null {
  const trimmed = (raw || '').trim();
  if (!trimmed) {
    return tr('Scan the ANM QR or enter the code', 'एएनएमचा QR स्कॅन करा किंवा कोड लिहा');
  }
  let digits = trimmed.replace(/[^0-9]/g, '');
  if (digits.length === 12 && digits.startsWith('91')) digits = digits.slice(2);
  if (digits.length === 11 && digits.startsWith('0')) digits = digits.slice(1);
  const isPhone = /^[6-9]\d{9}$/.test(digits) && digits.length === trimmed.replace(/[+\-\s]/g, '').replace(/^91/, '').replace(/^0/, '').length;
  const isAnmQr = /^ANM(?:-QR)?-[A-Za-z0-9_-]{2,}$/i.test(trimmed);
  if (!isPhone && !isAnmQr) {
    return tr(
      'Enter a valid 10-digit ANM mobile number or ANM-QR code',
      'वैध १०-अंकी एएनएम मोबाईल नंबर किंवा ANM-QR कोड लिहा'
    );
  }
  return null;
}

export function formatSyncFailureReason(code?: string, tr: Tr = defaultTr): string {
  switch (code) {
    case 'FAMILY_NOT_FOUND':
      return tr('Parent family record was not found on server', 'कुटुंबाची नोंद सर्व्हरवर सापडली नाही');
    case 'MEMBER_NOT_FOUND':
      return tr('Family member record was not found on server', 'सदस्याची नोंद सर्व्हरवर सापडली नाही');
    case 'ANM_NOT_FOUND':
      return tr('ANM code did not match — scan the correct QR code', 'एएनएम कोड जुळला नाही — योग्य QR स्कॅन करा');
    case 'PHONE_IN_USE':
      return tr('This mobile number is already used by another record', 'हा मोबाईल नंबर दुसऱ्या नोंदीशी जोडलेला आहे');
    case 'OWNED_BY_OTHER_WORKER':
      return tr('This record belongs to another worker', 'ही नोंद दुसऱ्या कार्यकर्त्याची आहे');
    case 'SESSION_EXPIRED':
      return tr('Please sign in again', 'कृपया पुन्हा साइन इन करा');
    case 'LOCATION_OUT_OF_RANGE':
      return tr(
        'You are too far from this house (must be within 50 m)',
        'तुम्ही या घरापासून खूप दूर आहात (५० मीटरच्या आत असावे)'
      );
    case 'LOCATION_EVIDENCE_MISSING':
      return tr(
        'Turn on Location near the family house before saving changes',
        'बदल जतन करण्यासाठी कुटुंबाच्या घराजवळ लोकेशन सुरू ठेवा'
      );
    case 'LOCATION_ACCURACY_POOR':
      return tr(
        'Location signal is not accurate enough — step outdoors and try again',
        'लोकेशन सिग्नल पुरेसा अचूक नाही — मोकळ्या जागेत जाऊन पुन्हा प्रयत्न करा'
      );
    case 'LOCATION_EVIDENCE_STALE':
      return tr(
        'Location reading is too old — capture a fresh location and try again',
        'लोकेशन खूप जुने आहे — नवीन लोकेशन घेऊन पुन्हा प्रयत्न करा'
      );
    case 'INVALID_DATA':
    case 'INVALID_VISIT_STATUS':
    case 'MISSING_HEAD_NAME':
    case 'MISSING_NAME':
    case 'MISSING_RELATIONSHIP':
      return tr('Some required details are missing or invalid', 'नोंदीतील काही आवश्यक माहिती अपूर्ण किंवा चुकीची आहे');
    case 'UNSUPPORTED_ACTION':
      return tr('This saved change cannot be uploaded automatically', 'ही नोंद स्वयंचलित पाठवता येत नाही');
    default:
      return tr('Could not upload — tap Retry to send again', 'पाठवता आले नाही — पुन्हा प्रयत्न करण्यासाठी टॅप करा');
  }
}
