/**
 * Family folder detail — house header, record visit, revisit priority,
 * household info, member list (tap member or child/maternal care), add / delete member.
 */
import {
  LIMITS,
  ageFromDob,
  normalizePhone,
  validateAge,
  validateAgeMatchesDob,
  validateBuildingName,
  validateDob,
  validateFlatUnitNumber,
  validateFloor,
  validateName,
  validatePhone,
  validatePregnancyAge,
  validateWing,
} from '../services/formValidation';
import { validateMemberInput } from '../services/syncValidation';
import React, { useMemo, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, Pressable, Linking } from 'react-native';
import {
  Plus,
  Phone,
  UserCheck,
  TriangleAlert,
  Bath,
  Droplets,
  CreditCard,
  Users,
  Baby,
  ShieldAlert,
  HeartPulse,
  Syringe,
  Trash2,
  ChevronRight,
  UserPlus,
  CircleCheck,
  Pencil,
  Building2,
} from 'lucide-react-native';
import { StatusBadge } from '../components/StatusBadge';
import { ChildVaccinationModal } from '../components/ChildVaccinationModal';
import { PregnancyCareModal } from '../components/PregnancyCareModal';
import { VisitLogSheet, VisitLogTarget } from '../components/VisitLogSheet';
import { LocationGateBanner } from '../components/LocationGateBanner';
import { SpeakButton } from '../components/SpeakButton';
import { useAuth } from '../context/AuthContext';
import { useOfflineData } from '../context/OfflineDataContext';
import { calculatePregnancyMetrics } from '../services/maternalMath';
import { formatBuildingLabel, formatTileLabel } from '../services/locationHeatmap';
import {
  FamilyProximityResult,
  validateOrCaptureFamilyLocation,
  withFreshEvidenceNonce,
} from '../services/locationService';
import { ChildVaccinationRecord, FamilyMember, FamilyUnit, VisitStatus } from '../types/storage';
import {
  AppBar,
  Button,
  Card,
  Chips,
  Field,
  IconButton,
  SectionTitle,
  Segmented,
  Sheet,
  StatusPill,
  Tone,
  color,
  elevation,
  monoCode,
  radius,
  space,
  tabularNum,
  text,
  tonePalette,
  touch,
  useTr,
} from '../ui';

interface FamilyDetailScreenProps {
  houseNo: number;
  familyName: string;
  onBack: () => void;
  onSelectMember: (member: FamilyMember) => void;
  onAddMember?: () => void;
}

type Priority = '7days' | '15days' | '30days';
type Gender = 'Female' | 'Male' | 'Other';

