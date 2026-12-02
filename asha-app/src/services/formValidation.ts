/**
 * Field constraints for ASHA forms. Each validator returns an English/Marathi error message, or
 * null when the value is acceptable. Empty values are allowed unless `required` is set — the
 * caller decides which fields are mandatory.
 *
 * Ranges are physiological plausibility bounds (catch typos such as Hb 110 or BP 1208/0),
 * not clinical alert thresholds — those live in maternalMath.ts per the RCH/ANMOL spec.
 */
import { parseClinicalDate } from './maternalMath';

export type Tr = (en: string, mr: string) => string;

/** Strict decimal: "12", "12.5", "12,5" — no digit scraping from "12abc". */
export function strictNumber(value: unknown): number | null {
  if (value == null) return null;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  const s = String(value).trim().replace(',', '.');
  if (!/^\d+(\.\d+)?$/.test(s)) return null;
  return parseFloat(s);
}

const isBlank = (v: unknown) => v == null || String(v).trim() === '';

export const LIMITS = {
  nameMin: 2,
  nameMax: 60,
  ageMax: 120,
  pregnancyAgeMin: 15, // RCH eligible couple register: woman 15–49
  pregnancyAgeMax: 49,
  childAgeMax: 18,
  houseMax: 10,
  sysMin: 60,
  sysMax: 250,
  diaMin: 30,
  diaMax: 150,
  adultWeightMin: 20,
  adultWeightMax: 200,
  childWeightMin: 0.5,
  childWeightMax: 40,
  hbMin: 3,
  hbMax: 20,
  tabletsMax: 360,
} as const;

