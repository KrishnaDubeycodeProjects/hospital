/**
 * Centralised, auditable, clinically grounded prioritisation, UIP child immunisation
 * schedule, and structured maternal/postnatal care timeline engine.
 *
 * Rules enforced:
 * - No arbitrary 7-day countdown priority.
 * - Uses official Indian Universal Immunisation Programme (UIP) schedule for child vaccines;
 *   locally configurable/endemic items (e.g., JE-1/JE-2) are marked awaitingLocalApproval.
 * - Never marks a vaccine Administered just because its due date passed.
 * - Flags missing/inconsistent DOB or record discrepancies as Record Verification Required.
 * - Never auto-diagnoses high-risk pregnancy (HRP); respects formally recorded HRP status
 *   and raises separate clinical screening alerts for ASHA/ANM referral when vitals need review.
 * - Transitions delivered pregnancies cleanly into postnatal (HBNC) follow-up.
 */
import {
  ChildVaccinationRecord,
  ChildVaccineDoseRecord,
  ChildVaccineDoseStatus,
  FamilyMember,
  FamilyUnit,
  FollowUpTask,
  PregnancyCareRecord,
  VisitLog,
} from '../types/storage';
import { formatBuildingLabel } from './locationHeatmap';
import { calculateEdd, formatClinicalDate, parseClinicalDate, toIsoDate } from './maternalMath';

export type HealthcarePriorityLevel = 'Urgent' | 'Due' | 'Upcoming' | 'Routine';

export interface UipScheduleMetadata {
  scheduleVersion: string;
  source: string;
  effectiveDate: string;
  region: string;
  notes?: string;
}

export const UIP_SCHEDULE_METADATA: UipScheduleMetadata = {
  scheduleVersion: '2025.1-IN-MH',
  source:
    'National Universal Immunisation Programme (MoHFW, India) & Maharashtra Public Health Schedule',
  effectiveDate: '2025-01-01',
  region: 'India / Maharashtra (MBMC — JE configurable local approval)',
  notes:
    'Covers birth through 16 years including 9-dose Vitamin A prophylaxis (9 months to 5 years) and Td-10 / Td-16 adolescent boosters. JE-1/JE-2 require local endemicity approval.',
};

export type PriorityProgramme =
  | 'Pregnancy Care'
  | 'Postnatal Care'
  | 'Child Immunisation'
  | 'Referral Follow-up'
  | 'Chronic / NCD'
  | 'Household Follow-up';

export interface UipScheduleEntry {
  key: string;
  legacyKeys?: string[];
  vaccineNameEn: string;
  vaccineNameMr: string;
  doseNumber: string;
  scheduledAgeEn: string;
  scheduledAgeMr: string;
  dueAgeDays: number;
  windowEndAgeDays: number;
  maxAgeDays?: number;
  dueAgeMonths?: number;
  windowEndAgeMonths?: number;
  officialSchedule: true;
  configurableLocalApproval?: boolean;
  localProgramNoteEn?: string;
  localProgramNoteMr?: string;
}

export interface ComputedChildVaccineDose {
  key: string;
  vaccineNameEn: string;
  vaccineNameMr: string;
  doseNumber: string;
  scheduledAgeEn: string;
  scheduledAgeMr: string;
  dueDateIso: string | null;
  windowEndDateIso: string | null;
  actualDateIso: string | null;
  status: ChildVaccineDoseStatus;
  facilityOrProvider?: string;
  notes?: string;
  deferralReason?: string;
  authorisedRecord: boolean;
  awaitingLocalApproval: boolean;
  daysOverdue: number;
  nextDoseKey?: string;
  nextDoseNameEn?: string;
  nextDoseDueDateIso?: string | null;
}

export interface ChildImmunisationTimeline {
  scheduleVersion: string;
  childMemberId: string;
  childName: string;
  dobIso: string | null;
  dobReliable: boolean;
  verificationIssueEn?: string;
  verificationIssueMr?: string;
  doses: ComputedChildVaccineDose[];
  counts: {
    administered: number;
    overdue: number;
    due: number;
    missed: number;
    deferred: number;
    notYetDue: number;
    verificationRequired: number;
    total: number;
  };
  nextScheduledDose: ComputedChildVaccineDose | null;
  priorityLevel: HealthcarePriorityLevel;
}

export type MilestoneStatus =
  | 'Completed'
  | 'Due'
  | 'Overdue'
  | 'Upcoming'
  | 'Record Verification Required';

export interface PregnancyMilestone {
  id: string;
  phase: 'ANC' | 'PNC';
  titleEn: string;
  titleMr: string;
  windowLabelEn: string;
  windowLabelMr: string;
  dueDateIso: string | null;
  completedDateIso: string | null;
  status: MilestoneStatus;
  daysOverdue: number;
}

export interface PregnancyTimelineSummary {
  memberId: string;
  name: string;
  phase: 'ACTIVE_PREGNANCY' | 'POSTNATAL';
  registrationDateIso: string | null;
  lmpIso: string | null;
  eddIso: string | null;
  deliveryDateIso: string | null;
  deliveryOutcome?: FamilyMember['deliveryOutcome'];
  gestationalWeeks: number | null;
  datesReliable: boolean;
  verificationIssueEn?: string;
  verificationIssueMr?: string;
  formallyHighRisk: boolean;
  hrpRecordedBy?: string;
  screeningAlerts: { en: string; mr: string }[];
  requiredMilestonesCount: number;
  completedMilestonesCount: number;
  pendingMilestonesCount: number;
  milestones: PregnancyMilestone[];
  nextActionMilestone: PregnancyMilestone | null;
  priorityLevel: HealthcarePriorityLevel;
}

export interface PriorityWorkItem {
  id: string;
  priorityLevel: HealthcarePriorityLevel;
  assignmentStatus: 'Pending' | 'Completed' | 'Approved by CHO' | 'Referral Open';
  programme: PriorityProgramme;
  familyUnitId: string;
  memberId?: string;
  followUpId?: string;
  beneficiaryName: string;
  familyHeadName: string;
  houseNumber: string;
  buildingLabel: string;
  areaLabel: string;
  reasonEn: string;
  reasonMr: string;
  requiredActionEn: string;
  requiredActionMr: string;
  dueDateIso: string | null;
  daysDelta: number; // positive = days overdue, negative = days until due, 0 = due today
  sortScore: number;
  openTarget: 'childVax' | 'pregnancy' | 'family' | 'followup';
  isSupervisorTask?: boolean;
}

/**
 * Official Universal Immunisation Programme (UIP) schedule — Ministry of Health & Family Welfare (India).
 * Endemic/regional vaccines (such as JE in non-endemic districts) carry configurableLocalApproval=true
 * so local district/MBMC approval status is transparently shown and never misrepresented.
 */
