export type GridStatusType = '7days' | '15days' | '30days' | 'visited' | 'noData';

export interface FamilyUnit {
  id: string; // UUID (client-generated; sent to server as clientUuid)
  serverId?: number; // Server row id, learned from the sync v2 per-record acknowledgement
  sequentialNumber: number;
  houseNumber: number | string;
  headName: string;
  headDob?: string; // Date of birth for head of household
  primaryPhone: string; // Primary contact phone number
  villageName: string;
  visitIntervalDays: 7 | 15 | 30 | null;
  nextVisitDate: string;
  lastVisitedAt: string | null;
  ashaWorkerPhone: string;
  status: GridStatusType;
  totalMembers: number;
  hasPregnancy: boolean;
  hasDisease: boolean;
  hasChild: boolean;
  // Official Gram Survey Registry Fields (ग्राम सर्वे तालिका)
  toiletType?: 'Septic Tank' | 'Soak Pit' | 'Open Defecation' | 'Other';
  waterSource?: 'Handpump' | 'India Mark-II' | 'Well' | 'Tap Water' | 'Other';
  bplCard?: boolean;
  religion?: 'Hindu' | 'Muslim' | 'Sikh' | 'Christian' | 'Other';
  casteCategory?: 'SC' | 'ST' | 'OBC' | 'General' | 'Other';
  markedForHomeVisit?: boolean;
  updatedAt: string;
}

export interface FamilyMember {
  id: string; // UUID (client-generated; sent to server as clientUuid)
  serverId?: number; // Server row id, learned from the sync v2 per-record acknowledgement
  familyUnitId: string;
  name: string;
  initials: string;
  dob?: string; // Date of birth (DD/MM/YYYY)
  age?: number; // Optional: unknown for some downloaded records (never invented)
  gender?: 'Male' | 'Female' | 'Other'; // Optional: unknown for some downloaded records
  relationship: string;
  phone?: string; // Member personal phone number (Optional 10-digit mobile)
  fatherOrHusbandName?: string;
  maritalStatus?: 'Unmarried' | 'Married' | 'Widow' | 'Widower';
  education?: 'Illiterate' | 'Primary' | 'Middle' | 'High School' | 'Graduate' | 'Other';
  abhaNumber?: string;
  isAbhaLinked: boolean;
  isPregnant: boolean;
  expectedDeliveryDate?: string;
  isHrp?: boolean; // High Risk Pregnancy (HRP)
  hasChronicCondition: boolean;
  chronicConditionType?: string;
  isNcdPatient?: boolean;
  ncdDiagnosis?: 'Diabetes' | 'Hypertension' | 'Oral Cancer' | 'Breast Cancer' | 'Cervical Cancer' | 'Other Cancer' | 'Other NCD';
  isChild?: boolean;
  lastSurveyDate?: string;
  followUpDueDate?: string;
  followUpReason?: string;
  updatedAt: string;
}

export interface ChildVaccinationRecord {
  id: string;
  familyUnitId: string;
  childMemberId: string;
  childName: string;
  fatherName: string;
  gender: 'Male' | 'Female' | 'Other';
  dob: string;
  ageMonths: number;
  phone?: string;
  mctsCode?: string;
  vaccines: Record<string, 'Given' | 'Due' | 'Not Given'>;
  updatedAt: string;
}

