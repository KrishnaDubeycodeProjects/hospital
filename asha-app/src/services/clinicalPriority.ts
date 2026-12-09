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
import { calculateEdd, formatClinicalDate, parseClinicalDate } from './maternalMath';

export type HealthcarePriorityLevel = 'Urgent' | 'Due' | 'Routine';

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

export type MilestoneStatus = 'Completed' | 'Due' | 'Overdue' | 'Upcoming';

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
    windowEndAgeDays: 2,
    maxAgeDays: 2,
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
    officialSchedule: true,
    configurableLocalApproval: true,
    localProgramNoteEn: 'Awaiting district/MBMC endemicity confirmation before treating as mandatory',
    localProgramNoteMr: 'स्थानिक एमबीएमसी/जिल्हा मंजुरीच्या अधीन',
  },
  {
    key: 'MR-2',
    vaccineNameEn: 'MR-2 (Measles-Rubella)',
    vaccineNameMr: 'एमआर-२ (गोवर-रुबेला)',
    doseNumber: 'Dose 2',
    scheduledAgeEn: '16–24 Months',
    scheduledAgeMr: '१६–२४ महिने',
    dueAgeDays: 480,
    windowEndAgeDays: 730,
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
    officialSchedule: true,
  },
  {
    key: 'DPT-Booster-2',
    vaccineNameEn: 'DPT Booster-2',
    vaccineNameMr: 'डीपीटी बुस्टर-२',
    doseNumber: 'Booster 2',
    scheduledAgeEn: '5 Years',
    scheduledAgeMr: '५ वर्षे',
    dueAgeDays: 1825,
    windowEndAgeDays: 2005,
    officialSchedule: true,
  },
];

const MS_PER_DAY = 86400000;