export const OFFICIAL_UIP_SCHEDULE: readonly UipScheduleEntry[] = [
  {
    key: 'BCG',
    vaccineNameEn: 'BCG',
    vaccineNameMr: 'बीसीजी (क्षयरोग लस)',
    doseNumber: 'Birth',
    scheduledAgeEn: 'At Birth',
    scheduledAgeMr: 'जन्मावेळी',
    dueAgeDays: 0,
    windowEndAgeDays: 30,
    maxAgeDays: 365,
    officialSchedule: true,
  },
  {
    key: 'OPV-0',
    vaccineNameEn: 'OPV (Zero Dose)',
    vaccineNameMr: 'ओपीव्ही (जन्म डोस)',
    doseNumber: 'Dose 0',
    scheduledAgeEn: 'At Birth (up to 15 days)',
    scheduledAgeMr: 'जन्मावेळी (१५ दिवसांपर्यंत)',
    dueAgeDays: 0,
    windowEndAgeDays: 15,
    maxAgeDays: 15,
    officialSchedule: true,
  },
  {
    key: 'HepB-Birth',
    legacyKeys: ['HepB-0'],
    vaccineNameEn: 'Hepatitis B (Birth Dose)',
    vaccineNameMr: 'हिपॅटायटिस बी (जन्म डोस)',
    doseNumber: 'Birth',
    scheduledAgeEn: 'At Birth (within 24 hrs)',
    scheduledAgeMr: 'जन्मावेळी (२४ तासांत)',
    dueAgeDays: 0,
    windowEndAgeDays: 1,
    maxAgeDays: 1,
    officialSchedule: true,
  },
  {
    key: 'OPV-1',
    vaccineNameEn: 'OPV-1',
    vaccineNameMr: 'ओपीव्ही-१',
    doseNumber: 'Dose 1',
    scheduledAgeEn: '6 Weeks',
    scheduledAgeMr: '६ आठवडे',
    dueAgeDays: 42,
    windowEndAgeDays: 56,
    officialSchedule: true,
  },
  {
    key: 'Penta-1',
    legacyKeys: ['Pentavalent-1'],
    vaccineNameEn: 'Pentavalent-1',
    vaccineNameMr: 'पेंटाव्हॅलेंट-१',
    doseNumber: 'Dose 1',
    scheduledAgeEn: '6 Weeks',
    scheduledAgeMr: '६ आठवडे',
    dueAgeDays: 42,
    windowEndAgeDays: 56,
    officialSchedule: true,
  },
  {
    key: 'RVV-1',
    legacyKeys: ['Rotavirus-1'],
    vaccineNameEn: 'Rotavirus (RVV-1)',
    vaccineNameMr: 'रोटाव्हायरस-१',
    doseNumber: 'Dose 1',
    scheduledAgeEn: '6 Weeks',
    scheduledAgeMr: '६ आठवडे',
    dueAgeDays: 42,
    windowEndAgeDays: 56,
    officialSchedule: true,
  },
  {
    key: 'fIPV-1',
    legacyKeys: ['IPV-1'],
    vaccineNameEn: 'fIPV-1',
    vaccineNameMr: 'एफआयपीव्ही-१',
    doseNumber: 'Dose 1',
    scheduledAgeEn: '6 Weeks',
    scheduledAgeMr: '६ आठवडे',
    dueAgeDays: 42,
    windowEndAgeDays: 56,
    officialSchedule: true,
  },
  {
    key: 'PCV-1',
    vaccineNameEn: 'PCV-1',
    vaccineNameMr: 'पीसीव्ही-१',
    doseNumber: 'Dose 1',
    scheduledAgeEn: '6 Weeks',
    scheduledAgeMr: '६ आठवडे',
    dueAgeDays: 42,
    windowEndAgeDays: 56,
    officialSchedule: true,
  },
  {
    key: 'OPV-2',
    vaccineNameEn: 'OPV-2',
    vaccineNameMr: 'ओपीव्ही-२',
    doseNumber: 'Dose 2',
    scheduledAgeEn: '10 Weeks',
    scheduledAgeMr: '१० आठवडे',
    dueAgeDays: 70,
    windowEndAgeDays: 84,
    officialSchedule: true,
  },
  {
    key: 'Penta-2',
    legacyKeys: ['Pentavalent-2'],
    vaccineNameEn: 'Pentavalent-2',
    vaccineNameMr: 'पेंटाव्हॅलेंट-२',
    doseNumber: 'Dose 2',
    scheduledAgeEn: '10 Weeks',
    scheduledAgeMr: '१० आठवडे',
    dueAgeDays: 70,
    windowEndAgeDays: 84,
    officialSchedule: true,
  },
  {
    key: 'RVV-2',
    legacyKeys: ['Rotavirus-2'],
    vaccineNameEn: 'Rotavirus (RVV-2)',
    vaccineNameMr: 'रोटाव्हायरस-२',
    doseNumber: 'Dose 2',
    scheduledAgeEn: '10 Weeks',
    scheduledAgeMr: '१० आठवडे',
    dueAgeDays: 70,
    windowEndAgeDays: 84,
    officialSchedule: true,
  },
  {
    key: 'OPV-3',
    vaccineNameEn: 'OPV-3',
    vaccineNameMr: 'ओपीव्ही-३',
    doseNumber: 'Dose 3',
    scheduledAgeEn: '14 Weeks',
    scheduledAgeMr: '१४ आठवडे',
    dueAgeDays: 98,
    windowEndAgeDays: 112,
    officialSchedule: true,
  },
  {
    key: 'Penta-3',
    legacyKeys: ['Pentavalent-3'],
    vaccineNameEn: 'Pentavalent-3',
    vaccineNameMr: 'पेंटाव्हॅलेंट-३',
    doseNumber: 'Dose 3',
    scheduledAgeEn: '14 Weeks',
    scheduledAgeMr: '१४ आठवडे',
    dueAgeDays: 98,
    windowEndAgeDays: 112,
    officialSchedule: true,
  },
  {
    key: 'RVV-3',
    legacyKeys: ['Rotavirus-3'],
    vaccineNameEn: 'Rotavirus (RVV-3)',
    vaccineNameMr: 'रोटाव्हायरस-३',
    doseNumber: 'Dose 3',
    scheduledAgeEn: '14 Weeks',
    scheduledAgeMr: '१४ आठवडे',
    dueAgeDays: 98,
    windowEndAgeDays: 112,
    officialSchedule: true,
  },
  {
    key: 'fIPV-2',
    legacyKeys: ['IPV-2'],
    vaccineNameEn: 'fIPV-2',
    vaccineNameMr: 'एफआयपीव्ही-२',
    doseNumber: 'Dose 2',
    scheduledAgeEn: '14 Weeks',
    scheduledAgeMr: '१४ आठवडे',
    dueAgeDays: 98,
    windowEndAgeDays: 112,
    officialSchedule: true,
  },
  {
    key: 'PCV-2',
    vaccineNameEn: 'PCV-2',
    vaccineNameMr: 'पीसीव्ही-२',
    doseNumber: 'Dose 2',
    scheduledAgeEn: '14 Weeks',
    scheduledAgeMr: '१४ आठवडे',
    dueAgeDays: 98,
    windowEndAgeDays: 112,
    officialSchedule: true,
  },
  {
    key: 'MR-1',
    legacyKeys: ['Measles-1'],
    vaccineNameEn: 'MR-1 (Measles-Rubella)',
    vaccineNameMr: 'एमआर-१ (गोवर-रुबेला)',
    doseNumber: 'Dose 1',
    scheduledAgeEn: '9 Months',
    scheduledAgeMr: '९ महिने',
    dueAgeDays: 270,
    windowEndAgeDays: 300,
    dueAgeMonths: 9,
    windowEndAgeMonths: 10,
    maxAgeDays: 1825,
    officialSchedule: true,
  },
  {
    key: 'fIPV-3',
    vaccineNameEn: 'fIPV-3',
    vaccineNameMr: 'एफआयपीव्ही-३',
    doseNumber: 'Dose 3',
    scheduledAgeEn: '9 Months',
    scheduledAgeMr: '९ महिने',
    dueAgeDays: 270,
    windowEndAgeDays: 300,
    dueAgeMonths: 9,
    windowEndAgeMonths: 10,
    maxAgeDays: 1825,
    officialSchedule: true,
  },
  {
    key: 'PCV-Booster',
    vaccineNameEn: 'PCV Booster',
    vaccineNameMr: 'पीसीव्ही बुस्टर',
    doseNumber: 'Booster',
    scheduledAgeEn: '9 Months',
    scheduledAgeMr: '९ महिने',
    dueAgeDays: 270,
    windowEndAgeDays: 300,
    dueAgeMonths: 9,
    windowEndAgeMonths: 10,
    maxAgeDays: 730,
    officialSchedule: true,
  },
  {
    key: 'Vitamin-A-1',
    legacyKeys: ['VitA-1', 'Vitamin A-1'],
    vaccineNameEn: 'Vitamin A Dose 1 (1 lakh IU)',
    vaccineNameMr: 'जीवनसत्त्व अ डोस १ (१ लाख IU)',
    doseNumber: 'Dose 1',
    scheduledAgeEn: '9 Months',
    scheduledAgeMr: '९ महिने',
    dueAgeDays: 270,
    windowEndAgeDays: 300,
    dueAgeMonths: 9,
    windowEndAgeMonths: 10,
    maxAgeDays: 1855,
    officialSchedule: true,
  },
  {
    key: 'JE-1',
    vaccineNameEn: 'JE-1 (Endemic Districts)',
    vaccineNameMr: 'जेई-१ (स्थानिक निर्देशानुसार)',
    doseNumber: 'Dose 1',
    scheduledAgeEn: '9 Months',
    scheduledAgeMr: '९ महिने',
    dueAgeDays: 270,
    windowEndAgeDays: 300,
    dueAgeMonths: 9,
    windowEndAgeMonths: 10,
    maxAgeDays: 5475,
    officialSchedule: true,
    configurableLocalApproval: true,
    localProgramNoteEn: 'Regional endemic districts only — awaiting MBMC/district approval before mandatory scheduling',
    localProgramNoteMr: 'फक्त स्थानिक आजारग्रस्त जिल्ह्यांसाठी — एमबीएमसी/जिल्हा मंजुरीच्या अधीन',
  },
  {
    key: 'MR-2',
    legacyKeys: ['Measles-2'],
    vaccineNameEn: 'MR-2 (Measles-Rubella)',
    vaccineNameMr: 'एमआर-२ (गोवर-रुबेला)',
    doseNumber: 'Dose 2',
    scheduledAgeEn: '16–24 Months',
    scheduledAgeMr: '१६–२४ महिने',
    dueAgeDays: 480,
    windowEndAgeDays: 730,
    dueAgeMonths: 16,
    windowEndAgeMonths: 24,
    maxAgeDays: 1825,
    officialSchedule: true,
  },
  {
    key: 'DPT-Booster-1',
    vaccineNameEn: 'DPT Booster-1',
    vaccineNameMr: 'डीपीटी बुस्टर-१',
    doseNumber: 'Booster 1',
    scheduledAgeEn: '16–24 Months',
    scheduledAgeMr: '१६–२४ महिने',
    dueAgeDays: 480,
    windowEndAgeDays: 730,
    dueAgeMonths: 16,
    windowEndAgeMonths: 24,
    maxAgeDays: 2555,
    officialSchedule: true,
  },
  {
    key: 'OPV-Booster',
    vaccineNameEn: 'OPV Booster',
    vaccineNameMr: 'ओपीव्ही बुस्टर',
    doseNumber: 'Booster',
    scheduledAgeEn: '16–24 Months',
    scheduledAgeMr: '१६–२४ महिने',
    dueAgeDays: 480,
    windowEndAgeDays: 730,
    dueAgeMonths: 16,
    windowEndAgeMonths: 24,
    maxAgeDays: 1825,
    officialSchedule: true,
  },
  {
    key: 'JE-2',
    vaccineNameEn: 'JE-2 (Endemic Districts)',
    vaccineNameMr: 'जेई-२ (स्थानिक निर्देशानुसार)',
    doseNumber: 'Dose 2',
    scheduledAgeEn: '16–24 Months',
    scheduledAgeMr: '१६–२४ महिने',
    dueAgeDays: 480,
    windowEndAgeDays: 730,
    dueAgeMonths: 16,
    windowEndAgeMonths: 24,
    maxAgeDays: 5475,
    officialSchedule: true,
    configurableLocalApproval: true,
    localProgramNoteEn: 'Regional endemic districts only — awaiting MBMC/district approval before mandatory scheduling',
    localProgramNoteMr: 'फक्त स्थानिक आजारग्रस्त जिल्ह्यांसाठी — एमबीएमसी/जिल्हा मंजुरीच्या अधीन',
  },
  {
    key: 'Vitamin-A-2',
    legacyKeys: ['VitA-2', 'Vitamin A-2'],
    vaccineNameEn: 'Vitamin A Dose 2 (2 lakh IU)',
    vaccineNameMr: 'जीवनसत्त्व अ डोस २ (२ लाख IU)',
    doseNumber: 'Dose 2',
    scheduledAgeEn: '16–18 Months',
    scheduledAgeMr: '१६–१८ महिने',
    dueAgeDays: 480,
    windowEndAgeDays: 570,
    dueAgeMonths: 16,
    windowEndAgeMonths: 18,
    maxAgeDays: 1855,
    officialSchedule: true,
  },
  {
    key: 'Vitamin-A-3',
    legacyKeys: ['VitA-3'],
    vaccineNameEn: 'Vitamin A Dose 3 (2 lakh IU)',
    vaccineNameMr: 'जीवनसत्त्व अ डोस ३ (२ लाख IU)',
    doseNumber: 'Dose 3',
    scheduledAgeEn: '24 Months (2 Years)',
    scheduledAgeMr: '२४ महिने (२ वर्षे)',
    dueAgeDays: 730,
    windowEndAgeDays: 760,
    dueAgeMonths: 24,
    windowEndAgeMonths: 25,
    maxAgeDays: 1855,
    officialSchedule: true,
  },
  {
    key: 'Vitamin-A-4',
    legacyKeys: ['VitA-4'],
    vaccineNameEn: 'Vitamin A Dose 4 (2 lakh IU)',
    vaccineNameMr: 'जीवनसत्त्व अ डोस ४ (२ लाख IU)',
    doseNumber: 'Dose 4',
    scheduledAgeEn: '30 Months (2.5 Years)',
    scheduledAgeMr: '३० महिने (२.५ वर्षे)',
    dueAgeDays: 912,
    windowEndAgeDays: 942,
    dueAgeMonths: 30,
    windowEndAgeMonths: 31,
    maxAgeDays: 1855,
    officialSchedule: true,
  },
  {
    key: 'Vitamin-A-5',
    legacyKeys: ['VitA-5'],
    vaccineNameEn: 'Vitamin A Dose 5 (2 lakh IU)',
    vaccineNameMr: 'जीवनसत्त्व अ डोस ५ (२ लाख IU)',
    doseNumber: 'Dose 5',
    scheduledAgeEn: '36 Months (3 Years)',
    scheduledAgeMr: '३६ महिने (३ वर्षे)',
    dueAgeDays: 1095,
    windowEndAgeDays: 1125,
    dueAgeMonths: 36,
    windowEndAgeMonths: 37,
    maxAgeDays: 1855,
    officialSchedule: true,
  },
  {
    key: 'Vitamin-A-6',
    legacyKeys: ['VitA-6'],
    vaccineNameEn: 'Vitamin A Dose 6 (2 lakh IU)',
    vaccineNameMr: 'जीवनसत्त्व अ डोस ६ (२ लाख IU)',
    doseNumber: 'Dose 6',
    scheduledAgeEn: '42 Months (3.5 Years)',
    scheduledAgeMr: '४२ महिने (३.५ वर्षे)',
    dueAgeDays: 1277,
    windowEndAgeDays: 1307,
    dueAgeMonths: 42,
    windowEndAgeMonths: 43,
    maxAgeDays: 1855,
    officialSchedule: true,
  },
  {
    key: 'Vitamin-A-7',
    legacyKeys: ['VitA-7'],
    vaccineNameEn: 'Vitamin A Dose 7 (2 lakh IU)',
    vaccineNameMr: 'जीवनसत्त्व अ डोस ७ (२ लाख IU)',
    doseNumber: 'Dose 7',
    scheduledAgeEn: '48 Months (4 Years)',
    scheduledAgeMr: '४८ महिने (४ वर्षे)',
    dueAgeDays: 1460,
    windowEndAgeDays: 1490,
    dueAgeMonths: 48,
    windowEndAgeMonths: 49,
    maxAgeDays: 1855,
    officialSchedule: true,
  },
  {
    key: 'Vitamin-A-8',
    legacyKeys: ['VitA-8'],
    vaccineNameEn: 'Vitamin A Dose 8 (2 lakh IU)',
    vaccineNameMr: 'जीवनसत्त्व अ डोस ८ (२ लाख IU)',
    doseNumber: 'Dose 8',
    scheduledAgeEn: '54 Months (4.5 Years)',
    scheduledAgeMr: '५४ महिने (४.५ वर्षे)',
    dueAgeDays: 1642,
    windowEndAgeDays: 1672,
    dueAgeMonths: 54,
    windowEndAgeMonths: 55,
    maxAgeDays: 1855,
    officialSchedule: true,
  },
  {
    key: 'Vitamin-A-9',
    legacyKeys: ['VitA-9'],
    vaccineNameEn: 'Vitamin A Dose 9 (2 lakh IU)',
    vaccineNameMr: 'जीवनसत्त्व अ डोस ९ (२ लाख IU)',
    doseNumber: 'Dose 9',
    scheduledAgeEn: '60 Months (5 Years)',
    scheduledAgeMr: '६० महिने (५ वर्षे)',
    dueAgeDays: 1825,
    windowEndAgeDays: 1855,
    dueAgeMonths: 60,
    windowEndAgeMonths: 61,
    maxAgeDays: 1855,
    officialSchedule: true,
  },
  {
    key: 'DPT-Booster-2',
    vaccineNameEn: 'DPT Booster-2',
    vaccineNameMr: 'डीपीटी बुस्टर-२',
    doseNumber: 'Booster 2',
    scheduledAgeEn: '5–6 Years',
    scheduledAgeMr: '५–६ वर्षे',
    dueAgeDays: 1825,
    windowEndAgeDays: 2190,
    dueAgeMonths: 60,
    windowEndAgeMonths: 72,
    maxAgeDays: 2555,
    officialSchedule: true,
  },
  {
    key: 'Td-10',
    legacyKeys: ['TT-10', 'Td10'],
    vaccineNameEn: 'Td-10 (Tetanus & Adult Diphtheria)',
    vaccineNameMr: 'टीडी-१० (धनुर्वात व घटसर्प लस)',
    doseNumber: '10 Years',
    scheduledAgeEn: '10 Years',
    scheduledAgeMr: '१० वर्षे',
    dueAgeDays: 3650,
    windowEndAgeDays: 4015,
    dueAgeMonths: 120,
    windowEndAgeMonths: 132,
    officialSchedule: true,
  },
  {
    key: 'Td-16',
    legacyKeys: ['TT-16', 'Td16'],
    vaccineNameEn: 'Td-16 (Tetanus & Adult Diphtheria)',
    vaccineNameMr: 'टीडी-१६ (धनुर्वात व घटसर्प लस)',
    doseNumber: '16 Years',
    scheduledAgeEn: '16 Years',
    scheduledAgeMr: '१६ वर्षे',
    dueAgeDays: 5840,
    windowEndAgeDays: 6205,
    dueAgeMonths: 192,
    windowEndAgeMonths: 204,
    officialSchedule: true,
  },
];