const initialsOf = (n: string) =>
  n
    .trim()
    .split(/\s+/)
    .map((w) => w[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();

const toneOfStatus = (s?: string): Tone =>
  s === '7days' ? 'red' : s === '15days' ? 'amber' : s === 'visited' ? 'green' : 'neutral';

export const FamilyDetailScreen: React.FC<FamilyDetailScreenProps> = ({ houseNo, familyName, onBack, onSelectMember }) => {
  const tr = useTr();
  const { user } = useAuth();
  const canAuthoriseHrp = user?.role === 'CHO' || user?.role === 'ANM';
  const {
    families,
    members,
    childVaccinations,
    visitLogs,
    addMember,
    updateFamily,
    markFamilyVisited,
    deleteMember,
    deleteFamily,
    createReferralToCho,
  } = useOfflineData();

  const currentFamily =
    families.find((f) => String(f.houseNumber) === String(houseNo)) ||
    families.find((f) => f.headName.toLowerCase() === familyName.toLowerCase());

  const rawMembers = currentFamily ? members.filter((m) => m.familyUnitId === currentFamily.id) : [];

  // No members synced yet → show the head so the family is never empty (no invented age / gender)
  const familyMembers: FamilyMember[] =
    rawMembers.length > 0
      ? rawMembers
      : currentFamily
      ? [
          {
            id: `head-${currentFamily.id}`,
            familyUnitId: currentFamily.id,
            name: currentFamily.headName,
            initials: initialsOf(currentFamily.headName),
            relationship: tr('Head', 'कुटुंबप्रमुख'),
            phone: currentFamily.primaryPhone,
            isAbhaLinked: false,
            isPregnant: !!currentFamily.hasPregnancy,
            hasChronicCondition: !!currentFamily.hasDisease,
            isChild: !!currentFamily.hasChild,
            updatedAt: new Date().toISOString(),
          },
        ]
      : [];

  // Toast
  const [toast, setToast] = useState<string | null>(null);
  const flash = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 3000);
  };

  // Visit logging & priority sheets
  const [visitTarget, setVisitTarget] = useState<VisitLogTarget | null>(null);
  const [showPriority, setShowPriority] = useState(false);
  const [savingVisit, setSavingVisit] = useState(false);
  const [priorityError, setPriorityError] = useState<string | null>(null);
  const recordVisit = async (p: Priority) => {
    if (!currentFamily) return;
    setPriorityError(null);
    setSavingVisit(true);
    try {
      let baselineCaptured = false;
      const locCheck = await validateOrCaptureFamilyLocation(currentFamily.location, async (pt, ev) => {
        baselineCaptured = true;
        await updateFamily({ ...currentFamily, location: pt }, ev);
      });
      setProximity(locCheck);
      if (!locCheck.valid || !locCheck.evidence) {
        setPriorityError(locCheck.message || tr('Could not verify location.', 'लोकेशन पडताळता आले नाही.'));
        return;
      }
      const opEvidence = baselineCaptured
        ? withFreshEvidenceNonce(locCheck.evidence, 'PROXIMITY_VERIFIED')
        : locCheck.evidence;
      await markFamilyVisited(currentFamily.id, p, opEvidence);
      setShowPriority(false);
      flash(tr('Visit recorded', 'भेट नोंदवली'));
    } catch (e: any) {
      setPriorityError(e?.message || tr('Could not record visit.', 'भेट नोंदवता आली नाही.'));
    } finally {
      setSavingVisit(false);
    }
  };

  // Delete member (fresh per-mutation GPS validation at confirmation time)
  const [memberToDelete, setMemberToDelete] = useState<FamilyMember | null>(null);
  const [deletingMember, setDeletingMember] = useState(false);
  const [deleteMemberError, setDeleteMemberError] = useState<string | null>(null);
  const confirmDelete = async () => {
    if (!memberToDelete || !currentFamily) return;
    setDeleteMemberError(null);
    setDeletingMember(true);
    try {
      let baselineCaptured = false;
      const locCheck = await validateOrCaptureFamilyLocation(currentFamily.location, async (pt, ev) => {
        baselineCaptured = true;
        await updateFamily({ ...currentFamily, location: pt }, ev);
      });
      setProximity(locCheck);
      if (!locCheck.valid || !locCheck.evidence) {
        setDeleteMemberError(locCheck.message || tr('Could not verify location.', 'लोकेशन पडताळता आले नाही.'));
        return;
      }
      const opEvidence = baselineCaptured
        ? withFreshEvidenceNonce(locCheck.evidence, 'PROXIMITY_VERIFIED')
        : locCheck.evidence;
      const n = memberToDelete.name;
      await deleteMember(memberToDelete.id, opEvidence);
      setMemberToDelete(null);
      flash(`${n} — ${tr('Removed', 'काढले')}`);
    } catch (e: any) {
      setDeleteMemberError(e?.message || tr('Could not remove member.', 'सदस्य काढता आला नाही.'));
    } finally {
      setDeletingMember(false);
    }
  };

  // Delete family (migration / created in error). Soft-deleted on the server via the DELETE_FAMILY tombstone.
  const [confirmFamilyDelete, setConfirmFamilyDelete] = useState(false);
  const [deletingFamily, setDeletingFamily] = useState(false);
  const [deleteFamilyError, setDeleteFamilyError] = useState<string | null>(null);
  const handleDeleteFamily = async () => {
    if (!currentFamily) return;
    setDeleteFamilyError(null);
    setDeletingFamily(true);
    try {
      let baselineCaptured = false;
      const locCheck = await validateOrCaptureFamilyLocation(currentFamily.location, async (pt, ev) => {
        baselineCaptured = true;
        await updateFamily({ ...currentFamily, location: pt }, ev);
      });
      setProximity(locCheck);
      if (!locCheck.valid || !locCheck.evidence) {
        setDeleteFamilyError(locCheck.message || tr('Could not verify location.', 'लोकेशन पडताळता आले नाही.'));
        return;
      }
      const opEvidence = baselineCaptured
        ? withFreshEvidenceNonce(locCheck.evidence, 'PROXIMITY_VERIFIED')
        : locCheck.evidence;
      await deleteFamily(currentFamily.id, opEvidence);
      setConfirmFamilyDelete(false);
      onBack();
    } catch (e: any) {
      setDeleteFamilyError(e?.message || tr('Could not remove family.', 'कुटुंब काढता आले नाही.'));
    } finally {
      setDeletingFamily(false);
    }
  };

  // Immunisation & Pregnancy Care cards (live-derived from offline store so 1-tap updates immediately)
  const [vaxChildId, setVaxChildId] = useState<string | null>(null);
  const [pregCareMemberId, setPregCareMemberId] = useState<string | null>(null);
  const [proximity, setProximity] = useState<FamilyProximityResult | null>(null);

  const activeVaxRecord = useMemo<ChildVaccinationRecord | null>(() => {
    if (!vaxChildId) return null;
    const m = rawMembers.find((x) => x.id === vaxChildId);
    if (!m) return null;
    return (
      childVaccinations.find((c) => c.childMemberId === m.id) ||
      childVaccinations.find((c) => c.childName.toLowerCase() === m.name.toLowerCase()) || {
        id: `vax-${m.id}`,
        familyUnitId: currentFamily?.id || m.familyUnitId,
        childMemberId: m.id,
        childName: m.name,
        fatherName: m.fatherOrHusbandName || currentFamily?.headName || '—',
        gender: m.gender || 'Other',
        dob: m.dob || '—',
        ageMonths: m.age != null ? m.age * 12 : 0,
        phone: m.phone || currentFamily?.primaryPhone,
        vaccines: {},
        updatedAt: new Date().toISOString(),
      }
    );
  }, [vaxChildId, rawMembers, childVaccinations, currentFamily]);

  const activePregCareMember = useMemo<FamilyMember | null>(() => {
    if (!pregCareMemberId) return null;
    return rawMembers.find((x) => x.id === pregCareMemberId) || null;
  }, [pregCareMemberId, rawMembers]);

  const openPregnancyCare = (m: FamilyMember) => {
    if (m.id.startsWith('head-')) {
      handleSelectMemberSafe(m);
      return;
    }
    setPregCareMemberId(m.id);
  };

  const openVaccination = (m: FamilyMember) => {
    if (m.id.startsWith('head-')) {
      setName('');
      setRelationship('Child');
      setIsChild(true);
      setFormError(
        tr(
          'Please add this child as a family member before updating vaccines',
          'लसीकरण नोंदवण्यापूर्वी कृपया बाळाची कुटुंबात सदस्य म्हणून नोंद करा'
        )
      );
      setShowAdd(true);
      return;
    }
    setVaxChildId(m.id);
  };

  // Selecting a member: never pass a synthetic head-* id downstream; materialize a real member first.
  const handleSelectMemberSafe = async (m: FamilyMember) => {
    if (!m.id.startsWith('head-')) {
      onSelectMember(m);
      return;
    }
    if (!currentFamily) return;
    const headNameClean = (currentFamily.headName || '').trim().replace(/\s+/g, ' ');
    const validationErr = validateMemberInput(
      {
        familyUnitId: currentFamily.id,
        name: headNameClean,
        relationship: 'Head',
        phone: currentFamily.primaryPhone,
      },
      rawMembers,
      tr
    );
    if (validationErr) {
      setName(headNameClean);
      setRelationship('Head');
      setPhone(currentFamily.primaryPhone || '');
      setFormError(validationErr);
      setShowAdd(true);
      return;
    }
    try {
      let baselineCaptured = false;
      const locCheck = await validateOrCaptureFamilyLocation(currentFamily.location, async (pt, ev) => {
        baselineCaptured = true;
        await updateFamily({ ...currentFamily, location: pt }, ev);
      });
      setProximity(locCheck);
      if (!locCheck.valid || !locCheck.evidence) {
        setName(headNameClean);
        setRelationship('Head');
        setPhone(currentFamily.primaryPhone || '');
        setFormError(locCheck.message || tr('Could not verify location.', 'लोकेशन पडताळता आले नाही.'));
        setShowAdd(true);
        return;
      }
      const opEvidence = baselineCaptured
        ? withFreshEvidenceNonce(locCheck.evidence, 'PROXIMITY_VERIFIED')
        : locCheck.evidence;
      const created = await addMember(
        {
          familyUnitId: currentFamily.id,
          name: headNameClean,
          initials: initialsOf(headNameClean) || 'HD',
          phone: normalizePhone(currentFamily.primaryPhone || '') || undefined,
          relationship: 'Head',
          isAbhaLinked: false,
          isPregnant: !!currentFamily.hasPregnancy,
          hasChronicCondition: !!currentFamily.hasDisease,
          isChild: !!currentFamily.hasChild,
        },
        opEvidence
      );
      onSelectMember(created);
    } catch (e: any) {
      setName(headNameClean);
      setRelationship('Head');
      setFormError(e?.message || tr('Please add this member first', 'कृपया आधी या सदस्याची नोंद करा'));
      setShowAdd(true);
    }
  };

  // Add member form
  const [showAdd, setShowAdd] = useState(false);
  const [name, setName] = useState('');
  const [fatherOrHusband, setFatherOrHusband] = useState('');
  const [dob, setDob] = useState('');
  const [phone, setPhone] = useState('');
  const [age, setAge] = useState('');
  const [relationship, setRelationship] = useState('');
  const [gender, setGender] = useState<Gender>('Female');
  const [isPregnant, setIsPregnant] = useState(false);
  const [isHrp, setIsHrp] = useState(false);
  const [screeningAlert, setScreeningAlert] = useState(false);
  const [isChild, setIsChild] = useState(false);
  const [hasChronic, setHasChronic] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [savingMember, setSavingMember] = useState(false);

  const ageNum = Number(age);
  // RCH eligible-couple range (15–49) per GOVERNMENT_RCH_ANMOL_SPECIFICATION.md
  const canBePregnant =
    gender === 'Female' && !isChild && (!age || (ageNum >= LIMITS.pregnancyAgeMin && ageNum <= LIMITS.pregnancyAgeMax));
  const canBeChild = !age || ageNum <= 18;

  const resetForm = () => {
    setName('');
    setFatherOrHusband('');
    setDob('');
    setPhone('');
    setAge('');
    setRelationship('');
    setGender('Female');
    setIsPregnant(false);
    setIsHrp(false);
    setScreeningAlert(false);
    setIsChild(false);
    setHasChronic(false);
    setFormError(null);
  };

  const onAgeChange = (v: string) => {
    const digits = v.replace(/[^0-9]/g, '');
    setAge(digits);
    const n = Number(digits);
    if (digits && (n < LIMITS.pregnancyAgeMin || n > LIMITS.pregnancyAgeMax)) {
      setIsPregnant(false);
      setIsHrp(false);
      setScreeningAlert(false);
    }
    if (n > 0 && n <= 5) setIsChild(true);
    else if (n > 18) setIsChild(false);
  };

  const onGenderChange = (g: Gender) => {
    setGender(g);
    if (g !== 'Female') {
      setIsPregnant(false);
      setIsHrp(false);
      setScreeningAlert(false);
    }
  };

  const handleSaveMember = async () => {
    if (!currentFamily) return;
    // Age may be typed or derived from DOB; both must agree when both are given.
    const effectiveAge = age ? ageNum : dob.trim() ? ageFromDob(dob.trim()) : null;
    const cleanName = name.trim().replace(/\s+/g, ' ');
    const cleanRel = relationship.trim().replace(/\s+/g, ' ');
    const parsedAge = effectiveAge ?? undefined;
    const pregnant = canBePregnant && isPregnant;
    const error = validateMemberInput(
      {
        familyUnitId: currentFamily.id,
        name: cleanName,
        fatherOrHusbandName: fatherOrHusband.trim(),
        relationship: cleanRel,
        age: age || parsedAge,
        dob: dob.trim(),
        phone,
        gender,
        isPregnant: pregnant,
        isChild: isChild || (parsedAge != null && parsedAge <= 5),
      },
      rawMembers,
      tr
    );
    if (error) {
      setFormError(error);
      return;
    }
    setSavingMember(true);
    try {
      // Fresh per-mutation GPS validation at exact submit time (never reuse cached proximity)
      let baselineCaptured = false;
      const locCheck = await validateOrCaptureFamilyLocation(currentFamily.location, async (pt, ev) => {
        baselineCaptured = true;
        await updateFamily({ ...currentFamily, location: pt }, ev);
      });
      setProximity(locCheck);
      if (!locCheck.valid || !locCheck.evidence) {
        setFormError(locCheck.message || tr('Could not verify location.', 'लोकेशन पडताळता आले नाही.'));
        return;
      }
      const opEvidence = baselineCaptured
        ? withFreshEvidenceNonce(locCheck.evidence, 'PROXIMITY_VERIFIED')
        : locCheck.evidence;
      const nowIso = new Date().toISOString();
      const formalHrpAllowed = canAuthoriseHrp && pregnant && isHrp;
      const alertActive = pregnant && screeningAlert;
      const created = await addMember(
        {
          familyUnitId: currentFamily.id,
          name: cleanName,
          initials: initialsOf(cleanName) || 'FM',
          dob: dob.trim() || undefined,
          phone: normalizePhone(phone) || undefined,
          fatherOrHusbandName: fatherOrHusband.trim() || undefined,
          age: parsedAge,
          gender,
          relationship: cleanRel,
          isAbhaLinked: false,
          isPregnant: pregnant,
          isHrp: formalHrpAllowed ? true : false,
          hrpRecordedBy: formalHrpAllowed ? user?.name || user?.role : undefined,
          screeningAlert: alertActive || undefined,
          screeningAlertAt: alertActive ? nowIso : undefined,
          pregnancyCare: alertActive
            ? {
                screeningAlert: true,
                screeningAlertAt: nowIso,
                highRiskFactors: ['Suspected High-Risk Screening Alert'],
                updatedAt: nowIso,
              }
            : undefined,
          isChild: isChild || (parsedAge != null && parsedAge <= 5),
          hasChronicCondition: hasChronic,
          chronicConditionType: hasChronic ? 'Chronic General' : undefined,
        },
        opEvidence
      );
      if (alertActive) {
        await createReferralToCho({
          familyUnitId: currentFamily.id,
          familyMemberId: created.id,
          name: created.name,
          phone: created.phone,
          houseNumber: currentFamily.houseNumber,
          villageName: currentFamily.areaName || currentFamily.villageName,
          reason: 'Suspected High-Risk Pregnancy Screening Alert (ANM/CHO review required)',
        });
      }
      resetForm();
      setShowAdd(false);
      flash(tr('Member added', 'सदस्य जोडला'));
    } catch (e: any) {
      setFormError(e?.message || tr('Could not save member. Please check entries.', 'सदस्य जतन करता आला नाही. कृपया माहिती तपासा.'));
    } finally {
      setSavingMember(false);
    }
  };

  // Edit family form
  const [showEditFamily, setShowEditFamily] = useState(false);
  const [editHeadName, setEditHeadName] = useState('');
  const [editPhone, setEditPhone] = useState('');
  const [editBuildingName, setEditBuildingName] = useState('');
  const [editWing, setEditWing] = useState('');
  const [editFloor, setEditFloor] = useState('');
  const [editFlatUnitNumber, setEditFlatUnitNumber] = useState('');
  const [editToiletType, setEditToiletType] = useState<FamilyUnit['toiletType'] | undefined>(undefined);
  const [editWaterSource, setEditWaterSource] = useState<FamilyUnit['waterSource'] | undefined>(undefined);
  const [editRationCardType, setEditRationCardType] = useState<FamilyUnit['rationCardType'] | undefined>(undefined);
  const [editRationCardNumber, setEditRationCardNumber] = useState('');
  const [editError, setEditError] = useState<string | null>(null);
  const [savingFamily, setSavingFamily] = useState(false);

  const openEditFamily = () => {
    if (!currentFamily) return;
    setEditHeadName(currentFamily.headName || '');
    setEditPhone(currentFamily.primaryPhone || '');
    setEditBuildingName(currentFamily.buildingName || '');
    setEditWing(currentFamily.wing || '');
    setEditFloor(currentFamily.floor || '');
    setEditFlatUnitNumber(currentFamily.flatUnitNumber || '');
    setEditToiletType(currentFamily.toiletType);
    setEditWaterSource(currentFamily.waterSource);
    setEditRationCardType(
      currentFamily.rationCardType ||
        (currentFamily.bplCard === true ? 'BPL' : currentFamily.bplCard === false ? 'APL' : undefined)
    );
    setEditRationCardNumber(currentFamily.rationCardNumber || '');
    setEditError(null);
    setShowEditFamily(true);
  };

  const handleSaveFamily = async () => {
    if (!currentFamily) return;
    const head = editHeadName.trim().replace(/\s+/g, ' ');
    const phoneDigits = normalizePhone(editPhone);
    const error =
      validateName(head, tr) ||
      validatePhone(editPhone, tr) ||
      validateBuildingName(editBuildingName, tr) ||
      validateWing(editWing, tr) ||
      validateFloor(editFloor, tr) ||
      validateFlatUnitNumber(editFlatUnitNumber, tr);
    if (error) {
      setEditError(error);
      return;
    }
    setSavingFamily(true);
    try {
      // Fresh per-mutation GPS validation at exact submit time (avoid duplicate UPDATE_FAMILY when baseline just captured)
      const locCheck = await validateOrCaptureFamilyLocation(currentFamily.location);
      setProximity(locCheck);
      if (!locCheck.valid || !locCheck.evidence) {
        setEditError(locCheck.message || tr('Could not verify location.', 'लोकेशन पडताळता आले नाही.'));
        return;
      }
      await updateFamily(
        {
          ...currentFamily,
          ...(currentFamily.location ? {} : { location: locCheck.currentPoint }),
          headName: head,
          primaryPhone: phoneDigits,
          buildingName: editBuildingName.trim().replace(/\s+/g, ' ') || undefined,
          wing: editWing.trim().replace(/\s+/g, ' ') || undefined,
          floor: editFloor.trim().replace(/\s+/g, ' ') || undefined,
          flatUnitNumber: editFlatUnitNumber.trim().replace(/\s+/g, ' ') || undefined,
          toiletType: editToiletType,
          waterSource: editWaterSource,
          rationCardType: editRationCardType,
          rationCardNumber: editRationCardNumber.trim() || undefined,
          bplCard: editRationCardType
            ? editRationCardType === 'BPL' || editRationCardType === 'AAY'
            : currentFamily.bplCard,
        },
        locCheck.evidence
      );
      setShowEditFamily(false);
      flash(tr('Family details updated', 'कुटुंबाचा तपशील अपडेट झाला'));
    } catch (e: any) {
      setEditError(e?.message || tr('Could not update family. Please check entries.', 'कुटुंब अपडेट करता आले नाही. कृपया माहिती तपासा.'));
    } finally {
      setSavingFamily(false);
    }
  };

  const status = currentFamily?.status;
  const statusTone = tonePalette(toneOfStatus(status));
  const visited = status === 'visited';
  const latestVisitLog = useMemo(() => {
    if (!currentFamily) return null;
    return (
      visitLogs
        .filter((v) => String(v.familyUnitId) === String(currentFamily.id))
        .slice()
        .sort((a, b) => String(b.endTime || b.createdAt).localeCompare(String(a.endTime || a.createdAt)))[0] || null
    );
  }, [visitLogs, currentFamily]);
  const visitStatusDisplay = (vs: VisitStatus): { tone: Tone; label: string } => {
    switch (vs) {
      case 'Completed':
        return { tone: 'green', label: tr('Completed', 'पूर्ण') };
      case 'House Locked':
        return { tone: 'amber', label: tr('House Locked', 'घर बंद') };
      case 'Follow-up Needed':
        return { tone: 'red', label: tr('Follow-up Needed', 'पाठपुरावा') };
      case 'Not Available':
        return { tone: 'amber', label: tr('Not Available', 'उपलब्ध नाही') };
      default:
        return { tone: 'neutral', label: vs };
    }
  };
  const visitOutcomeDisplay = (outcome?: string): string | null => {
    if (!outcome) return null;
    switch (outcome) {
      case 'Routine Visit':
        return tr('Routine Visit', 'नियमित भेट');
      case 'Drive Completed':
        return tr('Drive Completed', 'मोहीम पूर्ण');
      case 'Survey Completed':
        return tr('Survey Completed', 'सर्वेक्षण पूर्ण');
      case 'Counseling Given':
        return tr('Counseling Given', 'समुपदेशन');
      case 'House Locked':
        return tr('House Locked', 'घर बंद');
      default:
        return outcome;
    }
  };
  const urgent = status === '7days' || !!currentFamily?.nextVisitDate?.includes('Missed Referral');
  const headPhone = currentFamily?.primaryPhone;

  const structuredAddress = [
    currentFamily?.flatUnitNumber,
    currentFamily?.floor ? `${tr('Floor', 'मजला')} ${currentFamily.floor}` : null,
    currentFamily?.wing ? `${tr('Wing', 'विंग')} ${currentFamily.wing}` : null,
    currentFamily?.buildingName,
  ]
    .filter(Boolean)
    .join(', ');

  const toiletDisplay = (v?: FamilyUnit['toiletType']) =>
    v === 'Septic Tank'
      ? tr('Septic Tank', 'सेप्टिक टँक')
      : v === 'Soak Pit'
      ? tr('Soak Pit', 'शोष खड्डा')
      : v === 'Open Defecation'
      ? tr('Open', 'उघड्यावर')
      : v === 'Other'
      ? tr('Other', 'इतर')
      : undefined;

  const waterDisplay = (v?: FamilyUnit['waterSource']) =>
    v === 'Tap Water'
      ? tr('Tap Water', 'नळ पाणी')
      : v === 'Handpump'
      ? tr('Handpump', 'हातपंप')
      : v === 'Well'
      ? tr('Well', 'विहीर')
      : v === 'Other'
      ? tr('Other', 'इतर')
      : v;

  const rationDisplay = (() => {
    const typeLabel =
      currentFamily?.rationCardType === 'None'
        ? tr('None', 'नाही')
        : currentFamily?.rationCardType ||
          (currentFamily?.bplCard == null ? undefined : currentFamily.bplCard ? 'BPL' : tr('Non-BPL', 'बिगर-BPL'));
    if (!typeLabel) return undefined;
    return currentFamily?.rationCardNumber
      ? `${typeLabel} · ${currentFamily.rationCardNumber}`
      : typeLabel;
  })();

  const infoRows = [
    { icon: Building2, label: tr('Building / unit', 'पत्ता / इमारत'), value: structuredAddress || undefined },
    { icon: Bath, label: tr('Toilet', 'शौचालय'), value: toiletDisplay(currentFamily?.toiletType) },
    { icon: Droplets, label: tr('Drinking water', 'पिण्याचे पाणी'), value: waterDisplay(currentFamily?.waterSource) },
    { icon: CreditCard, label: tr('Ration card', 'रेशन कार्ड'), value: rationDisplay },
    {
      icon: Users,
      label: tr('Category', 'प्रवर्ग'),
      value: [currentFamily?.casteCategory, currentFamily?.religion].filter(Boolean).join(' • ') || undefined,
    },
  ].filter((r) => !!r.value);

  const priorities: { key: Priority; tone: Tone; title: string; sub: string }[] = [
    { key: '7days', tone: 'red', title: tr('Within 7 days', '7 दिवसांत'), sub: tr('Serious — see soon', 'गंभीर — लवकर पाहा') },
    { key: '15days', tone: 'amber', title: tr('Within 15 days', '15 दिवसांत'), sub: tr('Moderate — ANC / review', 'मध्यम — ANC / आढावा') },
    { key: '30days', tone: 'neutral', title: tr('Within 30 days', '30 दिवसांत'), sub: tr('Routine check', 'नियमित तपासणी') },
  ];

  return (
    <View style={styles.container}>
      <AppBar
        title={currentFamily?.headName || familyName}
        subtitle={`${tr('House', 'घर')} ${houseNo}`}
        onBack={onBack}
        backLabel={tr('Back', 'मागे')}
        right={
          <View style={styles.headerActions}>
            {currentFamily ? (
              <IconButton icon={Pencil} tone="neutral" label={tr('Edit family', 'कुटुंब संपादित करा')} onPress={openEditFamily} />
            ) : null}
            <IconButton icon={UserPlus} tone="accent" label={tr('Add member', 'सदस्य जोडा')} onPress={() => setShowAdd(true)} />
          </View>
        }
      />

      <ScrollView contentContainerStyle={styles.content}>
        {/* House header */}
        <Card>
          <View style={styles.headRow}>
            <View style={[styles.houseBadge, { backgroundColor: statusTone.bg }]}>
              {(() => {
                const tileLabel = formatTileLabel({
                  flatUnitNumber: currentFamily?.flatUnitNumber,
                  houseNo,
                });
                return (
                  <Text
                    style={[
                      tileLabel.length > 3 ? styles.houseBadgeCompact : styles.houseBadgeDisplay,
                      { color: statusTone.text },
                    ]}
                    numberOfLines={1}
                  >
                    {tileLabel}
                  </Text>
                );
              })()}
            </View>
            <View style={styles.flex}>
              <Text style={text.heading} numberOfLines={1}>
                {currentFamily?.headName || familyName}
              </Text>
              <Text style={[text.caption, tabularNum]} numberOfLines={1}>
                {[
                  currentFamily ? formatBuildingLabel(currentFamily) : null,
                  currentFamily?.areaName || currentFamily?.villageName,
                  `${familyMembers.length} ${tr('Members', 'सदस्य')}`,
                ]
                  .filter(Boolean)
                  .join(' • ')}
              </Text>
              {status || latestVisitLog ? (
                <View style={styles.pillRow}>
                  {status ? <StatusBadge type={status} /> : null}
                  {latestVisitLog ? (() => {
                    const meta = visitStatusDisplay(latestVisitLog.visitStatus);
                    const outcomeLabel = visitOutcomeDisplay(latestVisitLog.outcome);
                    const label = [
                      meta.label,
                      outcomeLabel && outcomeLabel !== meta.label ? outcomeLabel : null,
                      latestVisitLog.visitDate || null,
                    ]
                      .filter(Boolean)
                      .join(' · ');
                    return <StatusPill tone={meta.tone} label={label} />;
                  })() : null}
                </View>
              ) : null}
            </View>
            {headPhone ? (
              <IconButton icon={Phone} tone="accent" filled label={tr('Call', 'कॉल करा')} onPress={() => Linking.openURL(`tel:${headPhone}`)} />
            ) : null}
          </View>

          <View style={styles.headAction}>
            <Button
              label={tr('Record visit', 'भेटीची नोंद')}
              icon={UserCheck}
              variant="primary"
              onPress={() =>
                currentFamily &&
                setVisitTarget({
                  familyUnitId: currentFamily.id,
                  title: currentFamily.headName,
                  subtitle: `${tr('House', 'घर')} ${houseNo}`,
                  buildingName: currentFamily.buildingName,
                  wing: currentFamily.wing,
                  floor: currentFamily.floor,
                  flatUnitNumber: currentFamily.flatUnitNumber,
                })
              }
              disabled={!currentFamily}
            />
            {visited || currentFamily ? (
              <Button
                label={tr('Set schedule', 'अंतराल निवडा')}
                icon={CircleCheck}
                variant="secondary"
                onPress={() => setShowPriority(true)}
                disabled={!currentFamily}
              />
            ) : null}
          </View>
        </Card>

        {urgent ? (
          <Card tone="red">
            <View style={styles.alertRow}>
              <TriangleAlert size={24} color={color.red} strokeWidth={2} />
              <Text style={[text.label, styles.flex, { color: color.redText }]}>
                {tr('Visit needed within 7 days', '7 दिवसांत भेट आवश्यक')}
              </Text>
            </View>
          </Card>
        ) : null}

        {/* Household info — only fields that were actually recorded */}
        {infoRows.length > 0 ? (
          <Card>
            <View style={styles.infoGrid}>
              {infoRows.map((r) => {
                const Icon = r.icon;
                return (
                  <View key={r.label} style={styles.infoItem}>
                    <Icon size={20} color={color.muted} strokeWidth={2} />
                    <View style={styles.flex}>
                      <Text style={text.micro}>{r.label}</Text>
                      <Text style={text.label} numberOfLines={2}>
                        {r.value}
                      </Text>
                    </View>
                  </View>
                );
              })}
            </View>
          </Card>
        ) : null}

        <SectionTitle
          label={tr('Members', 'सदस्य')}
          count={familyMembers.length}
          action={<Button label={tr('Add', 'जोडा')} icon={Plus} variant="ghost" full={false} onPress={() => setShowAdd(true)} />}
        />

        {familyMembers.map((m) => {
          const pregnant = m.gender === 'Female' && m.isPregnant && (m.age == null || m.age >= 12);
          const child = !!m.isChild || (m.age != null && m.age <= 5);
          const isVirtualHead = m.id.startsWith('head-');
          const meta = [
            m.gender === 'Female' ? tr('Female', 'स्त्री') : m.gender === 'Male' ? tr('Male', 'पुरुष') : m.gender ? tr('Other', 'इतर') : null,
            m.age != null ? `${m.age} ${tr('yrs', 'वर्षे')}` : null,
            m.relationship,
          ]
            .filter(Boolean)
            .join(' • ');
          const avatarTone = tonePalette(pregnant ? 'accent' : m.hasChronicCondition ? 'red' : child ? 'amber' : 'neutral');
          return (
            <View key={m.id} style={styles.memberWrap}>
              <View style={styles.memberCard}>
                <Pressable
                  onPress={() => handleSelectMemberSafe(m)}
                  accessibilityRole="button"
                  accessibilityLabel={m.name}
                  style={({ pressed }) => [styles.memberMainPress, pressed && styles.pressed]}
                >
                  <View style={[styles.avatar, { backgroundColor: avatarTone.bg }]}>
                    <Text style={[styles.avatarText, { color: avatarTone.text }]}>{m.initials || initialsOf(m.name)}</Text>
                  </View>
                  <View style={styles.memberText}>
                    <Text style={text.heading} numberOfLines={1}>
                      {m.name}
                    </Text>
                    {meta ? (
                      <Text style={text.caption} numberOfLines={1}>
                        {meta}
                      </Text>
                    ) : null}
                    {pregnant || m.isHrp || m.screeningAlert || m.pregnancyCare?.screeningAlert || m.hasChronicCondition || child ? (
                      <View style={styles.pillRow}>
                        {pregnant ? <StatusPill tone="accent" icon={Baby} label={tr('Pregnant', 'गरोदर')} /> : null}
                        {m.isHrp ? <StatusPill tone="red" icon={ShieldAlert} label="HRP" /> : null}
                        {!m.isHrp && (m.screeningAlert || m.pregnancyCare?.screeningAlert) ? (
                          <StatusPill tone="amber" icon={ShieldAlert} label={tr('Screening Alert', 'तपासणी इशारा')} />
                        ) : null}
                        {m.hasChronicCondition ? <StatusPill tone="red" icon={HeartPulse} label={m.ncdDiagnosis || 'NCD'} /> : null}
                        {child ? <StatusPill tone="amber" icon={Syringe} label={tr('Infant', 'बाळ')} /> : null}
                      </View>
                    ) : null}
                  </View>
                  <ChevronRight size={20} color={color.faint} strokeWidth={2} />
                </Pressable>
                {!isVirtualHead ? (
                  <IconButton icon={Trash2} tone="red" label={`${m.name} ${tr('Remove', 'काढा')}`} onPress={() => setMemberToDelete(m)} />
                ) : null}
              </View>

              {child ? (
                <Pressable
                  onPress={() => openVaccination(m)}
                  accessibilityRole="button"
                  style={({ pressed }) => [styles.vaxRow, pressed && styles.pressed]}
                >
                  <Syringe size={20} color={color.amberText} strokeWidth={2} />
                  <Text style={[text.label, styles.flex, { color: color.amberText }]}>{tr('Immunisation card', 'लसीकरण कार्ड')}</Text>
                  <ChevronRight size={18} color={color.amberText} strokeWidth={2} />
                </Pressable>
              ) : null}

              {pregnant ? (() => {
                const pm = calculatePregnancyMetrics({
                  lmpDate: m.lmpDate,
                  expectedDeliveryDate: m.expectedDeliveryDate,
                  isHrp: m.isHrp,
                  hb: m.pregnancyCare?.hb,
                  bp: m.pregnancyCare?.bp,
                  age: m.age,
                });
                const sub = [
                  pm.pregnancyMonth != null ? `${tr('Mo', 'म')} ${pm.pregnancyMonth}/9` : null,
                  pm.isDeliveryNear ? tr('Delivery near', 'प्रसूती जवळ') : null,
                  pm.isHighRisk ? 'HRP' : null,
                ]
                  .filter(Boolean)
                  .join(' · ');
                return (
                  <Pressable
                    onPress={() => openPregnancyCare(m)}
                    accessibilityRole="button"
                    style={({ pressed }) => [
                      styles.pregRow,
                      pm.isHighRisk && styles.pregRowAlert,
                      pressed && styles.pressed,
                    ]}
                  >
                    <Baby size={20} color={pm.isHighRisk ? color.redText : color.accentPressed} strokeWidth={2} />
                    <View style={styles.flex}>
                      <Text style={[text.label, { color: pm.isHighRisk ? color.redText : color.accentPressed }]}>
                        {tr('Pregnancy care card', 'गर्भधारणा सेवा कार्ड')}
                      </Text>
                      {sub ? (
                        <Text style={[text.caption, { color: pm.isHighRisk ? color.redText : color.muted }]}>
                          {sub}
                        </Text>
                      ) : null}
                    </View>
                    <ChevronRight size={18} color={pm.isHighRisk ? color.redText : color.accentPressed} strokeWidth={2} />
                  </Pressable>
                );
              })() : null}
            </View>
          );
        })}

        {currentFamily ? (
          <View style={styles.deleteFamilyWrap}>
            <Button
              label={tr('Remove family (migration)', 'कुटुंब काढा (स्थलांतर)')}
              icon={Trash2}
              variant="danger"
              onPress={() => setConfirmFamilyDelete(true)}
            />
          </View>
        ) : null}
      </ScrollView>

      {toast ? (
        <View style={styles.toast} accessibilityLiveRegion="polite">
          <CircleCheck size={20} color={color.white} strokeWidth={2} />
          <Text style={[text.label, { color: color.white }]}>{toast}</Text>
        </View>
      ) : null}

      {/* Revisit priority */}
      <Sheet inline visible={showPriority} onClose={() => { setShowPriority(false); setPriorityError(null); }} title={tr('Next visit when?', 'पुढील भेट कधी?')} closeLabel={tr('Close', 'बंद करा')}>
        <View style={styles.sheetBody}>
          <LocationGateBanner family={currentFamily} onStatusChange={setProximity} />
          {priorityError ? (
            <Card tone="red">
              <Text style={[text.label, { color: color.redText }]}>{priorityError}</Text>
            </Card>
          ) : null}
          {priorities.map((p) => {
            const pal = tonePalette(p.tone);
            return (
              <Pressable
                key={p.key}
                disabled={savingVisit}
                onPress={() => recordVisit(p.key)}
                accessibilityRole="button"
                accessibilityLabel={`${p.title}, ${p.sub}`}
                style={({ pressed }) => [styles.priorityCard, { backgroundColor: pal.bg, borderColor: pal.line }, pressed && styles.pressed]}
              >
                <View style={[styles.priorityDot, { backgroundColor: p.tone === 'neutral' ? color.faint : pal.fg }]} />
                <View style={styles.flex}>
                  <Text style={[text.heading, { color: pal.text }]}>{p.title}</Text>
                  <Text style={text.caption}>{p.sub}</Text>
                </View>
              </Pressable>
            );
          })}
        </View>
      </Sheet>

      <VisitLogSheet
        target={visitTarget}
        onClose={() => setVisitTarget(null)}
        onLogged={() => flash(tr('Visit recorded', 'भेटीची नोंद झाली'))}
      />

      {/* Delete member confirmation */}
      <Sheet inline visible={!!memberToDelete} onClose={() => { if (!deletingMember) { setMemberToDelete(null); setDeleteMemberError(null); } }} title={tr('Remove member?', 'सदस्य काढायचा?')} closeLabel={tr('Close', 'बंद करा')}>
        <View style={styles.sheetBody}>
          <LocationGateBanner family={currentFamily} onStatusChange={setProximity} />
          <Text style={text.body}>{memberToDelete?.name}</Text>
          {deleteMemberError ? (
            <Card tone="red">
              <Text style={[text.label, { color: color.redText }]}>{deleteMemberError}</Text>
            </Card>
          ) : null}
          <Button label={tr('Remove', 'काढा')} icon={Trash2} variant="danger" loading={deletingMember} onPress={confirmDelete} />
          <Button label={tr('Cancel', 'रद्द करा')} variant="secondary" disabled={deletingMember} onPress={() => { setMemberToDelete(null); setDeleteMemberError(null); }} />
        </View>
      </Sheet>

      {/* Delete family confirmation */}
      <Sheet
        inline
        visible={confirmFamilyDelete}
        onClose={() => { if (!deletingFamily) { setConfirmFamilyDelete(false); setDeleteFamilyError(null); } }}
        title={tr('Do you want to remove this family?', 'तुम्हाला हे कुटुंब काढायचे आहे का?')}
        closeLabel={tr('Close', 'बंद करा')}
      >
        <View style={styles.sheetBody}>
          <LocationGateBanner family={currentFamily} onStatusChange={setProximity} />
          <Text style={text.body}>
            {currentFamily ? `${tr('House', 'घर')} ${currentFamily.houseNumber} — ${currentFamily.headName}` : ''}
          </Text>
          <Text style={text.caption}>
            {tr('The family and all its members will be removed from the active list.', 'कुटुंब आणि त्याचे सर्व सदस्य सक्रिय यादीतून काढले जातील.')}
          </Text>
          {deleteFamilyError ? (
            <Card tone="red">
              <Text style={[text.label, { color: color.redText }]}>{deleteFamilyError}</Text>
            </Card>
          ) : null}
          <Button
            label={tr('Yes, remove family', 'होय, कुटुंब काढा')}
            icon={Trash2}
            variant="danger"
            loading={deletingFamily}
            onPress={handleDeleteFamily}
          />
          <Button label={tr('Cancel', 'रद्द करा')} variant="secondary" disabled={deletingFamily} onPress={() => { setConfirmFamilyDelete(false); setDeleteFamilyError(null); }} />
        </View>
      </Sheet>

      {/* Edit family */}
      <Sheet
        inline
        visible={showEditFamily}
        onClose={() => {
          setShowEditFamily(false);
          setEditError(null);
        }}
        title={tr('Edit family', 'कुटुंब संपादित करा')}
        closeLabel={tr('Close', 'बंद करा')}
      >
        <ScrollView contentContainerStyle={styles.form} keyboardShouldPersistTaps="handled">
          <LocationGateBanner family={currentFamily} onStatusChange={setProximity} />
          <Field
            label={tr('Head of family name', 'कुटुंबप्रमुखाचे नाव')}
            voice="name"
            value={editHeadName}
            onChangeText={(v) => { setEditHeadName(v); setEditError(null); }}
          />
          <Field
            label={tr('Mobile (optional)', 'मोबाईल (ऐच्छिक)')}
            voice="phone"
            value={editPhone}
            onChangeText={(v) => { setEditPhone(v.replace(/[^0-9]/g, '')); setEditError(null); }}
            keyboardType="phone-pad"
            maxLength={10}
          />
          <Field
            label={tr('Building name (optional)', 'इमारतीचे नाव (ऐच्छिक)')}
            voice="text"
            value={editBuildingName}
            onChangeText={(v) => { setEditBuildingName(v); setEditError(null); }}
            maxLength={LIMITS.buildingNameMax}
          />
          <View style={styles.twoCol}>
            <View style={styles.flex}>
              <Field
                label={tr('Wing (optional)', 'विंग (ऐच्छिक)')}
                voice="text"
                value={editWing}
                onChangeText={(v) => { setEditWing(v); setEditError(null); }}
                maxLength={LIMITS.wingMax}
              />
            </View>
            <View style={styles.flex}>
              <Field
                label={tr('Floor (optional)', 'मजला (ऐच्छिक)')}
                voice="text"
                value={editFloor}
                onChangeText={(v) => { setEditFloor(v); setEditError(null); }}
                maxLength={LIMITS.floorMax}
              />
            </View>
          </View>
          <Field
            label={tr('Flat / unit number (optional)', 'फ्लॅट / युनिट क्रमांक (ऐच्छिक)')}
            voice="text"
            value={editFlatUnitNumber}
            onChangeText={(v) => { setEditFlatUnitNumber(v); setEditError(null); }}
            maxLength={LIMITS.flatUnitMax}
            helper={
              currentFamily
                ? [
                    `${tr('House', 'घर')} ${currentFamily.houseNumber}`,
                    currentFamily.villageName || null,
                  ]
                    .filter(Boolean)
                    .join(' • ')
                : undefined
            }
          />
          <Text style={text.label}>{tr('Toilet / sanitation', 'शौचालय सुविधा')}</Text>
          <Chips
            value={editToiletType || ''}
            onChange={(v) => setEditToiletType((v === editToiletType ? undefined : v) as FamilyUnit['toiletType'])}
            options={[
              { key: 'Septic Tank', label: tr('Septic Tank', 'सेप्टिक टँक') },
              { key: 'Soak Pit', label: tr('Soak Pit', 'शोष खड्डा') },
              { key: 'Open Defecation', label: tr('Open', 'उघड्यावर') },
              { key: 'Other', label: tr('Other', 'इतर') },
            ]}
          />
          <Text style={text.label}>{tr('Drinking water', 'पिण्याचे पाणी')}</Text>
          <Chips
            value={editWaterSource || ''}
            onChange={(v) => setEditWaterSource((v === editWaterSource ? undefined : v) as FamilyUnit['waterSource'])}
            options={[
              { key: 'Tap Water', label: tr('Tap Water', 'नळ पाणी') },
              { key: 'Handpump', label: tr('Handpump', 'हातपंप') },
              { key: 'India Mark-II', label: 'India Mark-II' },
              { key: 'Well', label: tr('Well', 'विहीर') },
              { key: 'Other', label: tr('Other', 'इतर') },
            ]}
          />
          <Text style={text.label}>{tr('Ration card', 'रेशन कार्ड')}</Text>
          <Chips
            value={editRationCardType || ''}
            onChange={(v) => setEditRationCardType((v === editRationCardType ? undefined : v) as FamilyUnit['rationCardType'])}
            options={[
              { key: 'BPL', label: 'BPL' },
              { key: 'AAY', label: 'AAY' },
              { key: 'APL', label: 'APL' },
              { key: 'None', label: tr('None', 'नाही') },
            ]}
          />
          {editRationCardType && editRationCardType !== 'None' ? (
            <Field
              label={tr('Ration card number (optional)', 'रेशन कार्ड क्रमांक (ऐच्छिक)')}
              value={editRationCardNumber}
              onChangeText={(v) => setEditRationCardNumber(v.replace(/[^0-9A-Za-z/-]/g, ''))}
              maxLength={30}
            />
          ) : null}
          {editError ? (
            <Card tone="red">
              <Text style={[text.label, { color: color.redText }]}>{editError}</Text>
            </Card>
          ) : null}
          <Button
            label={tr('Save', 'जतन करा')}
            icon={CircleCheck}
            loading={savingFamily}
            onPress={handleSaveFamily}
          />
        </ScrollView>
      </Sheet>

      {/* Add member */}
      <Sheet
        inline
        visible={showAdd}
        onClose={() => {
          setShowAdd(false);
          setFormError(null);
        }}
        title={tr('New member', 'नवीन सदस्य')}
        closeLabel={tr('Close', 'बंद करा')}
      >
        <ScrollView contentContainerStyle={styles.form} keyboardShouldPersistTaps="handled">
          <LocationGateBanner family={currentFamily} onStatusChange={setProximity} />
          <Field label={tr('Full name', 'पूर्ण नाव')} voice="name" value={name} onChangeText={(v) => { setName(v); setFormError(null); }} autoFocus />
          <Field label={tr('Father / husband name', 'वडील / पतीचे नाव')} voice="name" value={fatherOrHusband} onChangeText={setFatherOrHusband} />
          <View style={styles.twoCol}>
            <View style={styles.flex}>
              <Field label={tr('Age (years)', 'वय (वर्षे)')} voice="age" value={age} onChangeText={onAgeChange} keyboardType="number-pad" maxLength={3} />
            </View>
            <View style={styles.flex}>
              <Field label={tr('Relationship', 'नाते')} voice="text" value={relationship} onChangeText={setRelationship} placeholder={tr('Wife / son', 'पत्नी / मुलगा')} />
            </View>
          </View>
          <Field label={tr('Date of birth', 'जन्मतारीख')} value={dob} onChangeText={(v) => { setDob(v.replace(/[^0-9/\-]/g, '')); setFormError(null); }} placeholder="DD/MM/YYYY" keyboardType="numbers-and-punctuation" maxLength={10} error={dob.length === 10 ? validateDob(dob, tr) : null} />
          <Field
            label={tr('Mobile (optional)', 'मोबाईल (ऐच्छिक)')} voice="phone"
            value={phone}
            onChangeText={(v) => { setPhone(v.replace(/[^0-9]/g, '')); setFormError(null); }}
            keyboardType="phone-pad"
            maxLength={10}
          />

          <Text style={text.label}>{tr('Gender', 'लिंग')}</Text>
          <Segmented
            value={gender}
            onChange={onGenderChange}
            options={[
              { key: 'Female', label: tr('Female', 'स्त्री') },
              { key: 'Male', label: tr('Male', 'पुरुष') },
              { key: 'Other', label: tr('Other', 'इतर') },
            ]}
          />

          <Text style={text.label}>{tr('Health', 'आरोग्य')}</Text>
          <View style={styles.flagRow}>
            {canBePregnant ? (
              <FlagToggle
                label={tr('Pregnant', 'गरोदर')}
                icon={Baby}
                tone="accent"
                on={isPregnant}
                onPress={() => {
                  const next = !isPregnant;
                  setIsPregnant(next);
                  if (!next) {
                    setIsHrp(false);
                    setScreeningAlert(false);
                  }
                  if (next) setIsChild(false);
                }}
              />
            ) : null}
            {canBePregnant && isPregnant ? (
              <FlagToggle
                label={tr('Suspected High-Risk Screening Alert', 'उच्च-जोखीम संशय इशारा')}
                icon={ShieldAlert}
                tone="amber"
                on={screeningAlert}
                onPress={() => setScreeningAlert(!screeningAlert)}
              />
            ) : null}
            {canBePregnant && isPregnant && canAuthoriseHrp ? (
              <FlagToggle label="HRP (CHO/ANM)" icon={ShieldAlert} tone="red" on={isHrp} onPress={() => setIsHrp(!isHrp)} />
            ) : null}
            {canBeChild ? (
              <FlagToggle
                label={tr('Infant', 'बाळ')}
                icon={Syringe}
                tone="amber"
                on={isChild}
                onPress={() => {
                  const next = !isChild;
                  setIsChild(next);
                  if (next) {
                    setIsPregnant(false);
                    setIsHrp(false);
                    setScreeningAlert(false);
                  }
                }}
              />
            ) : null}
            <FlagToggle label="NCD" icon={HeartPulse} tone="red" on={hasChronic} onPress={() => setHasChronic(!hasChronic)} />
          </View>

          {formError ? (
            <Card tone="red">
              <Text style={[text.label, { color: color.redText }]}>{formError}</Text>
            </Card>
          ) : null}
          <Button label={tr('Save', 'जतन करा')} icon={UserPlus} loading={savingMember} onPress={handleSaveMember} />
        </ScrollView>
      </Sheet>

      <ChildVaccinationModal visible={!!activeVaxRecord} childRecord={activeVaxRecord} onClose={() => setVaxChildId(null)} />
      <PregnancyCareModal visible={!!activePregCareMember} member={activePregCareMember} onClose={() => setPregCareMemberId(null)} />
    </View>
  );
};