function addDays(date: Date, days: number): Date {
  return new Date(date.getTime() + days * MS_PER_DAY);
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
      return doseRecords[k];
    }
  }
  for (const k of keys) {
    const leg = legacyVaccines?.[k];
    if (leg === 'Given') {
      return {
        vaccineKey: entry.key,
        status: 'Administered',
        authorisedRecord: true,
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
  const dobInFuture = dobDate != null && diffDays(todayMidnight, dobDate) < 0;
  const dobTooOld = dobDate != null && diffDays(todayMidnight, dobDate) > 365 * 18;
  const dobReliable = Boolean(dobDate && !dobInFuture && !dobTooOld);

  const doseRecords = vaxRecord?.doseRecords || child.childVaccinations;
  const legacyVaccines = vaxRecord?.vaccines;

  let verificationIssueEn: string | undefined;
  let verificationIssueMr: string | undefined;
  if (!dobDate) {
    verificationIssueEn = 'Child date of birth is missing — verify birth record before scheduling.';
    verificationIssueMr = 'बाळाची जन्मतारीख नोंदवलेली नाही — वेळापत्रकापूर्वी जन्मतारीख तपासा.';
  } else if (dobInFuture) {
    verificationIssueEn = 'Recorded date of birth is in the future — record verification required.';
    verificationIssueMr = 'नोंदवलेली जन्मतारीख भविष्यातील आहे — नोंदीची पडताळणी आवश्यक आहे.';
  }

  const doses: ComputedChildVaccineDose[] = OFFICIAL_UIP_SCHEDULE.map((entry, idx) => {
    const existing = readExistingDose(entry, doseRecords, legacyVaccines);
    const awaitingLocalApproval = Boolean(
      entry.configurableLocalApproval && !options?.jeEndemicApproved
    );
    const dueDate = dobReliable && dobDate ? addDays(dobDate, entry.dueAgeDays) : null;
    const windowEnd = dobReliable && dobDate ? addDays(dobDate, entry.windowEndAgeDays) : null;
    const dueDateIso = dueDate ? formatClinicalDate(dueDate) : null;
    const windowEndDateIso = windowEnd ? formatClinicalDate(windowEnd) : null;
    const actualDateObj = existing?.administeredDate ? parseClinicalDate(existing.administeredDate) : null;
    const inconsistentAdminDate = Boolean(
      actualDateObj && dobDate && diffDays(actualDateObj, dobDate) < 0
    );

    let status: ChildVaccineDoseStatus;
    let daysOverdue = 0;

    if (!dobReliable || inconsistentAdminDate) {
      status =
        existing?.status === 'Administered' && !inconsistentAdminDate && existing.authorisedRecord !== false
          ? 'Administered'
          : 'Record Verification Required';
      if (inconsistentAdminDate) {
        verificationIssueEn =
          verificationIssueEn || 'Administration date is earlier than child date of birth.';
        verificationIssueMr =
          verificationIssueMr || 'लस दिल्याची तारीख जन्मतारखेपेक्षा आधीची आहे — पडताळणी करा.';
      }
    } else if (existing?.status === 'Administered' && existing.authorisedRecord !== false) {
      status = 'Administered';
    } else if (existing?.status === 'Record Verification Required') {
      status = 'Record Verification Required';
    } else if (existing?.status === 'Deferred') {
      status = 'Deferred';
    } else if (existing?.status === 'Missed') {
      status = 'Missed';
      if (windowEnd) daysOverdue = Math.max(1, diffDays(todayMidnight, windowEnd));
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
      nextEntry && dobReliable && dobDate ? formatClinicalDate(addDays(dobDate, nextEntry.dueAgeDays)) : null;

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
      notes: existing?.notes || (awaitingLocalApproval ? entry.localProgramNoteEn : undefined),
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

  const nextScheduledDose =
    doses.find((d) => d.status === 'Overdue' || d.status === 'Missed') ||
    doses.find((d) => d.status === 'Due' || d.status === 'Record Verification Required') ||
    doses.find((d) => !d.awaitingLocalApproval && (d.status === 'Not Yet Due' || d.status === 'Deferred')) ||
    null;

  const priorityLevel: HealthcarePriorityLevel =
    counts.overdue > 0 || counts.missed > 0 || counts.verificationRequired > 0
      ? 'Urgent'
      : counts.due > 0 || counts.deferred > 0
      ? 'Due'
      : 'Routine';

  return {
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
  const datesReliable = Boolean(lmpDate || eddDate || deliveryDate);

  // Formal clinician-recorded HRP status only (never auto-diagnosed).
  const formallyHighRisk = Boolean(member.isHrp);

  // Separate screening alerts for ASHA/ANM referral without mutating formal HRP status.
  const screeningAlerts: { en: string; mr: string }[] = [];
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
        completedDateIso: done?.date || null,
        status,
        daysOverdue,
      });
    }
  } else {
    const pncDone = new Set((care?.pncDays || []).map((d) => Number(d)));
    const pncAnchor = deliveryDate || todayMidnight;
    const pncDays = [3, 7, 14, 21, 28, 42] as const;
    for (const dayNum of pncDays) {
      const due = addDays(pncAnchor, dayNum);
      const completed = pncDone.has(dayNum);
      let status: MilestoneStatus = 'Upcoming';
      let daysOverdue = 0;
      if (completed) {
        status = 'Completed';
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
        dueDateIso: formatClinicalDate(due),
        completedDateIso: completed ? formatClinicalDate(due) : null,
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

  const nextActionMilestone =
    milestones.find((m) => m.status === 'Overdue') ||
    milestones.find((m) => m.status === 'Due') ||
    milestones.find((m) => m.status === 'Upcoming') ||
    null;

  const priorityLevel: HealthcarePriorityLevel =
    formallyHighRisk || overdueCount > 0 || screeningAlerts.length > 0
      ? 'Urgent'
      : dueCount > 0
      ? 'Due'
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

  // 1. Unresolved hospital / CHO referrals & explicit follow-ups
  for (const task of input.followUps) {
    if (task.isCompleted) continue;
    const fam = famById.get(task.familyUnitId);
    const isHospitalMissed = task.taskType.includes('Hospital Referral Missed');
    const isChoPending = task.referredToCho && task.choStatus !== 'APPROVED_CHO';
    const dueObj = parseClinicalDate(task.dueDate);
    const delta = dueObj ? diffDays(todayMidnight, dueObj) : 0;
    const isOverdue = isHospitalMissed || delta > 0 || task.dueDate.toLowerCase().includes('overdue');
    const level: HealthcarePriorityLevel =
      isOverdue || isChoPending ? 'Urgent' : delta >= -7 ? 'Due' : 'Routine';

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
        ? `Missed hospital referral (${task.referralReason || task.taskType})`
        : isChoPending
        ? `Pending CHO referral follow-up (${task.referralReason || task.taskType})`
        : task.taskType,
      reasonMr: isHospitalMissed
        ? `चुकलेला रुग्णालय संदर्भ (${task.referralReason || task.taskType})`
        : isChoPending
        ? `सीएचओ संदर्भ पाठपुरावा प्रलंबित (${task.referralReason || task.taskType})`
        : task.taskType,
      requiredActionEn: isOverdue
        ? 'Contact beneficiary and complete referral follow-up'
        : 'Conduct scheduled follow-up visit',
      requiredActionMr: isOverdue
        ? 'लाभार्थीशी संपर्क साधून संदर्भ पाठपुरावा पूर्ण करा'
        : 'नियोजित पाठपुरावा भेट पूर्ण करा',
      dueDateIso: dueObj ? formatClinicalDate(dueObj) : null,
      daysDelta: delta,
      sortScore: (level === 'Urgent' ? 0 : level === 'Due' ? 1000 : 2000) - Math.min(365, Math.max(-365, delta)),
      openTarget: 'followup',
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
      reasonEnParts.push('Recorded High-Risk Pregnancy (HRP)');
      reasonMrParts.push('नोंदवलेली उच्च-जोखीम गर्भधारणा (HRP)');
    }
    if (tl.screeningAlerts.length > 0) {
      reasonEnParts.push(tl.screeningAlerts[0].en);
      reasonMrParts.push(tl.screeningAlerts[0].mr);
    }
    if (nextMs && nextMs.status === 'Overdue') {
      reasonEnParts.push(`${nextMs.titleEn} overdue by ${daysOverdue}d`);
      reasonMrParts.push(`${nextMs.titleMr} (${daysOverdue} दिवस थकीत)`);
    } else if (nextMs && nextMs.status === 'Due') {
      reasonEnParts.push(`${nextMs.titleEn} is due (${tl.completedMilestonesCount}/${tl.requiredMilestonesCount} completed)`);
      reasonMrParts.push(`${nextMs.titleMr} देय आहे (${tl.completedMilestonesCount}/${tl.requiredMilestonesCount} टप्पे पूर्ण)`);
    } else if (tl.eddIso) {
      reasonEnParts.push(`Active maternal care (${tl.completedMilestonesCount}/${tl.requiredMilestonesCount} milestones)`);
      reasonMrParts.push(`मातृत्व काळजी (${tl.completedMilestonesCount}/${tl.requiredMilestonesCount} टप्पे पूर्ण)`);
    }

    const baseBand = tl.priorityLevel === 'Urgent' ? 0 : tl.priorityLevel === 'Due' ? 1000 : 2000;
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
      reasonEn: reasonEnParts.join(' • ') || 'Maternal follow-up scheduled',
      reasonMr: reasonMrParts.join(' • ') || 'मातृत्व पाठपुरावा नियोजित',
      requiredActionEn: nextMs ? nextMs.titleEn : 'Update maternal care milestones',
      requiredActionMr: nextMs ? nextMs.titleMr : 'मातृत्व तपासणी नोंद अद्ययावत करा',
      dueDateIso: nextMs?.dueDateIso || tl.eddIso,
      daysDelta: delta,
      sortScore: baseBand - (tl.formallyHighRisk ? 250 : 0) - Math.min(300, Math.max(-300, delta)),
      openTarget: 'pregnancy',
    });
  }

  // 3. Child Immunisation timelines
  for (const m of input.members) {
    const isUnderSix = Boolean(m.isChild || (m.age != null && m.age <= 6));
    const vaxRec = vaxByChildId.get(m.id);
    if (!isUnderSix && !vaxRec) continue;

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
      reasonEn = tl.verificationIssueEn || 'Child DOB verification required before scheduling UIP doses';
      reasonMr = tl.verificationIssueMr || 'लसीकरणापूर्वी बाळाची जन्मतारीख पडताळणी आवश्यक';
    } else if (tl.counts.overdue > 0) {
      reasonEn = `${nextDose.vaccineNameEn} overdue (${nextDose.daysOverdue}d past window)`;
      reasonMr = `${nextDose.vaccineNameMr} थकीत (${nextDose.daysOverdue} दिवस उशीर)`;
    } else if (tl.counts.missed > 0) {
      reasonEn = `Missed dose ${nextDose.vaccineNameEn} — catch-up follow-up required`;
      reasonMr = `चुकलेला डोस ${nextDose.vaccineNameMr} — तातडीचा पाठपुरावा आवश्यक`;
    } else if (tl.counts.due > 0) {
      reasonEn = `${nextDose.vaccineNameEn} due (${nextDose.scheduledAgeEn})`;
      reasonMr = `${nextDose.vaccineNameMr} देय आहे (${nextDose.scheduledAgeMr})`;
    } else {
      reasonEn = `Next UIP dose: ${nextDose.vaccineNameEn} (${nextDose.scheduledAgeEn})`;
      reasonMr = `पुढील लस: ${nextDose.vaccineNameMr} (${nextDose.scheduledAgeMr})`;
    }

    const baseBand = tl.priorityLevel === 'Urgent' ? 0 : tl.priorityLevel === 'Due' ? 1000 : 2000;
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
          ? 'Verify DOB & immunisation card'
          : `Check / update ${nextDose.vaccineNameEn} status`,
      requiredActionMr:
        !tl.dobReliable
          ? 'जन्मतारीख व लसीकरण कार्ड तपासा'
          : `${nextDose.vaccineNameMr} स्थिती तपासा / नोंदवा`,
      dueDateIso: nextDose.dueDateIso,
      daysDelta: delta,
      sortScore: baseBand - Math.min(300, Math.max(-300, delta)),
      openTarget: 'childVax',
    });
  }

  // 4. Chronic / NCD members needing follow-up
  for (const m of input.members) {
    if (!m.hasChronicCondition && !m.isNcdPatient) continue;
    if (coveredMemberIds.has(m.id)) continue;
    const fam = famById.get(m.familyUnitId);
    const dueObj = parseClinicalDate(m.followUpDueDate);
    const delta = dueObj ? diffDays(todayMidnight, dueObj) : 0;
    const isOverdue = delta > 0;
    const level: HealthcarePriorityLevel = isOverdue ? 'Urgent' : dueObj && delta >= -7 ? 'Due' : 'Routine';
    const cond = m.chronicConditionType || m.ncdDiagnosis || 'Chronic condition';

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
        ? `${cond} follow-up overdue (${delta}d)`
        : `${cond} routine follow-up`,
      reasonMr: isOverdue
        ? `${cond} पाठपुरावा थकीत (${delta} दिवस)`
        : `${cond} नियमित तपासणी पाठपुरावा`,
      requiredActionEn: 'Check vitals, medicine adherence & referral if uncontrolled',
      requiredActionMr: 'रक्तदाब/साखर व औषधांची नियमितता तपासा',
      dueDateIso: dueObj ? formatClinicalDate(dueObj) : null,
      daysDelta: delta,
      sortScore: (level === 'Urgent' ? 0 : level === 'Due' ? 1000 : 2000) - Math.min(300, Math.max(-300, delta)),
      openTarget: 'family',
    });
  }

  // 5. Households without recent completed clinical/follow-up entries (Routine coverage)
  const familiesWithItems = new Set(items.map((it) => it.familyUnitId));
  for (const fam of input.families) {
    if (familiesWithItems.has(fam.id)) continue;
    const dueObj = parseClinicalDate(fam.nextVisitDate);
    const delta = dueObj ? diffDays(todayMidnight, dueObj) : 0;
    const level: HealthcarePriorityLevel = delta > 0 ? 'Due' : 'Routine';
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
          ? `Scheduled household visit due (${delta}d overdue)`
          : 'Routine household health check',
      reasonMr:
        delta > 0
          ? `नियोजित घरभेट देय (${delta} दिवस)`
          : 'नियमित कुटुंब आरोग्य भेट',
      requiredActionEn: 'Visit household and verify member health records',
      requiredActionMr: 'कुटुंबाला भेट देऊन सदस्यांच्या नोंदी तपासा',
      dueDateIso: dueObj ? formatClinicalDate(dueObj) : null,
      daysDelta: delta,
      sortScore: (level === 'Due' ? 1500 : 2500) - Math.min(200, Math.max(-200, delta)),
      openTarget: 'family',
    });
  }

  items.sort((a, b) => a.sortScore - b.sortScore);
  return items;
}