const MS_PER_DAY = 86400000;

function addDays(date: Date, days: number): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days);
}

/** True calendar month addition with end-of-month clamping (e.g. Jan 31 + 1m -> Feb 28/29). */
export function addMonths(date: Date, months: number): Date {
  const targetMonth = date.getMonth() + months;
  const probe = new Date(date.getFullYear(), targetMonth, 1);
  const lastDayOfTarget = new Date(probe.getFullYear(), probe.getMonth() + 1, 0).getDate();
  return new Date(probe.getFullYear(), probe.getMonth(), Math.min(date.getDate(), lastDayOfTarget));
}

function computeEntryDueDate(dobDate: Date, entry: UipScheduleEntry): Date {
  return entry.dueAgeMonths != null ? addMonths(dobDate, entry.dueAgeMonths) : addDays(dobDate, entry.dueAgeDays);
}

function computeEntryWindowEndDate(dobDate: Date, entry: UipScheduleEntry): Date {
  return entry.windowEndAgeMonths != null
    ? addMonths(dobDate, entry.windowEndAgeMonths)
    : addDays(dobDate, entry.windowEndAgeDays);
}

function diffDays(later: Date, earlier: Date): number {
  const utcLater = Date.UTC(later.getFullYear(), later.getMonth(), later.getDate());
  const utcEarlier = Date.UTC(earlier.getFullYear(), earlier.getMonth(), earlier.getDate());
  return Math.round((utcLater - utcEarlier) / MS_PER_DAY);
}