export interface AnmSessionFolder {
  id: string;
  title: string;
  category: 'CHILD_VAX' | 'ANC' | 'NCD';
  date: string;
  qrCodeValue: string;
  recordsCount: number;
  studyType?: string;
  notes?: string;
  location?: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface AshaMeetingRecord {
  id: string;
  meetingDate: string;
  venue: string; // Destination / Location
  meetingType: 'VHSNC' | 'ASHA Cluster' | 'Sector Monthly' | 'VHND Planning' | 'Other';
  attendeesCount: number;
  materialsAvailable: string; // Items available during meeting
  discussionPoints: string;
  decisionsTaken: string;
  ashaWorkerPhone: string;
  createdAt: string;
}

export interface DailyWorkLog {
  id: string; // UUID (offlineId)
  serverId?: number;
  ashaWorkerPhone: string;
  ashaWorkerName?: string;
  villageOrWard: string; // Supports village or MBMC urban ward/zone
  logDate: string; // YYYY-MM-DD
  visitsConducted: number;
  surveysCompleted: number;
  followUpsResolved: number;
  referralsIssued: number;
  workSummary: string;
  challengesFaced?: string;
  voiceNoteTranscript?: string;
  syncedToCho: boolean;
  createdAt: string;
  updatedAt: string;
}

export type BroadcastPriority = 'NORMAL' | 'URGENT' | 'CAMPAIGN';

export interface ChoBroadcast {
  id: string; // UUID or server id string
  serverId?: number;
  choPhone: string;
  choName: string;
  title: string;
  message: string;
  priority: BroadcastPriority;
  targetArea: string; // e.g., MBMC Ward / Urban Zone / All
  dueDate?: string;
  acknowledgedByMe: boolean;
  acknowledgedAt?: string;
  acknowledgedCount?: number;
  createdAt: string;
}

export interface SurveyResponse {
  id: string; // UUID (offlineId)
  familyUnitId: string;
  familyMemberId: string;
  categoryCode: 'PREGNANCY' | 'DISEASE' | 'CHILD' | 'GENERAL';
  ashaWorkerPhone: string;
  answers: Record<string, any>;
  voiceNotes?: string;
  syncedToAnm: boolean;
  targetAnmPhone?: string;
  syncedAt?: string;
  createdAt: string;
}

export interface FollowUpTask {
  id: string; // UUID
  familyUnitId: string;
  familyMemberId: string;
  initials: string;
  name: string;
  taskType: string;
  dueDate: string;
  urgencyDays: string;
  isCompleted: boolean;
  completedAt?: string;
  ashaWorkerPhone: string;
  // Patient Identity & Real Data
  phone?: string;
  abhaNumber?: string;
  houseNumber?: number | string;
  villageName?: string;
  age?: number;
  gender?: 'Male' | 'Female' | 'Other';
  condition?: string;
  vitals?: string;
  doctorName?: string;
  hospitalName?: string;
  prescriptionDetails?: string;
  prescriptionDeadline?: string;
  referralReason?: string;
  sourceReferralId?: number | string;
  referredToCho?: boolean;
  choStatus?: 'PENDING_CHO' | 'APPROVED_CHO' | 'TELECONSULT_COMPLETED' | 'REFERRED_APEX';
  choAdvice?: string;
}

export type OutboxAction =
  | 'CREATE_FAMILY'
  | 'UPDATE_FAMILY'
  | 'DELETE_FAMILY'
  | 'ADD_MEMBER'
  | 'DELETE_MEMBER'
  | 'SUBMIT_SURVEY'
  | 'COMPLETE_FOLLOWUP'
  | 'SAVE_MEETING'
  | 'UPDATE_CHILD_VACCINE'
  | 'SEND_TO_ANM'
  | 'CREATE_REFERRAL'
  | 'APPROVE_REFERRAL'
  | 'CHO_APPROVE_REFERRAL' // CHO sector validation of a server referral (physical triage / transport)
  | 'LOG_DAILY_WORK'
  | 'PUBLISH_CHO_BROADCAST'
  | 'ACK_CHO_BROADCAST'
  | 'SUBMIT_DAILY_WORK_LOG';

export interface OutboxItem {
  id: string;
  action: OutboxAction;
  payload: any;
  status: 'PENDING' | 'SYNCED' | 'FAILED';
  createdAt: string;
  syncedAt?: string;
  retryCount: number;
  /** Server rejection reason code (sync v2), e.g. FAMILY_NOT_FOUND, PHONE_IN_USE */
  lastError?: string;
}