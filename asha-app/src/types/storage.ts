export type GridStatusType = '7days' | '15days' | '30days' | 'visited' | 'noData';

export type ClusterType = 'BUILDING' | 'STREET' | 'SLUM_CLUSTER' | 'OPEN_AREA';

export interface GeoPointRecord {
  latitude: number;
  longitude: number;
  accuracy?: number;
  capturedAt: string;
  provider?: string;
  mocked?: boolean;
}

export interface LocationEvidence extends GeoPointRecord {
  distanceMeters?: number;
  withinRadius?: boolean;
  evidenceNonce?: string;
  operationTimestamp?: string;
  captureType?: 'PROXIMITY_VERIFIED' | 'BASELINE_CAPTURE';
}

export interface BuildingRecord {
  id: string; // UUID (clientUuid)
  serverId?: number;
  areaName: string;
  clusterType: ClusterType;
  clusterName: string;
  buildingName: string;
  wing?: string;
  location: GeoPointRecord;
  ashaWorkerPhone: string;
  createdAt?: string;
  updatedAt: string;
}

export interface FamilyUnit {
  id: string; // UUID (client-generated; sent to server as clientUuid)
  serverId?: number; // Server row id, learned from the sync v2 per-record acknowledgement
  sequentialNumber: number;
  houseNumber: number | string;
  headName: string;
  headDob?: string; // Date of birth for head of household
  primaryPhone: string; // Primary contact phone number
  villageName: string;
  areaName?: string;
  clusterType?: ClusterType;
  clusterName?: string;
  buildingId?: string;
  buildingName?: string;
  wing?: string;
  floor?: string;
  flatUnitNumber?: string;
  location?: GeoPointRecord;
  buildingLocation?: GeoPointRecord;
  visitIntervalDays: 7 | 15 | 30 | null;
  nextVisitDate: string;
  lastVisitedAt: string | null;
  ashaWorkerPhone: string;
  status: GridStatusType;
  totalMembers: number;
  hasPregnancy: boolean;
  hasDisease: boolean;
  hasChild: boolean;
  // Official Gram Survey Registry Fields
  toiletType?: 'Septic Tank' | 'Soak Pit' | 'Open Defecation' | 'Other';
  waterSource?: 'Handpump' | 'India Mark-II' | 'Well' | 'Tap Water' | 'Other';
  bplCard?: boolean;
  rationCardType?: 'BPL' | 'AAY' | 'APL' | 'None';
  rationCardNumber?: string;
  religion?: 'Hindu' | 'Muslim' | 'Sikh' | 'Christian' | 'Other';
  casteCategory?: 'SC' | 'ST' | 'OBC' | 'General' | 'Other';
  markedForHomeVisit?: boolean;
  updatedAt: string;
}

export type CareTagStatus = 'Given' | 'Due' | 'Not Given';

export type DeliveryOutcome = 'live_birth' | 'stillbirth' | 'abortion' | 'miscarriage';

export interface PregnancyCareRecord {
  tags?: Record<string, CareTagStatus>;
  careTags?: Record<string, CareTagStatus>;
  hb?: number;
  bp?: string;
  weight?: number;
  highRiskFactors?: string[];
  referralHistory?: { date: string; reason: string; facility?: string; status?: string }[];
  ancVisits?: { visitNumber: 1 | 2 | 3 | 4; date: string; hb?: number; bpSys?: number; bpDia?: number; notes?: string }[];
  pncDays?: number[];
  pncVisits?: Record<string, { status: CareTagStatus; date?: string; notes?: string }>;
  tdVisits?: Record<string, { status: CareTagStatus; date?: string; notes?: string }>;
  screeningAlert?: boolean;
  screeningAlertAt?: string;
  outcome?: 'Ongoing' | 'Delivered' | 'Abortion';
  outcomeDate?: string;
  updatedAt?: string;
}

export type ChildVaccineDoseStatus =
  | 'Not Yet Due'
  | 'Due'
  | 'Overdue'
  | 'Administered'
  | 'Deferred'
  | 'Missed'
  | 'Record Verification Required';

export interface ChildVaccineDoseRecord {
  vaccineKey?: string;
  doseNumber?: string;
  scheduledAge?: string;
  dueDate?: string;
  status: ChildVaccineDoseStatus;
  administeredDate?: string;
  facility?: string;
  provider?: string;
  facilityOrProvider?: string;
  authorisedBy?: string;
  authorisedRecord?: boolean;
  notes?: string;
  deferralReason?: string;
  recordedAt?: string;
  updatedAt?: string;
}