function readExistingDose(
  entry: UipScheduleEntry,
  doseRecords: Record<string, ChildVaccineDoseRecord> | undefined,
  legacyVaccines: Record<string, 'Given' | 'Due' | 'Not Given'> | undefined
): ChildVaccineDoseRecord | null {
  const keys = [entry.key, ...(entry.legacyKeys || [])];
  for (const k of keys) {
    if (doseRecords && doseRecords[k]) {
      const rec = doseRecords[k];
      if (
        rec.status === 'Administered' &&
        !rec.administeredDate &&
        !rec.facilityOrProvider &&
        !rec.facility &&
        !rec.provider &&
        rec.authorisedRecord !== true
      ) {
        return {
          ...rec,
          status: 'Record Verification Required',
          authorisedRecord: false,
        };
      }
      return rec;
    }
  }
  for (const k of keys) {
    const leg = legacyVaccines?.[k];
    if (leg === 'Given') {
      return {
        vaccineKey: entry.key,
        status: 'Record Verification Required',
        authorisedRecord: false,
        notes: 'Legacy "Given" record without administration date or facility — verify MCP card',
      };
    }
    if (leg === 'Not Given') {
      return {
        vaccineKey: entry.key,
        status: 'Deferred',
      };
    }
  }
  return null;
}

export function generateChildImmunisationTimeline(
  child: Pick<FamilyMember, 'id' | 'name' | 'dob' | 'age' | 'childVaccinations'>,
  vaxRecord?: ChildVaccinationRecord | null,
  today: Date = new Date(),
  options?: { jeEndemicApproved?: boolean }
): ChildImmunisationTimeline {
  const dobDate = parseClinicalDate(child.dob || vaxRecord?.dob);
  const todayMidnight = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const ageDays = dobDate != null ? diffDays(todayMidnight, dobDate) : null;
  const dobInFuture = ageDays != null && ageDays < 0;
  const dobTooOld = ageDays != null && ageDays > 365 * 18;
  const dobReliable = Boolean(dobDate && !dobInFuture && !dobTooOld);
  const isAdolescentCohort = Boolean(dobReliable && ageDays != null && ageDays > 365 * 7);

  const doseRecords = vaxRecord?.doseRecords || child.childVaccinations;
  const legacyVaccines = vaxRecord?.vaccines;

  let verificationIssueEn: string | undefined;
  let verificationIssueMr: string | undefined;
  if (!dobDate) {
    verificationIssueEn = 'Child date of birth is missing — check birth or immunisation card before scheduling.';
    verificationIssueMr = 'बाळाची जन्मतारीख नोंदवलेली नाही — वेळापत्रकापूर्वी जन्मतारीख तपासा.';
  } else if (dobInFuture) {
    verificationIssueEn = 'Recorded date of birth is in the future — please check the birth record.';
    verificationIssueMr = 'नोंदवलेली जन्मतारीख भविष्यातील आहे — नोंदीची पडताळणी आवश्यक आहे.';
  }

  const doses: ComputedChildVaccineDose[] = OFFICIAL_UIP_SCHEDULE.map((entry, idx) => {
    const existing = readExistingDose(entry, doseRecords, legacyVaccines);
    const awaitingLocalApproval = Boolean(
      entry.configurableLocalApproval && !options?.jeEndemicApproved
    );
    const dueDate = dobReliable && dobDate ? computeEntryDueDate(dobDate, entry) : null;
    const windowEnd = dobReliable && dobDate ? computeEntryWindowEndDate(dobDate, entry) : null;
    const dueDateIso = dueDate ? formatClinicalDate(dueDate) : null;
    const windowEndDateIso = windowEnd ? formatClinicalDate(windowEnd) : null;
    const actualDateObj = existing?.administeredDate ? parseClinicalDate(existing.administeredDate) : null;
    const inconsistentAdminDate = Boolean(
      actualDateObj && dobDate && diffDays(actualDateObj, dobDate) < 0
    );
    const outsideAdolescentCohort = isAdolescentCohort && entry.dueAgeDays < 2500 && !existing;

    let status: ChildVaccineDoseStatus;
    let daysOverdue = 0;

    if (!dobReliable || inconsistentAdminDate) {
      status =
        existing?.status === 'Administered' && !inconsistentAdminDate && existing.authorisedRecord !== false
          ? 'Administered'
          : 'Record Verification Required';
      if (inconsistentAdminDate) {
        verificationIssueEn =
          verificationIssueEn || 'Vaccine date is earlier than child date of birth — please verify.';
        verificationIssueMr =
          verificationIssueMr || 'लस दिल्याची तारीख जन्मतारखेपेक्षा आधीची आहे — पडताळणी करा.';
      }
    } else if (existing?.status === 'Administered' && existing.authorisedRecord !== false) {
      status = 'Administered';
    } else if (
      existing?.status === 'Record Verification Required' ||
      (existing?.status === 'Administered' && existing.authorisedRecord === false)
    ) {
      status = 'Record Verification Required';
    } else if (existing?.status === 'Deferred') {
      status = 'Deferred';
    } else if (existing?.status === 'Missed') {
      status = 'Missed';
      if (windowEnd) daysOverdue = Math.max(1, diffDays(todayMidnight, windowEnd));
    } else if (outsideAdolescentCohort) {
      // Historical infant/early-childhood doses without prior record are not treated as current overdue items for 8–18y adolescents
      status = 'Not Yet Due';
    } else if (dueDate && windowEnd) {
      const daysSinceDue = diffDays(todayMidnight, dueDate);
      const daysPastWindow = diffDays(todayMidnight, windowEnd);
      if (daysPastWindow > 0) {
        // Never mark Administered automatically when past due.
        status = awaitingLocalApproval ? 'Not Yet Due' : 'Overdue';
        daysOverdue = awaitingLocalApproval ? 0 : daysPastWindow;
      } else if (daysSinceDue >= -7) {
        status = awaitingLocalApproval ? 'Not Yet Due' : 'Due';
      } else {
        status = 'Not Yet Due';
      }
    } else {
      status = 'Record Verification Required';
    }

    const nextEntry = OFFICIAL_UIP_SCHEDULE[idx + 1];
    const nextDueIso =
      nextEntry && dobReliable && dobDate ? formatClinicalDate(computeEntryDueDate(dobDate, nextEntry)) : null;

    return {
      key: entry.key,
      vaccineNameEn: entry.vaccineNameEn,
      vaccineNameMr: entry.vaccineNameMr,
      doseNumber: entry.doseNumber,
      scheduledAgeEn: entry.scheduledAgeEn,
      scheduledAgeMr: entry.scheduledAgeMr,
      dueDateIso,
      windowEndDateIso,
      actualDateIso: existing?.administeredDate || null,
      status,
      facilityOrProvider: existing?.facilityOrProvider || existing?.facility || existing?.provider,
      notes:
        existing?.notes ||
        (awaitingLocalApproval
          ? entry.localProgramNoteEn
          : outsideAdolescentCohort
          ? 'Early-childhood dose outside adolescent schedule window'
          : undefined),
      deferralReason: existing?.deferralReason,
      authorisedRecord: Boolean(existing?.authorisedRecord && status === 'Administered'),
      awaitingLocalApproval,
      daysOverdue,
      nextDoseKey: nextEntry?.key,
      nextDoseNameEn: nextEntry?.vaccineNameEn,
      nextDoseDueDateIso: nextDueIso,
    };
  });

  const counts = {
    administered: doses.filter((d) => d.status === 'Administered').length,
    overdue: doses.filter((d) => d.status === 'Overdue').length,
    due: doses.filter((d) => d.status === 'Due').length,
    missed: doses.filter((d) => d.status === 'Missed').length,
    deferred: doses.filter((d) => d.status === 'Deferred').length,
    notYetDue: doses.filter((d) => d.status === 'Not Yet Due').length,
    verificationRequired: doses.filter((d) => d.status === 'Record Verification Required').length,
    total: doses.length,
  };

  const cohortDoses = isAdolescentCohort
    ? doses.filter((_, i) => OFFICIAL_UIP_SCHEDULE[i].dueAgeDays >= 2500 || doses[i].status !== 'Not Yet Due')
    : doses;

  const nextScheduledDose =
    cohortDoses.find((d) => d.status === 'Overdue' || d.status === 'Missed') ||
    cohortDoses.find((d) => d.status === 'Due' || d.status === 'Record Verification Required') ||
    cohortDoses.find((d) => !d.awaitingLocalApproval && (d.status === 'Not Yet Due' || d.status === 'Deferred')) ||
    null;

  const nextDueObj = nextScheduledDose?.dueDateIso ? parseClinicalDate(nextScheduledDose.dueDateIso) : null;
  const daysUntilNext = nextDueObj ? diffDays(nextDueObj, todayMidnight) : null;

  const priorityLevel: HealthcarePriorityLevel =
    counts.overdue > 0 || counts.missed > 0 || counts.verificationRequired > 0
      ? 'Urgent'
      : counts.due > 0 || counts.deferred > 0
      ? 'Due'
      : nextScheduledDose && daysUntilNext != null && daysUntilNext >= 0 && daysUntilNext <= 30
      ? 'Upcoming'
      : 'Routine';

  return {
    scheduleVersion: UIP_SCHEDULE_METADATA.scheduleVersion,
    childMemberId: child.id,
    childName: child.name,
    dobIso: dobDate ? formatClinicalDate(dobDate) : null,
    dobReliable,
    verificationIssueEn,
    verificationIssueMr,
    doses,
    counts,
    nextScheduledDose,
    priorityLevel,
  };
}