/** Big on/off health flag (48 dp, icon + short label, tone fill when on). */
const FlagToggle: React.FC<{ label: string; icon: typeof Baby; tone: Tone; on: boolean; onPress: () => void }> = ({
  label,
  icon: Icon,
  tone,
  on,
  onPress,
}) => {
  const p = tonePalette(tone);
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="checkbox"
      accessibilityState={{ checked: on }}
      accessibilityLabel={label}
      style={({ pressed }) => [
        styles.flag,
        { backgroundColor: on ? p.fg : color.surface, borderColor: on ? p.fg : color.line },
        pressed && styles.pressed,
      ]}
    >
      <Icon size={18} color={on ? color.white : p.fg} strokeWidth={2} />
      <Text style={[text.label, { color: on ? color.white : color.ink }]}>{label}</Text>
    </Pressable>
  );
};

const styles = StyleSheet.create({
  deleteFamilyWrap: { marginTop: space.xl },
  container: { flex: 1, backgroundColor: color.canvas },
  flex: { flex: 1, minWidth: 0 },
  content: { padding: space.lg, gap: space.md, paddingBottom: space.xxl * 2 },
  pressed: { transform: [{ scale: 0.98 }], opacity: 0.92 },
  headRow: { flexDirection: 'row', alignItems: 'center', gap: space.md, flexWrap: 'wrap' },
  houseBadge: { width: 64, height: 64, paddingHorizontal: 4, borderRadius: radius.control, alignItems: 'center', justifyContent: 'center' },
  houseBadgeDisplay: { ...monoCode, fontSize: 24, fontWeight: '800', textAlign: 'center' },
  houseBadgeCompact: { ...monoCode, fontSize: 15, fontWeight: '800', textAlign: 'center' },
  headAction: { marginTop: space.md, gap: space.sm },
  pillRow: { flexDirection: 'row', flexWrap: 'wrap', gap: space.xs, marginTop: 4 },
  alertRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  infoGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: space.md },
  infoItem: { minWidth: 130, flex: 1, flexDirection: 'row', alignItems: 'flex-start', gap: space.sm },
  memberWrap: { gap: space.sm },
  memberCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
    padding: space.md,
    backgroundColor: color.surface,
    borderRadius: radius.card,
    borderWidth: 1,
    borderColor: color.line,
    ...elevation.card,
  },
  memberMainPress: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
  },
  avatar: { width: 52, height: 52, borderRadius: 26, alignItems: 'center', justifyContent: 'center' },
  avatarText: { fontSize: 18, fontWeight: '800' },
  memberText: { flex: 1, minWidth: 0, gap: 2 },
  vaxRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    minHeight: touch,
    paddingHorizontal: space.md,
    paddingVertical: space.xs,
    marginLeft: space.md,
    borderRadius: radius.control,
    backgroundColor: color.amberSoft,
    borderWidth: 1,
    borderColor: color.amberLine,
  },
  pregRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    minHeight: touch,
    paddingHorizontal: space.md,
    paddingVertical: space.xs,
    marginLeft: space.md,
    borderRadius: radius.control,
    backgroundColor: color.accentSoft,
    borderWidth: 1,
    borderColor: color.accentLine,
  },
  pregRowAlert: {
    backgroundColor: color.redSoft,
    borderColor: color.redLine,
  },
  toast: {
    position: 'absolute',
    left: space.lg,
    right: space.lg,
    bottom: space.xl,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    minHeight: touch,
    paddingHorizontal: space.lg,
    borderRadius: radius.control,
    backgroundColor: color.green,
  },
  sheetBody: { gap: space.md },
  priorityCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    minHeight: 72,
    paddingHorizontal: space.lg,
    borderRadius: radius.card,
    borderWidth: 1.5,
  },
  priorityDot: { width: 16, height: 16, borderRadius: 8 },
  form: { gap: space.lg, paddingBottom: 64 },
  twoCol: { flexDirection: 'row', flexWrap: 'wrap', gap: space.md },
  headerActions: { flexDirection: 'row', alignItems: 'center', gap: space.xs },
  flagRow: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  flag: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: touch,
    paddingHorizontal: space.lg,
    borderRadius: radius.pill,
    borderWidth: 1.5,
  },
});