export interface FamilyMember {
  id: string; // UUID (client-generated; sent to server as clientUuid)
  serverId?: number; // Server row id, learned from the sync v2 per-record acknowledgement
  familyUnitId: string;
  name: string;
  initials: string;
  dob?: string; // Date of birth (DD/MM/YYYY)
  age?: number;
  gender?: 'Male' | 'Female' | 'Other';
  relationship: string;
  phone?: string;
  fatherOrHusbandName?: string;
  maritalStatus?: 'Unmarried' | 'Married' | 'Widow' | 'Widower';
  education?: 'Illiterate' | 'Primary' | 'Middle' | 'High School' | 'Graduate' | 'Other';
  abhaNumber?: string;
  isAbhaLinked: boolean;
  isPregnant: boolean;
  expectedDeliveryDate?: string;
  lmpDate?: string;
  pregnancyRegistrationDate?: string;
  deliveryDate?: string;
  deliveryOutcome?: DeliveryOutcome;
  isHrp?: boolean; // Formally recorded High Risk Pregnancy (HRP)
  hrpRecordedBy?: string;
  hrpReviewedBy?: string;
  screeningAlert?: boolean;
  screeningAlertAt?: string;
  pregnancyCare?: PregnancyCareRecord;
  childVaccinations?: Record<string, ChildVaccineDoseRecord>;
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
  doseRecords?: Record<string, ChildVaccineDoseRecord>;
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
  venue: string;
  meetingType: 'VHSNC' | 'ASHA Cluster' | 'Sector Monthly' | 'VHND Planning' | 'Other';
  attendeesCount: number;
  materialsAvailable?: string;
  discussionPoints?: string;
  decisionsTaken: string;
  attendanceConfirmed?: boolean;
  attendanceConfirmedAt?: string;
  attendanceMarked?: boolean;
  attendanceMarkedAt?: string;
  location?: GeoPointRecord;
  gpsCaptured?: GeoPointRecord;
  ashaWorkerPhone: string;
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
  id: string; // UUID or server offlineId (e.g. mbmc-assign-123)
  serverId?: number;
  offlineId?: string;
  familyUnitId: string;
  familyMemberId: string;
  initials: string;
  name: string;
  taskType: string;
  title?: string;
  description?: string;
  status?: string;
  dueDate: string;
  urgencyDays: string;
  isCompleted: boolean;
  completedAt?: string;
  isSupervisorTask?: boolean;
  ashaWorkerPhone: string;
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

export type VisitStatus = 'Completed' | 'House Locked' | 'Follow-up Needed' | 'Not Available';

export interface VisitLog {
  id: string;
  serverId?: number;
  familyUnitId?: string;
  familyMemberId?: string;
  broadcastId?: number;
  buildingName?: string;
  wing?: string;
  floor?: string;
  flatUnitNumber?: string;
  startTime: string;
  endTime: string;
  durationMins: number;
  visitStatus: VisitStatus;
  outcome?: string;
  notes?: string;
  visitDate: string;
  latitude?: number;
  longitude?: number;
  locationAccuracy?: number;
  distanceMeters?: number;
  locationMocked?: boolean;
  createdAt: string;
}

export type OutboxAction =
  | 'CREATE_BUILDING'
  | 'CREATE_FAMILY'
  | 'UPDATE_FAMILY'
  | 'DELETE_FAMILY'
  | 'ADD_MEMBER'
  | 'DELETE_MEMBER'
  | 'SUBMIT_SURVEY'
  | 'COMPLETE_FOLLOWUP'
  | 'SAVE_MEETING'
  | 'LOG_VISIT'
  | 'UPDATE_CHILD_VACCINE'
  | 'SEND_TO_ANM'
  | 'CREATE_REFERRAL'
  | 'APPROVE_REFERRAL'
  | 'CHO_APPROVE_REFERRAL';

export interface OutboxItem {
  id: string;
  action: OutboxAction;
  payload: any;
  status: 'PENDING' | 'SYNCED' | 'FAILED';
  createdAt: string;
  syncedAt?: string;
  retryCount: number;
  lastError?: string;
}