export function generatePregnancyTimeline(
  member: Pick<
    FamilyMember,
    | 'id'
    | 'name'
    | 'isPregnant'
    | 'pregnancyRegistrationDate'
    | 'lmpDate'
    | 'expectedDeliveryDate'
    | 'isHrp'
    | 'hrpRecordedBy'
    | 'deliveryDate'
    | 'deliveryOutcome'
    | 'pregnancyCare'
  >,
  today: Date = new Date()
): PregnancyTimelineSummary {
  const todayMidnight = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const care: PregnancyCareRecord | undefined = member.pregnancyCare;
  const regDate = parseClinicalDate(member.pregnancyRegistrationDate);
  const lmpDate = parseClinicalDate(member.lmpDate);
  const computedEdd = lmpDate ? calculateEdd(lmpDate) : null;
  const explicitEdd = parseClinicalDate(member.expectedDeliveryDate);
  const eddDate = explicitEdd || computedEdd;
  const deliveryDate = parseClinicalDate(member.deliveryDate || care?.outcomeDate);
  const deliveryOutcome =
    member.deliveryOutcome ||
    (care?.outcome === 'Delivered' ? 'live_birth' : care?.outcome === 'Abortion' ? 'miscarriage' : undefined);

  const isPostnatal = Boolean(deliveryDate || deliveryOutcome);
  const gestationalWeeks =
    !isPostnatal && lmpDate ? Math.max(0, Math.min(44, Math.floor(diffDays(todayMidnight, lmpDate) / 7))) : null;
  const datesReliable = isPostnatal ? Boolean(deliveryDate) : Boolean(lmpDate || eddDate);
  let verificationIssueEn: string | undefined;
  let verificationIssueMr: string | undefined;
  if (isPostnatal && !deliveryDate) {
    verificationIssueEn = 'Record Verification Required: Enter actual delivery date before scheduling HBNC visits';
    verificationIssueMr = 'नोंद पडताळणी आवश्यक: HBNC गृहभेटींचे वेळापत्रक ठरवण्यापूर्वी प्रसूतीची खरी तारीख नोंदवा';
  }

  // Formal clinician-recorded HRP status only (never auto-diagnosed).
  const formallyHighRisk = Boolean(member.isHrp);

  // Separate screening alerts for ASHA/ANM referral without mutating formal HRP status.
  const screeningAlerts: { en: string; mr: string }[] = [];
  const hasSuspectedScreeningAlert = Boolean(
    (care as any)?.screeningAlert ||
      care?.careTags?.screeningAlert === 'Given' ||
      care?.tags?.screeningAlert === 'Given' ||
      (care?.highRiskFactors && care.highRiskFactors.length > 0)
  );
  if (hasSuspectedScreeningAlert) {
    screeningAlerts.push({
      en: 'Suspected High-Risk Screening Alert — ANM/CHO review required',
      mr: 'उच्च-जोखीम संशय तपासणी इशारा — ANM/CHO तपासणी आवश्यक',
    });
  }
  for (const v of care?.ancVisits || []) {
    if (v.hb != null && Number(v.hb) > 0 && Number(v.hb) < 11) {
      screeningAlerts.push({
        en: `Hb ${v.hb} g/dL recorded in ANC-${v.visitNumber} — refer to ANM/MO for anaemia review`,
        mr: `ANC-${v.visitNumber} मध्ये हिमोग्लोबिन ${v.hb} g/dL नोंदवले आहे — तपासणीसाठी ANM/डॉक्टरांकडे पाठवा`,
      });
    }
    if ((v.bpSys != null && Number(v.bpSys) >= 140) || (v.bpDia != null && Number(v.bpDia) >= 90)) {
      screeningAlerts.push({
        en: `Elevated BP (${v.bpSys}/${v.bpDia}) in ANC-${v.visitNumber} — prompt ANM/MO referral advised`,
        mr: `ANC-${v.visitNumber} मध्ये रक्तदाब (${v.bpSys}/${v.bpDia}) वाढलेला आहे — तात्काळ ANM/डॉक्टरांचा सल्ला घ्या`,
      });
    }
  }

  const milestones: PregnancyMilestone[] = [];

  if (!isPostnatal) {
    const ancByNum = new Map((care?.ancVisits || []).map((v) => [v.visitNumber, v]));
    const defs: {
      num: 1 | 2 | 3 | 4;
      titleEn: string;
      titleMr: string;
      winEn: string;
      winMr: string;
      targetWeek: number;
      windowEndWeek: number;
    }[] = [
      {
        num: 1,
        titleEn: 'ANC Visit 1 & Registration (1st Trimester)',
        titleMr: 'पहिली प्रसूतीपूर्व तपासणी व नोंदणी (१२ आठवड्यांपर्यंत)',
        winEn: 'Up to 12 weeks',
        winMr: '१२ आठवड्यांपर्यंत',
        targetWeek: 10,
        windowEndWeek: 13,
      },
      {
        num: 2,
        titleEn: 'ANC Visit 2 (Mid-Pregnancy Check)',
        titleMr: 'दुसरी प्रसूतीपूर्व तपासणी (१४–२६ आठवडे)',
        winEn: '14–26 weeks',
        winMr: '१४–२६ आठवडे',
        targetWeek: 20,
        windowEndWeek: 26,
      },
      {
        num: 3,
        titleEn: 'ANC Visit 3 (3rd Trimester Screen)',
        titleMr: 'तिसरी प्रसूतीपूर्व तपासणी (२८–३४ आठवडे)',
        winEn: '28–34 weeks',
        winMr: '२८–३४ आठवडे',
        targetWeek: 30,
        windowEndWeek: 34,
      },
      {
        num: 4,
        titleEn: 'ANC Visit 4 & Birth Preparedness',
        titleMr: 'चौथी प्रसूतीपूर्व तपासणी व प्रसूती पूर्वतयारी',
        winEn: '36+ weeks',
        winMr: '३६ आठवड्यांनंतर',
        targetWeek: 36,
        windowEndWeek: 39,
      },
    ];

    for (const def of defs) {
      const done = ancByNum.get(def.num);
      const dueDate = lmpDate
        ? addDays(lmpDate, def.targetWeek * 7)
        : eddDate
        ? addDays(eddDate, -(40 - def.targetWeek) * 7)
        : null;
      const winEnd = lmpDate
        ? addDays(lmpDate, def.windowEndWeek * 7)
        : eddDate
        ? addDays(eddDate, -(40 - def.windowEndWeek) * 7)
        : null;

      let status: MilestoneStatus = 'Upcoming';
      let daysOverdue = 0;
      if (done?.date) {
        status = 'Completed';
      } else if (winEnd && diffDays(todayMidnight, winEnd) > 0) {
        status = 'Overdue';
        daysOverdue = diffDays(todayMidnight, winEnd);
      } else if (dueDate && diffDays(todayMidnight, dueDate) >= -14) {
        status = 'Due';
      }

      milestones.push({
        id: `ANC-${def.num}`,
        phase: 'ANC',
        titleEn: def.titleEn,
        titleMr: def.titleMr,
        windowLabelEn: def.winEn,
        windowLabelMr: def.winMr,
        dueDateIso: dueDate ? formatClinicalDate(dueDate) : null,
        completedDateIso: done?.date ? toIsoDate(done.date) || done.date : null,
        status,
        daysOverdue,
      });
    }

    // Maternal Td-1, Td-2, and Td-Booster milestones
    const tdVisits = ((care as any)?.tdVisits || {}) as Record<string, { status?: string; date?: string }>;
    const td1Record = tdVisits['Td-1'];
    const td1DoneDate = td1Record?.date ? parseClinicalDate(td1Record.date) : null;
    const tdDefs: {
      id: 'Td-1' | 'Td-2' | 'Td-Booster';
      titleEn: string;
      titleMr: string;
      winEn: string;
      winMr: string;
      dueDate: Date | null;
      winEnd: Date | null;
    }[] = [
      {
        id: 'Td-1',
        titleEn: 'Maternal Td-1 Vaccination',
        titleMr: 'माता टीडी-१ लसीकरण',
        winEn: 'Early pregnancy / at registration',
        winMr: 'गर्भधारणेच्या सुरुवातीस / नोंदणीवेळी',
        dueDate:
          regDate ||
          (lmpDate ? addDays(lmpDate, 10 * 7) : eddDate ? addDays(eddDate, -30 * 7) : null),
        winEnd: lmpDate ? addDays(lmpDate, 16 * 7) : eddDate ? addDays(eddDate, -24 * 7) : null,
      },
      {
        id: 'Td-2',
        titleEn: 'Maternal Td-2 Vaccination (4 weeks after Td-1)',
        titleMr: 'माता टीडी-२ लसीकरण (टीडी-१ नंतर ४ आठवड्यांनी)',
        winEn: '4 weeks after Td-1',
        winMr: 'टीडी-१ नंतर ४ आठवड्यांनी',
        dueDate: td1DoneDate
          ? addDays(td1DoneDate, 28)
          : lmpDate
          ? addDays(lmpDate, 14 * 7)
          : eddDate
          ? addDays(eddDate, -26 * 7)
          : null,
        winEnd: td1DoneDate
          ? addDays(td1DoneDate, 42)
          : lmpDate
          ? addDays(lmpDate, 24 * 7)
          : eddDate
          ? addDays(eddDate, -16 * 7)
          : null,
      },
      {
        id: 'Td-Booster',
        titleEn: 'Maternal Td-Booster (if 2 doses received within 3 yrs)',
        titleMr: 'माता टीडी-बुस्टर (मागील ३ वर्षांत २ डोस घेतले असल्यास)',
        winEn: 'Single dose in early pregnancy',
        winMr: 'सुरुवातीच्या गर्भधारणेतील एक बुस्टर डोस',
        dueDate:
          regDate ||
          (lmpDate ? addDays(lmpDate, 12 * 7) : eddDate ? addDays(eddDate, -28 * 7) : null),
        winEnd: lmpDate ? addDays(lmpDate, 20 * 7) : eddDate ? addDays(eddDate, -20 * 7) : null,
      },
    ];

    for (const td of tdDefs) {
      const tdRec = tdVisits[td.id];
      const tagStatus = care?.careTags?.[td.id] || care?.tags?.[td.id];
      const isDone = tdRec?.status === 'Given' || tagStatus === 'Given';
      let status: MilestoneStatus = 'Upcoming';
      let daysOverdue = 0;
      if (isDone) {
        status = 'Completed';
      } else if (td.winEnd && diffDays(todayMidnight, td.winEnd) > 0) {
        status = 'Overdue';
        daysOverdue = diffDays(todayMidnight, td.winEnd);
      } else if (td.dueDate && diffDays(todayMidnight, td.dueDate) >= -14) {
        status = 'Due';
      }

      milestones.push({
        id: td.id,
        phase: 'ANC',
        titleEn: td.titleEn,
        titleMr: td.titleMr,
        windowLabelEn: td.winEn,
        windowLabelMr: td.winMr,
        dueDateIso: td.dueDate ? formatClinicalDate(td.dueDate) : null,
        completedDateIso: isDone && tdRec?.date ? toIsoDate(tdRec.date) || tdRec.date : null,
        status,
        daysOverdue,
      });
    }
  } else {
    const pncDone = new Set((care?.pncDays || []).map((d) => Number(d)));
    const pncVisitsMap = care?.pncVisits || {};
    const pncDays = [3, 7, 14, 21, 28, 42] as const;
    for (const dayNum of pncDays) {
      const pncEntry =
        pncVisitsMap[String(dayNum)] || pncVisitsMap[`D${dayNum}`] || pncVisitsMap[`PNC-D${dayNum}`];
      const completed = pncEntry?.status === 'Given' || pncDone.has(dayNum);
      const completedDateIso =
        completed && pncEntry?.date ? toIsoDate(pncEntry.date) || pncEntry.date : null;
      const due = deliveryDate ? addDays(deliveryDate, dayNum) : null;
      let status: MilestoneStatus = 'Upcoming';
      let daysOverdue = 0;
      if (completed) {
        status = 'Completed';
      } else if (!due) {
        status = 'Record Verification Required';
      } else if (diffDays(todayMidnight, due) > 2) {
        status = 'Overdue';
        daysOverdue = diffDays(todayMidnight, due);
      } else if (diffDays(todayMidnight, due) >= -1) {
        status = 'Due';
      }
      milestones.push({
        id: `PNC-D${dayNum}`,
        phase: 'PNC',
        titleEn: `HBNC Postnatal Visit — Day ${dayNum}`,
        titleMr: `प्रसूतीपश्चात गृहभेट — दिवस ${dayNum}`,
        windowLabelEn: `Day ${dayNum} after delivery`,
        windowLabelMr: `प्रसूतीनंतर दिवस ${dayNum}`,
        dueDateIso: due ? formatClinicalDate(due) : null,
        completedDateIso,
        status,
        daysOverdue,
      });
    }
  }

  const completedCount = milestones.filter((m) => m.status === 'Completed').length;
  const requiredCount = milestones.length;
  const pendingCount = Math.max(0, requiredCount - completedCount);
  const overdueCount = milestones.filter((m) => m.status === 'Overdue').length;
  const dueCount = milestones.filter((m) => m.status === 'Due').length;
  const verificationCount = milestones.filter((m) => m.status === 'Record Verification Required').length;

  const nextActionMilestone =
    milestones.find((m) => m.status === 'Record Verification Required') ||
    milestones.find((m) => m.status === 'Overdue') ||
    milestones.find((m) => m.status === 'Due') ||
    milestones.find((m) => m.status === 'Upcoming') ||
    null;

  const nextMsDue = nextActionMilestone?.dueDateIso ? parseClinicalDate(nextActionMilestone.dueDateIso) : null;
  const daysToNextMs = nextMsDue ? diffDays(nextMsDue, todayMidnight) : null;

  const priorityLevel: HealthcarePriorityLevel =
    formallyHighRisk || overdueCount > 0 || screeningAlerts.length > 0 || verificationCount > 0 || (isPostnatal && !datesReliable)
      ? 'Urgent'
      : dueCount > 0
      ? 'Due'
      : nextActionMilestone?.status === 'Upcoming' && daysToNextMs != null && daysToNextMs >= 0 && daysToNextMs <= 30
      ? 'Upcoming'
      : 'Routine';

  return {
    memberId: member.id,
    name: member.name,
    phase: isPostnatal ? 'POSTNATAL' : 'ACTIVE_PREGNANCY',
    registrationDateIso: regDate ? formatClinicalDate(regDate) : null,
    lmpIso: lmpDate ? formatClinicalDate(lmpDate) : null,
    eddIso: eddDate ? formatClinicalDate(eddDate) : null,
    deliveryDateIso: deliveryDate ? formatClinicalDate(deliveryDate) : null,
    deliveryOutcome,
    gestationalWeeks,
    datesReliable,
    verificationIssueEn,
    verificationIssueMr,
    formallyHighRisk,
    hrpRecordedBy: member.hrpRecordedBy,
    screeningAlerts,
    requiredMilestonesCount: requiredCount,
    completedMilestonesCount: completedCount,
    pendingMilestonesCount: pendingCount,
    milestones,
    nextActionMilestone,
    priorityLevel,
  };
}