/** Person name: letters (Devanagari or Latin), spaces, dot, apostrophe, hyphen. No digits. */
export function validateName(value: string, tr: Tr, required = true): string | null {
  const v = (value || '').trim().replace(/\s+/g, ' ');
  if (!v) return required ? tr('Enter name', 'नाव भरा') : null;
  if (/[0-9०-९]/.test(v)) return tr('Name must not contain digits', 'नावात अंक नसावेत');
  if (!/^[A-Za-zÀ-ɏऀ-ॿ .'\-]+$/.test(v)) return tr('Use only letters in the name', 'नावात फक्त अक्षरे लिहा');
  if ([...v].length < LIMITS.nameMin) return tr('Name is too short', 'नाव खूप लहान आहे');
  if ([...v].length > LIMITS.nameMax) return tr(`Name must be under ${LIMITS.nameMax} characters`, `नाव ${LIMITS.nameMax} अक्षरांपेक्षा कमी असावे`);
  return null;
}

/** Indian mobile: exactly 10 digits, starting 6–9 (optional +91 / 0 prefix stripped). */
export function normalizePhone(value: string): string {
  let d = (value || '').replace(/[^0-9]/g, '');
  if (d.length === 12 && d.startsWith('91')) d = d.slice(2);
  if (d.length === 11 && d.startsWith('0')) d = d.slice(1);
  return d;
}

export function validatePhone(value: string, tr: Tr, required = false): string | null {
  const d = normalizePhone(value);
  if (!d) return required ? tr('Enter mobile number', 'मोबाइल नंबर भरा') : null;
  if (d.length !== 10) return tr('Mobile number must be 10 digits', 'मोबाइल नंबर १० अंकी असावा');
  if (!/^[6-9]/.test(d)) return tr('Mobile number must start with 6, 7, 8 or 9', 'मोबाइल नंबर ६, ७, ८ किंवा ९ ने सुरू व्हावा');
  if (/^(\d)\1{9}$/.test(d)) return tr('Enter a valid mobile number', 'योग्य मोबाइल नंबर लिहा');
  return null;
}

export function validateHouseNumber(value: string, tr: Tr): string | null {
  const v = (value || '').trim();
  if (!v) return tr('Enter house number', 'घर क्रमांक भरा');
  if (v.length > LIMITS.houseMax || !/^[A-Za-z0-9ऀ-ॿ\/\- ]+$/.test(v)) return tr('Enter a valid house number', 'योग्य घर क्रमांक लिहा');
  if (/^0+$/.test(v)) return tr('House number cannot be 0', 'घर क्रमांक ० असू शकत नाही');
  return null;
}

export function validateAge(value: string, tr: Tr): string | null {
  if (isBlank(value)) return null;
  const n = strictNumber(value);
  if (n === null || !Number.isInteger(n)) return tr('Enter age in completed years', 'वय पूर्ण वर्षांत लिहा');
  if (n > LIMITS.ageMax) return tr(`Age cannot exceed ${LIMITS.ageMax} years`, `वय ${LIMITS.ageMax} वर्षांपेक्षा जास्त नसावे`);
  return null;
}

/** Date of birth (DD/MM/YYYY): real calendar date, not in the future, not over 120 years ago. */
export function validateDob(value: string, tr: Tr): string | null {
  if (isBlank(value)) return null;
  const d = parseClinicalDate(value);
  if (!d) return tr('Enter date of birth as DD/MM/YYYY', 'जन्मतारीख DD/MM/YYYY स्वरूपात लिहा');
  if (d.getTime() > Date.now()) return tr('Date of birth cannot be in the future', 'जन्मतारीख भविष्यातील असू शकत नाही');
  const minYear = new Date().getFullYear() - LIMITS.ageMax;
  if (d.getFullYear() < minYear) return tr('Date of birth is not valid', 'जन्मतारीख योग्य नाही');
  return null;
}

/** Whole years between DOB and today. */
export function ageFromDob(value: string): number | null {
  const d = parseClinicalDate(value);
  if (!d) return null;
  const now = new Date();
  let age = now.getFullYear() - d.getFullYear();
  if (now.getMonth() < d.getMonth() || (now.getMonth() === d.getMonth() && now.getDate() < d.getDate())) age--;
  return age;
}

/** Age entered and age derived from DOB must agree (±1 year for birthday rounding). */
export function validateAgeMatchesDob(age: string, dob: string, tr: Tr): string | null {
  const a = strictNumber(age);
  const derived = ageFromDob(dob);
  if (a === null || derived === null) return null;
  if (Math.abs(a - derived) > 1) return tr(`Age by date of birth is ${derived} years`, `जन्मतारखेनुसार वय ${derived} वर्षे आहे`);
  return null;
}

export function validatePregnancyAge(age: number | null, tr: Tr): string | null {
  if (age === null) return null;
  if (age < LIMITS.pregnancyAgeMin || age > LIMITS.pregnancyAgeMax)
  return tr(
    `Pregnant woman's age must be ${LIMITS.pregnancyAgeMin}–${LIMITS.pregnancyAgeMax} years`,
    `गरोदर महिलेचे वय ${LIMITS.pregnancyAgeMin}–${LIMITS.pregnancyAgeMax} वर्षे असावे`
  );
  return null;
}

/** "120/80": systolic 60–250, diastolic 30–150, systolic above diastolic. */
export function validateBp(value: string, tr: Tr): string | null {
  if (isBlank(value)) return null;
  const m = String(value).trim().match(/^(\d{2,3})\s*\/\s*(\d{2,3})$/);
  if (!m) return tr('Enter BP in 120/80 format', 'बी.पी. 120/80 असा लिहा');
  const sys = +m[1];
  const dia = +m[2];
  if (sys < LIMITS.sysMin || sys > LIMITS.sysMax) return tr(`Systolic BP must be ${LIMITS.sysMin}–${LIMITS.sysMax}`, `वरचा बी.पी. ${LIMITS.sysMin}–${LIMITS.sysMax} असावा`);
  if (dia < LIMITS.diaMin || dia > LIMITS.diaMax) return tr(`Diastolic BP must be ${LIMITS.diaMin}–${LIMITS.diaMax}`, `खालचा बी.पी. ${LIMITS.diaMin}–${LIMITS.diaMax} असावा`);
  if (sys <= dia) return tr('Systolic BP must be higher than diastolic BP', 'वरचा बी.पी. खालच्यापेक्षा जास्त असावा');
  return null;
}

  function validateRange(value: unknown, min: number, max: number, unitEn: string, unitMr: string, tr: Tr, integer = false): string | null {
    if (isBlank(value)) return null;
    const n = strictNumber(value);
    if (n === null || (integer && !Number.isInteger(n))) return tr('Enter digits only', 'फक्त अंक लिहा');
    if (n < min || n > max) return tr(`Enter a value between ${min} and ${max} ${unitEn}`, `${min} ते ${max} ${unitMr} दरम्यान लिहा`);
    return null;
  }

  export const validateAdultWeight = (v: unknown, tr: Tr) =>
  validateRange(v, LIMITS.adultWeightMin, LIMITS.adultWeightMax, 'kg', 'किलो', tr);
  export const validateChildWeight = (v: unknown, tr: Tr) =>
  validateRange(v, LIMITS.childWeightMin, LIMITS.childWeightMax, 'kg', 'किलो', tr);
  export const validateHb = (v: unknown, tr: Tr) => validateRange(v, LIMITS.hbMin, LIMITS.hbMax, 'g/dL', 'g/dL', tr);
  export const validateTablets = (v: unknown, tr: Tr) =>
  validateRange(v, 0, LIMITS.tabletsMax, 'tablets', 'गोळ्या', tr, true);

  /** Keeps only characters a numeric field can contain (digits + one decimal point). */
  export function sanitizeDecimal(raw: string): string {
    const s = raw.replace(',', '.').replace(/[^0-9.]/g, '');
    const i = s.indexOf('.');
    return i < 0 ? s : s.slice(0, i + 1) + s.slice(i + 1).replace(/\./g, '');
  }

  export const sanitizeInteger = (raw: string) => raw.replace(/[^0-9]/g, '');