function bandForPriority(level: HealthcarePriorityLevel): number {
  switch (level) {
    case 'Urgent':
      return 0;
    case 'Due':
      return 1000;
    case 'Upcoming':
      return 2000;
    case 'Routine':
    default:
      return 3000;
  }
}

export function computeMyPriorities(input: {
  families: FamilyUnit[];
  members: FamilyMember[];
  followUps: FollowUpTask[];
  childVaccinations: ChildVaccinationRecord[];
  visitLogs?: VisitLog[];
  today?: Date;
}): PriorityWorkItem[] {
  const today = input.today || new Date();
  const todayMidnight = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const famById = new Map(input.families.map((f) => [f.id, f]));
  const vaxByChildId = new Map(input.childVaccinations.map((v) => [v.childMemberId, v]));
  const items: PriorityWorkItem[] = [];
  const coveredMemberIds = new Set<string>();

  const areaOf = (f?: FamilyUnit) => f?.areaName || f?.villageName || '—';
  const bldgOf = (f?: FamilyUnit) => (f ? formatBuildingLabel(f) : '—');

  // 1. Unresolved hospital / CHO referrals & explicit follow-ups & MHO-assigned tasks
  for (const task of input.followUps) {
    if (task.isCompleted) continue;
    const fam = famById.get(task.familyUnitId);
    const isHospitalMissed = task.taskType.includes('Hospital Referral Missed');
    const isChoPending = task.referredToCho && task.choStatus !== 'APPROVED_CHO';
    const isSupervisor = Boolean(
      task.isSupervisorTask ||
        String(task.offlineId || task.id).startsWith('mbmc-assign-') ||
        (task.title && /^\[MBMC-/i.test(task.title))
    );
    const cleanTitle = (task.title || task.referralReason || task.taskType || '')
      .replace(/^\[[^\]]*\]\s*/, '')
      .trim();
    const dueObj = parseClinicalDate(task.dueDate);
    const delta = dueObj ? diffDays(todayMidnight, dueObj) : 0;
    const isOverdue = isHospitalMissed || delta > 0 || task.dueDate.toLowerCase().includes('overdue');
    const level: HealthcarePriorityLevel =
      isOverdue || isChoPending
        ? 'Urgent'
        : isSupervisor || (dueObj && delta >= -7)
        ? 'Due'
        : dueObj && delta >= -30
        ? 'Upcoming'
        : 'Routine';

    items.push({
      id: `flw:${task.id}`,
      priorityLevel: level,
      assignmentStatus:
        task.choStatus === 'APPROVED_CHO'
          ? 'Approved by CHO'
          : task.referredToCho
          ? 'Referral Open'
          : 'Pending',
      programme: 'Referral Follow-up',
      familyUnitId: task.familyUnitId,
      memberId: task.familyMemberId || undefined,
      followUpId: task.id,
      beneficiaryName: task.name,
      familyHeadName: fam?.headName || task.name,
      houseNumber: String(fam?.houseNumber || task.houseNumber || '—'),
      buildingLabel: bldgOf(fam),
      areaLabel: areaOf(fam),
      reasonEn: isHospitalMissed
        ? `Missed hospital visit (${task.referralReason || task.taskType})`
        : isChoPending
        ? `Waiting for supervisor review (${task.referralReason || task.taskType})`
        : isSupervisor
        ? `MHO Task: ${cleanTitle || task.taskType}`
        : cleanTitle || task.taskType,
      reasonMr: isHospitalMissed
        ? `चुकलेली रुग्णालय भेट (${task.referralReason || task.taskType})`
        : isChoPending
        ? `सीएचओ तपासणी बाकी (${task.referralReason || task.taskType})`
        : isSupervisor
        ? `MHO कार्य: ${cleanTitle || task.taskType}`
        : cleanTitle || task.taskType,
      requiredActionEn: isSupervisor
        ? task.description || 'Complete supervisor-assigned task'
        : isOverdue
        ? 'Call or visit family and complete follow-up'
        : 'Complete scheduled follow-up visit',
      requiredActionMr: isSupervisor
        ? task.description || 'पर्यवेक्षकाने दिलेले कार्य पूर्ण करा'
        : isOverdue
        ? 'कुटुंबाशी संपर्क साधून पाठपुरावा पूर्ण करा'
        : 'नियोजित पाठपुरावा भेट पूर्ण करा',
      dueDateIso: dueObj ? formatClinicalDate(dueObj) : null,
      daysDelta: delta,
      sortScore: bandForPriority(level) - Math.min(365, Math.max(-365, delta)),
      openTarget: 'followup',
      ...(isSupervisor ? { isSupervisorTask: true } : {}),
    });
  }

  // 2. Pregnancy & Postnatal timelines
  for (const m of input.members) {
    const hasPostnatal = Boolean(m.deliveryDate || m.deliveryOutcome);
    if (!m.isPregnant && !hasPostnatal) continue;
    const fam = famById.get(m.familyUnitId);
    const tl = generatePregnancyTimeline(m, today);
    if (tl.phase === 'POSTNATAL' && tl.pendingMilestonesCount === 0) continue;

    coveredMemberIds.add(m.id);
    const nextMs = tl.nextActionMilestone;
    const daysOverdue = nextMs?.daysOverdue || 0;
    const dueObj = nextMs?.dueDateIso ? parseClinicalDate(nextMs.dueDateIso) : null;
    const delta = dueObj ? diffDays(todayMidnight, dueObj) : daysOverdue;

    const reasonEnParts: string[] = [];
    const reasonMrParts: string[] = [];
    if (tl.formallyHighRisk) {
      reasonEnParts.push(
        tl.hrpRecordedBy
          ? `Recorded High-Risk Pregnancy (${tl.hrpRecordedBy})`
          : 'Recorded High-Risk Pregnancy'
      );
      reasonMrParts.push('नोंदवलेली उच्च-जोखीम गर्भधारणा');
    }
    if (tl.screeningAlerts.length > 0) {
      reasonEnParts.push(`Screening alert (refer for review): ${tl.screeningAlerts[0].en}`);
      reasonMrParts.push(`तपासणी इशारा (डॉक्टरांना दाखवा): ${tl.screeningAlerts[0].mr}`);
    }
    if (tl.verificationIssueEn) {
      reasonEnParts.push(tl.verificationIssueEn);
      reasonMrParts.push(tl.verificationIssueMr || tl.verificationIssueEn);
    }
    if (nextMs && nextMs.status === 'Record Verification Required') {
      reasonEnParts.push(`${nextMs.titleEn} — verification required`);
      reasonMrParts.push(`${nextMs.titleMr} — पडताळणी आवश्यक`);
    } else if (nextMs && nextMs.status === 'Overdue') {
      reasonEnParts.push(`${nextMs.titleEn} overdue by ${daysOverdue} days`);
      reasonMrParts.push(`${nextMs.titleMr} (${daysOverdue} दिवस थकीत)`);
    } else if (nextMs && nextMs.status === 'Due') {
      reasonEnParts.push(`${nextMs.titleEn} is due (${tl.completedMilestonesCount}/${tl.requiredMilestonesCount} done)`);
      reasonMrParts.push(`${nextMs.titleMr} देय आहे (${tl.completedMilestonesCount}/${tl.requiredMilestonesCount} टप्पे पूर्ण)`);
    } else if (nextMs && nextMs.status === 'Upcoming') {
      reasonEnParts.push(`Upcoming: ${nextMs.titleEn} (${tl.completedMilestonesCount}/${tl.requiredMilestonesCount} done)`);
      reasonMrParts.push(`लवकरच: ${nextMs.titleMr} (${tl.completedMilestonesCount}/${tl.requiredMilestonesCount} टप्पे पूर्ण)`);
    } else if (tl.eddIso) {
      reasonEnParts.push(`Routine pregnancy check (${tl.completedMilestonesCount}/${tl.requiredMilestonesCount} done)`);
      reasonMrParts.push(`नियमित मातृत्व काळजी (${tl.completedMilestonesCount}/${tl.requiredMilestonesCount} टप्पे पूर्ण)`);
    }

    const baseBand = bandForPriority(tl.priorityLevel);
    items.push({
      id: `preg:${m.id}`,
      priorityLevel: tl.priorityLevel,
      assignmentStatus: 'Pending',
      programme: tl.phase === 'POSTNATAL' ? 'Postnatal Care' : 'Pregnancy Care',
      familyUnitId: m.familyUnitId,
      memberId: m.id,
      beneficiaryName: m.name,
      familyHeadName: fam?.headName || m.name,
      houseNumber: String(fam?.houseNumber || '—'),
      buildingLabel: bldgOf(fam),
      areaLabel: areaOf(fam),
      reasonEn: reasonEnParts.join(' • ') || 'Maternal check-up scheduled',
      reasonMr: reasonMrParts.join(' • ') || 'मातृत्व तपासणी नियोजित',
      requiredActionEn:
        tl.verificationIssueEn
          ? 'Enter actual delivery date before scheduling HBNC visits'
          : tl.screeningAlerts.length > 0 && !tl.formallyHighRisk
          ? 'Refer to ANM/doctor and update pregnancy card'
          : nextMs
          ? `Open card: ${nextMs.titleEn}`
          : 'Open pregnancy care card',
      requiredActionMr:
        tl.verificationIssueMr
          ? 'HBNC गृहभेटींचे वेळापत्रक ठरवण्यापूर्वी प्रसूतीची खरी तारीख नोंदवा'
          : tl.screeningAlerts.length > 0 && !tl.formallyHighRisk
          ? 'ANM/डॉक्टरांकडे पाठवा आणि कार्ड अद्ययावत करा'
          : nextMs
          ? `कार्ड उघडा: ${nextMs.titleMr}`
          : 'मातृत्व तपासणी कार्ड उघडा',
      dueDateIso: nextMs?.dueDateIso || tl.eddIso,
      daysDelta: delta,
      sortScore: baseBand - (tl.formallyHighRisk ? 250 : 0) - Math.min(300, Math.max(-300, delta)),
      openTarget: 'pregnancy',
    });
  }

  // 3. Child & Adolescent Immunisation timelines
  for (const m of input.members) {
    const isUnderSeven = Boolean(m.isChild || (m.age != null && m.age <= 7));
    const hasReliableDobForAdolescent = Boolean(
      m.age != null && m.age <= 17 && parseClinicalDate(m.dob)
    );
    const vaxRec = vaxByChildId.get(m.id);
    if (!isUnderSeven && !vaxRec && !hasReliableDobForAdolescent) continue;

    const fam = famById.get(m.familyUnitId);
    const tl = generateChildImmunisationTimeline(m, vaxRec, today);
    const nextDose = tl.nextScheduledDose;
    if (!nextDose) continue;

    coveredMemberIds.add(m.id);
    const dueObj = nextDose.dueDateIso ? parseClinicalDate(nextDose.dueDateIso) : null;
    const delta = dueObj ? diffDays(todayMidnight, dueObj) : 0;

    let reasonEn: string;
    let reasonMr: string;
    if (!tl.dobReliable) {
      reasonEn = tl.verificationIssueEn || 'Birth date missing — check immunisation card';
      reasonMr = tl.verificationIssueMr || 'जन्मतारीख नोंद नाही — लसीकरण कार्ड तपासा';
    } else if (tl.counts.overdue > 0) {
      reasonEn = `${nextDose.vaccineNameEn} is overdue (${nextDose.daysOverdue} days late)`;
      reasonMr = `${nextDose.vaccineNameMr} थकीत (${nextDose.daysOverdue} दिवस उशीर)`;
    } else if (tl.counts.missed > 0) {
      reasonEn = `${nextDose.vaccineNameEn} was missed — plan catch-up`;
      reasonMr = `${nextDose.vaccineNameMr} चुकली — लस देण्याचे नियोजन करा`;
    } else if (tl.counts.due > 0) {
      reasonEn = `${nextDose.vaccineNameEn} is due (${nextDose.scheduledAgeEn})`;
      reasonMr = `${nextDose.vaccineNameMr} देय आहे (${nextDose.scheduledAgeMr})`;
    } else if (tl.priorityLevel === 'Upcoming') {
      reasonEn = `Coming up soon: ${nextDose.vaccineNameEn} (${nextDose.scheduledAgeEn})`;
      reasonMr = `लवकरच देय: ${nextDose.vaccineNameMr} (${nextDose.scheduledAgeMr})`;
    } else {
      reasonEn = `Next scheduled dose: ${nextDose.vaccineNameEn} (${nextDose.scheduledAgeEn})`;
      reasonMr = `पुढील लस: ${nextDose.vaccineNameMr} (${nextDose.scheduledAgeMr})`;
    }

    const baseBand = bandForPriority(tl.priorityLevel);
    items.push({
      id: `vax:${m.id}`,
      priorityLevel: tl.priorityLevel,
      assignmentStatus: 'Pending',
      programme: 'Child Immunisation',
      familyUnitId: m.familyUnitId,
      memberId: m.id,
      beneficiaryName: m.name,
      familyHeadName: fam?.headName || m.name,
      houseNumber: String(fam?.houseNumber || '—'),
      buildingLabel: bldgOf(fam),
      areaLabel: areaOf(fam),
      reasonEn,
      reasonMr,
      requiredActionEn:
        !tl.dobReliable
          ? 'Check birth date & vaccination card'
          : `Check or update ${nextDose.vaccineNameEn}`,
      requiredActionMr:
        !tl.dobReliable
          ? 'जन्मतारीख व लसीकरण कार्ड तपासा'
          : `${nextDose.vaccineNameMr} स्थिती तपासा किंवा नोंदवा`,
      dueDateIso: nextDose.dueDateIso,
      daysDelta: delta,
      sortScore: baseBand - Math.min(300, Math.max(-300, delta)),
      openTarget: 'childVax',
    });
  }

  // 4. Chronic / long-term condition members needing follow-up
  for (const m of input.members) {
    if (!m.hasChronicCondition && !m.isNcdPatient) continue;
    if (coveredMemberIds.has(m.id)) continue;
    const fam = famById.get(m.familyUnitId);
    const dueObj = parseClinicalDate(m.followUpDueDate);
    const delta = dueObj ? diffDays(todayMidnight, dueObj) : 0;
    const isOverdue = delta > 0;
    const level: HealthcarePriorityLevel = isOverdue
      ? 'Urgent'
      : dueObj && delta >= -7
      ? 'Due'
      : dueObj && delta >= -30
      ? 'Upcoming'
      : 'Routine';
    const cond = m.chronicConditionType || m.ncdDiagnosis || 'Long-term health condition';

    items.push({
      id: `ncd:${m.id}`,
      priorityLevel: level,
      assignmentStatus: 'Pending',
      programme: 'Chronic / NCD',
      familyUnitId: m.familyUnitId,
      memberId: m.id,
      beneficiaryName: m.name,
      familyHeadName: fam?.headName || m.name,
      houseNumber: String(fam?.houseNumber || '—'),
      buildingLabel: bldgOf(fam),
      areaLabel: areaOf(fam),
      reasonEn: isOverdue
        ? `${cond} check-up overdue (${delta} days late)`
        : level === 'Due'
        ? `${cond} check-up due soon`
        : `${cond} routine check-up`,
      reasonMr: isOverdue
        ? `${cond} तपासणी थकीत (${delta} दिवस उशीर)`
        : level === 'Due'
        ? `${cond} तपासणी लवकरच देय`
        : `${cond} नियमित तपासणी पाठपुरावा`,
      requiredActionEn: 'Check BP/sugar, medicines, and refer if unwell',
      requiredActionMr: 'रक्तदाब/साखर व औषधांची नियमितता तपासा',
      dueDateIso: dueObj ? formatClinicalDate(dueObj) : null,
      daysDelta: delta,
      sortScore: bandForPriority(level) - Math.min(300, Math.max(-300, delta)),
      openTarget: 'family',
    });
  }

  // 5. Households without clinical items — routine visit intervals (7/15/30 days) NEVER override clinical urgency
  const familiesWithItems = new Set(items.map((it) => it.familyUnitId));
  for (const fam of input.families) {
    if (familiesWithItems.has(fam.id)) continue;
    const dueObj = parseClinicalDate(fam.nextVisitDate);
    const delta = dueObj ? diffDays(todayMidnight, dueObj) : 0;
    const level: HealthcarePriorityLevel =
      delta > 0 ? 'Due' : dueObj && delta >= -14 ? 'Upcoming' : 'Routine';
    items.push({
      id: `fam:${fam.id}`,
      priorityLevel: level,
      assignmentStatus: fam.status === 'visited' ? 'Completed' : 'Pending',
      programme: 'Household Follow-up',
      familyUnitId: fam.id,
      beneficiaryName: fam.headName,
      familyHeadName: fam.headName,
      houseNumber: String(fam.houseNumber || '—'),
      buildingLabel: bldgOf(fam),
      areaLabel: areaOf(fam),
      reasonEn:
        delta > 0
          ? `Routine household visit due (${delta} days past date)`
          : level === 'Upcoming'
          ? 'Upcoming household visit'
          : 'Routine household health visit',
      reasonMr:
        delta > 0
          ? `नियमित घरभेट देय (${delta} दिवस)`
          : level === 'Upcoming'
          ? 'लवकरच घरभेट नियोजित'
          : 'नियमित कुटुंब आरोग्य भेट',
      requiredActionEn: 'Visit household and check family health status',
      requiredActionMr: 'कुटुंबाला भेट देऊन सदस्यांची माहिती तपासा',
      dueDateIso: dueObj ? formatClinicalDate(dueObj) : null,
      daysDelta: delta,
      sortScore: bandForPriority(level) + 500 - Math.min(200, Math.max(-200, delta)),
      openTarget: 'family',
    });
  }

  items.sort((a, b) => a.sortScore - b.sortScore);
  return items;
}
