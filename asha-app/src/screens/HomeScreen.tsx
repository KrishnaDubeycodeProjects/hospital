import React, { useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  ScrollView,
  TextInput,
} from 'react-native';
import {
  Baby,
  Syringe,
  HeartPulse,
  ShieldAlert,
  ArrowRight,
  CheckCircle,
  Users,
  LayoutGrid,
  ListFilter,
  Send,
  QrCode,
  X,
  Phone,
} from 'lucide-react-native';
import { DotGrid, HouseholdDot } from '../components/DotGrid';
import { FamilyBottomSheet } from '../components/FamilyBottomSheet';
import { NhmCoursesCard } from '../components/NhmCoursesCard';
import { useOfflineData } from '../context/OfflineDataContext';
import { useLanguage } from '../context/LanguageContext';
import { color, radius, space, touch, useTr } from '../ui';
import { FamilyMember } from '../types/storage';

interface HomeScreenProps {
  onOpenPregnancyForm: (member: FamilyMember, familyId: string) => void;
  onOpenChildForm: (member: FamilyMember, familyId: string) => void;
  onOpenOtherServiceForm: (member: FamilyMember, familyId: string, serviceType: string) => void;
  onNavigateToSync: () => void;
  onNavigateToFamilyDetail?: (houseNo: number, familyName: string) => void;
}

export type MainSection = 'Pregnancy' | 'Child' | 'OtherServices' | 'All';

export const HomeScreen: React.FC<HomeScreenProps> = ({
  onOpenPregnancyForm,
  onOpenChildForm,
  onOpenOtherServiceForm,
  onNavigateToSync,
  onNavigateToFamilyDetail,
}) => {
  const { families, members, surveys, visitLogs, updateChildVaccine, childVaccinations, outbox, pendingSyncCount } = useOfflineData();
  const { t } = useLanguage();
  const tr = useTr();
  const now = new Date();
  const todayIso = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const completedTodayFamilyIds = new Set(
    visitLogs
      .filter((v) => v.visitDate === todayIso && v.visitStatus === 'Completed' && v.familyUnitId)
      .map((v) => String(v.familyUnitId))
  );

  const [activeSection, setActiveSection] = useState<MainSection>('All');
  const [viewMode, setViewMode] = useState<'grid' | 'dueList' | 'families'>('grid');
  const [homeFamilySearch, setHomeFamilySearch] = useState('');
  const [selectedDot, setSelectedDot] = useState<HouseholdDot | null>(null);

  const [pregnancyFilter, setPregnancyFilter] = useState<'all' | 'due' | 'hrp' | 'vax'>('all');
  const [childFilter, setChildFilter] = useState<'all' | 'due' | 'growth'>('all');
  const [otherCategory, setOtherCategory] = useState<'fp' | 'pnc' | 'adolescent'>('fp');
  const [allRegisterFilter, setAllRegisterFilter] = useState<'all' | 'pregnancy' | 'child' | 'other'>('all');
  const [quickSavedName, setQuickSavedName] = useState<string | null>(null);

  // Map local storage families to HouseholdDot items for the hierarchical heatmap
  const dots: HouseholdDot[] = families
    .filter((fam) => {
      const num = Number(fam.houseNumber) || fam.sequentialNumber;
      return num >= 1;
    })
    .sort((a, b) => (Number(a.houseNumber) || a.sequentialNumber) - (Number(b.houseNumber) || b.sequentialNumber))
    .map((fam) => {
      const famMembers = members.filter((m) => m.familyUnitId === fam.id);
      const hasPreg = famMembers.some((m) => m.gender === 'Female' && m.isPregnant && (!m.age || m.age >= 12)) || (fam.hasPregnancy && famMembers.some(m => m.gender === 'Female'));
      const hasChild = famMembers.some((m) => m.isChild || (m.age && m.age <= 5)) || fam.hasChild;
      const hasDisease = famMembers.some((m) => m.hasChronicCondition || m.isNcdPatient) || fam.hasDisease;

      let status: HouseholdDot['status'] = (fam.status as HouseholdDot['status']) || 'noData';
      if (fam.status === 'visited' || completedTodayFamilyIds.has(String(fam.id))) status = 'visited';
      else if (fam.status === '7days') status = '7days';
      else if (fam.status === '15days') status = '15days';
      else if (fam.status === '30days') status = '30days';
      else if (fam.visitIntervalDays === 7) status = '7days';
      else if (fam.visitIntervalDays === 15) status = '15days';
      else if (fam.visitIntervalDays === 30) status = '30days';
      else if (fam.status === 'noData') status = 'noData';

      // Check if family has beneficiaries matching active activity switch
      let matchesSection = true;
      if (activeSection === 'Pregnancy') matchesSection = Boolean(hasPreg);
      else if (activeSection === 'Child') matchesSection = Boolean(hasChild);
      else if (activeSection === 'OtherServices') matchesSection = Boolean(hasDisease || famMembers.length > 0);

      return {
        id: Number(fam.houseNumber) || fam.sequentialNumber || 1,
        houseNo: Number(fam.houseNumber) || fam.sequentialNumber || 1,
        familyName: fam.headName,
        totalMembers: famMembers.length || fam.totalMembers || 0,
        lastVisited: fam.lastVisitedAt || tr('5 days ago', '5 दिवसांपूर्वी'),
        nextVisit: fam.nextVisitDate || tr('2 days remaining', '2 दिवस बाकी'),
        status: matchesSection ? status : 'noData',
        sectionData: {
          pregnancy: Boolean(hasPreg),
          child: Boolean(hasChild),
          disease: Boolean(hasDisease),
        },
        familyUnitId: fam.id,
        primaryPhone: fam.primaryPhone || '',
        villageName: fam.villageName || tr('Mira Road East', 'मीरा रोड पूर्व'),
        buildingName: fam.buildingName,
        wing: fam.wing,
        floor: fam.floor,
        flatUnitNumber: fam.flatUnitNumber,
        toiletType: fam.toiletType,
        waterSource: fam.waterSource,
        bplCard: fam.bplCard,
        rationCardType: fam.rationCardType,
        membersList: famMembers.map((m) => ({
          id: m.id,
          name: m.name,
          age: m.age,
          gender: m.gender,
          isPregnant: m.isPregnant,
          isChild: Boolean(m.isChild || (m.age && m.age <= 5)),
          hasDisease: m.hasChronicCondition || m.isNcdPatient,
          condition: m.isPregnant
            ? tr('Pregnant (ANC)', 'गरोदर (ANC)')
            : m.isChild
            ? tr('Infant (Child Health)', 'बाळ (बाल आरोग्य)')
            : m.chronicConditionType || m.ncdDiagnosis || tr('General', 'सामान्य'),
        })),
      };
    });

  // Filter pregnant women (Strictly Female and reproductive age)
  const pregnantWomen = members.filter((m) => {
    if (m.gender !== 'Female' || !m.isPregnant || (m.age && m.age < 12)) return false;
    if (pregnancyFilter === 'hrp') return m.isHrp;
    return true;
  });

  // Filter children (age <= 5)
  const children = members.filter((m) => {
    const isChild = m.isChild || (m.age != null && m.age <= 5);
    if (!isChild) return false;
    return true;
  });

  // Other beneficiaries
  const otherBeneficiaries = members.filter((m) => {
    if (otherCategory === 'fp') {
      return !m.isPregnant && m.gender === 'Female' && m.age != null && m.age >= 18 && m.age <= 45;
    }
    if (otherCategory === 'pnc') {
      return !m.isPregnant && m.gender === 'Female' && m.age != null && m.age >= 18 && m.age <= 35;
    }
    return m.age != null && m.age >= 10 && m.age <= 19;
  });

  const getDueVaccineForAge = (ageMonths: number): string => {
    if (ageMonths <= 1.5) return tr('BCG, OPV-0, Hep-B (Birth)', 'BCG, OPV-0, Hep-B (जन्म)');
    if (ageMonths <= 2.5) return tr('OPV-1, Penta-1, Rota-1, fIPV-1 (6 weeks)', 'OPV-1, Penta-1, Rota-1, fIPV-1 (6 आठवडे)');
    if (ageMonths <= 3.5) return tr('OPV-2, Penta-2, Rota-2 (10 weeks)', 'OPV-2, Penta-2, Rota-2 (10 आठवडे)');
    if (ageMonths <= 9) return tr('OPV-3, Penta-3, Rota-3, fIPV-2 (14 weeks)', 'OPV-3, Penta-3, Rota-3, fIPV-2 (14 आठवडे)');
    if (ageMonths <= 16) return tr('MR-1, PCV Booster, Vit-A (9 months)', 'MR-1, PCV Booster, Vit-A (9 महिने)');
    if (ageMonths <= 24) return tr('MR-2, DPT-1, OPV Booster (16-24 months)', 'MR-2, DPT-1, OPV Booster (16-24 महिने)');
    return tr('DPT-2 (5 years)', 'DPT-2 (5 वर्षे)');
  };

  const getFamilyInfo = (familyUnitId: string) => {
    const fam = families.find((f) => f.id === familyUnitId);
    return {
      house: fam ? `${tr('House', 'घर')} #${fam.houseNumber}` : `${tr('House', 'घर')} #1`,
      head: fam?.headName || tr('Family Head', 'कुटुंबप्रमुख'),
    };
  };

  return (
    <View style={styles.container}>
      {/* 1. TOP DIRECT ACTIVITY SWITCHER */}
      <View style={styles.tabBar}>
        <TouchableOpacity
          style={[styles.tabBtn, activeSection === 'All' && styles.tabBtnActive]}
          onPress={() => setActiveSection('All')}
          activeOpacity={0.8}
        >
          <LayoutGrid size={15} color={activeSection === 'All' ? color.accent : color.muted} />
          <Text style={[styles.tabText, activeSection === 'All' && styles.tabTextActive]} numberOfLines={1}>
            {t('allHouses')}
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={[styles.tabBtn, activeSection === 'Pregnancy' && styles.tabBtnActive]}
          onPress={() => setActiveSection('Pregnancy')}
          activeOpacity={0.8}
        >
          <Baby size={15} color={activeSection === 'Pregnancy' ? color.red : color.muted} />
          <Text style={[styles.tabText, activeSection === 'Pregnancy' && styles.tabTextActive]} numberOfLines={1}>
            {t('pregnant')}
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={[styles.tabBtn, activeSection === 'Child' && styles.tabBtnActive]}
          onPress={() => setActiveSection('Child')}
          activeOpacity={0.8}
        >
          <Syringe size={15} color={activeSection === 'Child' ? color.info : color.muted} />
          <Text style={[styles.tabText, activeSection === 'Child' && styles.tabTextActive]} numberOfLines={1}>
            {t('childHealth')}
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={[styles.tabBtn, activeSection === 'OtherServices' && styles.tabBtnActive]}
          onPress={() => setActiveSection('OtherServices')}
          activeOpacity={0.8}
        >
          <HeartPulse size={15} color={activeSection === 'OtherServices' ? color.accent : color.muted} />
          <Text style={[styles.tabText, activeSection === 'OtherServices' && styles.tabTextActive]} numberOfLines={1}>
            {t('otherServices')}
          </Text>
        </TouchableOpacity>
      </View>

      {/* 2. SUCHI VIEW MODE SWITCHER */}
      <View style={styles.viewModeToggleRow}>
        <TouchableOpacity
          style={[styles.viewModeBtn, viewMode === 'grid' && styles.viewModeBtnActive]}
          onPress={() => setViewMode('grid')}
          activeOpacity={0.8}
        >
          <LayoutGrid size={15} color={viewMode === 'grid' ? color.accent : color.muted} />
          <Text style={[styles.viewModeBtnText, viewMode === 'grid' && styles.viewModeBtnTextActive]} numberOfLines={1}>
            {t('houseList')}
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={[styles.viewModeBtn, viewMode === 'dueList' && styles.viewModeBtnActive]}
          onPress={() => setViewMode('dueList')}
          activeOpacity={0.8}
        >
          <ListFilter size={15} color={viewMode === 'dueList' ? color.accent : color.muted} />
          <Text style={[styles.viewModeBtnText, viewMode === 'dueList' && styles.viewModeBtnTextActive]} numberOfLines={1}>
            {t('registerList')}
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={[styles.viewModeBtn, viewMode === 'families' && styles.viewModeBtnActive]}
          onPress={() => setViewMode('families')}
          activeOpacity={0.8}
        >
          <Users size={15} color={viewMode === 'families' ? color.accent : color.muted} />
          <Text style={[styles.viewModeBtnText, viewMode === 'families' && styles.viewModeBtnTextActive]} numberOfLines={1}>
            {tr('Family List', 'कुटुंब यादी')} ({families.length})
          </Text>
        </TouchableOpacity>
      </View>

      {quickSavedName ? (
        <View style={styles.quickToast}>
          <CheckCircle size={16} color={color.green} />
          <Text style={styles.quickToastText}>
            {tr(`Saved vaccine dose for ${quickSavedName}`, `${quickSavedName} साठी लस नोंद जतन केली`)}
          </Text>
          <TouchableOpacity onPress={() => setQuickSavedName(null)} style={styles.clearIconBtn}>
            <X size={16} color={color.muted} />
          </TouchableOpacity>
        </View>
      ) : null}

      <ScrollView contentContainerStyle={styles.scrollList} showsVerticalScrollIndicator={false}>
        {/* ============================================================== */}
        {/* VIEW MODE 1: VISUAL HOUSEHOLD SUCHI GRID                       */}
        {/* ============================================================== */}
        {viewMode === 'grid' && (
          <View>
            <DotGrid
              dots={dots}
              onDotPress={(dot) => setSelectedDot(dot)}
              selectedDotId={selectedDot?.id || (dots.length > 0 ? dots[0].id : 1)}
              onViewFamilyDetail={(dot) => {
                if (onNavigateToFamilyDetail) {
                  onNavigateToFamilyDetail(dot.houseNo, dot.familyName);
                }
              }}
            />

            {/* NHM TRAINING COURSES CARD */}
            <NhmCoursesCard />

            {/* SENDER DATA MODULE */}
            <View style={styles.senderDataCard}>
              <View style={styles.senderDataHeader}>
                <View style={styles.senderDataIconWrap}>
                  <Send size={18} color="#FFFFFF" />
                </View>
                <View style={{ flex: 1, minWidth: 0, marginLeft: 10 }}>
                  <Text style={styles.senderDataTitle}>{t('anmDataSender')}</Text>
                  <Text style={styles.senderDataSubtitle}>
                    {t('anmDataSub')}
                  </Text>
                </View>
                <View style={styles.pendingBadge}>
                  <Text style={styles.pendingBadgeText}>
                    {pendingSyncCount} {t('pendingLabel')}
                  </Text>
                </View>
              </View>

              {/* Data Category Metrics Pills */}
              <View style={styles.senderMetricsRow}>
                <View style={styles.senderMetricItem}>
                  <Syringe size={14} color={color.accent} />
                  <Text style={styles.senderMetricVal}>{childVaccinations?.length || 0}</Text>
                  <Text style={styles.senderMetricLabel}>{t('vaccination')}</Text>
                </View>
                <View style={styles.senderMetricItem}>
                  <Baby size={14} color="#D97706" />
                  <Text style={styles.senderMetricVal}>
                    {surveys.filter((s) => s.categoryCode === 'PREGNANCY').length}
                  </Text>
                  <Text style={styles.senderMetricLabel}>{t('pregnant')}</Text>
                </View>
                <View style={styles.senderMetricItem}>
                  <HeartPulse size={14} color="#DC2626" />
                  <Text style={styles.senderMetricVal}>
                    {surveys.filter((s) => s.categoryCode === 'DISEASE').length}
                  </Text>
                  <Text style={styles.senderMetricLabel}>{t('ncdDisease')}</Text>
                </View>
              </View>

              {/* Action Button to Open Sync */}
              <TouchableOpacity
                style={styles.senderActionBtn}
                onPress={onNavigateToSync}
                activeOpacity={0.85}
              >
                <QrCode size={18} color="#FFFFFF" style={{ marginRight: 8 }} />
                <Text style={styles.senderActionBtnText}>
                  {t('sendToAnmBtn')}
                </Text>
                <ArrowRight size={16} color="#FFFFFF" style={{ marginLeft: 6 }} />
              </TouchableOpacity>
            </View>
          </View>
        )}

        {/* ============================================================== */}
        {/* VIEW MODE 2: OFFICIAL REGISTER BENEFICIARY DUE LISTS           */}
        {/* ============================================================== */}
        {viewMode === 'dueList' && activeSection === 'All' && (
          <View>
            {/* Filter Pills */}
            <View style={styles.filterPillsRow}>
              {[
                { key: 'all', label: `${tr('All', 'सर्व')} (${pregnantWomen.length + children.length + otherBeneficiaries.length})` },
                { key: 'pregnancy', label: `${tr('Pregnant', 'गरोदर')} (${pregnantWomen.length})` },
                { key: 'child', label: `${tr('Children', 'बालके')} (${children.length})` },
                { key: 'other', label: `${tr('Other', 'इतर')} (${otherBeneficiaries.length})` },
              ].map((p) => (
                <TouchableOpacity
                  key={p.key}
                  style={[
                    styles.pillBtn,
                    allRegisterFilter === p.key && styles.pillBtnActive,
                  ]}
                  onPress={() => setAllRegisterFilter(p.key as any)}
                >
                  <Text
                    style={[
                      styles.pillText,
                      allRegisterFilter === p.key && styles.pillTextActive,
                    ]}
                  >
                    {p.label}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>

            <View style={styles.listHeaderRow}>
              <Text style={styles.listHeaderTitle}>
                {tr('Complete Register Due List', 'संपूर्ण रजिस्टर देय यादी')} ({pregnantWomen.length + children.length + otherBeneficiaries.length})
              </Text>
              <Text style={styles.listHeaderBadge}>{tr('Register 18A / 18B / 18C', 'रजिस्टर 18 अ / ब / स')}</Text>
            </View>

            {/* PREGNANT WOMEN */}
            {(allRegisterFilter === 'all' || allRegisterFilter === 'pregnancy') &&
              pregnantWomen.map((woman, idx) => {
                const fam = getFamilyInfo(woman.familyUnitId);
                const husbandName = woman.fatherOrHusbandName || fam.head;
                const survey = surveys.find((s) => s.familyMemberId === woman.id);
                const answers = survey?.answers || {};

                return (
                  <View key={`all-preg-${woman.id}`} style={styles.cleanCard}>
                    <View style={styles.cardHeader}>
                      <View style={[styles.avatarCircle, { backgroundColor: color.redSoft }]}>
                        <Baby size={16} color={color.red} />
                      </View>
                      <View style={{ flex: 1 }}>
                        <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                          <Text style={styles.cleanCardTitle}>{woman.name}</Text>
                          <Text style={styles.cleanCardAge}>, {woman.age}</Text>
                        </View>
                        <Text style={styles.cleanCardSub}>
                          {fam.head}: {husbandName} • {fam.house}
                        </Text>
                      </View>

                      {woman.isHrp ? (
                        <View style={styles.hrpBadge}>
                          <ShieldAlert size={12} color="#DC2626" style={{ marginRight: 3 }} />
                          <Text style={styles.hrpBadgeText}>HRP</Text>
                        </View>
                      ) : answers.ancVisitNumber ? (
                        <View style={styles.dueBadge}>
                          <Text style={styles.dueBadgeText}>{answers.ancVisitNumber}</Text>
                        </View>
                      ) : null}
                    </View>

                    <TouchableOpacity
                      style={styles.openFormBtn}
                      onPress={() => onOpenPregnancyForm(woman, woman.familyUnitId)}
                      activeOpacity={0.85}
                    >
                      <Text style={styles.openFormBtnText}>{t('fillForm')}</Text>
                      <ArrowRight size={16} color="#FFFFFF" />
                    </TouchableOpacity>
                  </View>
                );
              })}

            {/* CHILDREN */}
            {(allRegisterFilter === 'all' || allRegisterFilter === 'child') &&
              children.map((child, idx) => {
                const fam = getFamilyInfo(child.familyUnitId);
                const fatherName = child.fatherOrHusbandName || fam.head;
                const ageMonths = child.age ? child.age * 12 : 6;
                const dueVaccine = getDueVaccineForAge(ageMonths);

                return (
                  <View key={`all-child-${child.id}`} style={styles.cleanCard}>
                    <View style={styles.cardHeader}>
                      <View style={[styles.avatarCircle, { backgroundColor: color.infoSoft }]}>
                        <Syringe size={16} color={color.info} />
                      </View>
                      <View style={{ flex: 1 }}>
                        <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                          <Text style={styles.cleanCardTitle}>{child.name}</Text>
                          <Text style={styles.cleanCardAge}> ({ageMonths} {tr('months', 'महिने')})</Text>
                        </View>
                        <Text style={styles.cleanCardSub}>
                          {tr('Father:', 'वडील:')} {fatherName} • {fam.house}
                        </Text>
                      </View>
                      <View style={styles.childAgeBadge}>
                        <Text style={styles.childAgeBadgeText}>{child.age || 1} {tr('yr', 'वर्षे')}</Text>
                      </View>
                    </View>

                    <View style={styles.vaccineDueNotice}>
                      <Syringe size={14} color="#0284C7" style={{ marginRight: 6 }} />
                      <Text style={styles.vaccineDueText} numberOfLines={1}>
                        {tr('Due:', 'देय:')} {dueVaccine}
                      </Text>
                    </View>

                    <View style={styles.cardButtonRow}>
                      <TouchableOpacity
                        style={styles.quickVaxBtn}
                        onPress={async () => {
                          await updateChildVaccine(child.id, 'Penta-1', 'Given');
                          setQuickSavedName(child.name);
                        }}
                        activeOpacity={0.8}
                      >
                        <CheckCircle size={15} color="#059669" style={{ marginRight: 5 }} />
                        <Text style={styles.quickVaxText}>{t('vaxGiven')}</Text>
                      </TouchableOpacity>

                      <TouchableOpacity
                        style={styles.openFormBtnSmall}
                        onPress={() => onOpenChildForm(child, child.familyUnitId)}
                        activeOpacity={0.85}
                      >
                        <Text style={styles.openFormBtnText}>{t('fillForm')}</Text>
                        <ArrowRight size={14} color="#FFFFFF" style={{ marginLeft: 4 }} />
                      </TouchableOpacity>
                    </View>
                  </View>
                );
              })}

            {/* OTHER BENEFICIARIES */}
            {(allRegisterFilter === 'all' || allRegisterFilter === 'other') &&
              otherBeneficiaries.map((member, idx) => {
                const fam = getFamilyInfo(member.familyUnitId);

                return (
                  <View key={`all-other-${member.id}`} style={styles.cleanCard}>
                    <View style={styles.cardHeader}>
                      <View style={[styles.avatarCircle, { backgroundColor: color.greenSoft }]}>
                        <HeartPulse size={16} color={color.green} />
                      </View>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.cleanCardTitle}>{member.name}</Text>
                        <Text style={styles.cleanCardSub}>
                          {member.gender === 'Female' ? t('female') : t('male')}, {member.age} • {fam.house}
                        </Text>
                      </View>
                      <View style={styles.otherServiceBadge}>
                        <Text style={styles.otherServiceBadgeText}>
                          {otherCategory === 'fp'
                            ? t('familyPlanning')
                            : otherCategory === 'pnc'
                            ? t('lactatingMother')
                            : t('adolescentHealth')}
                        </Text>
                      </View>
                    </View>

                    <TouchableOpacity
                      style={styles.openFormBtn}
                      onPress={() =>
                        onOpenOtherServiceForm(member, member.familyUnitId, otherCategory)
                      }
                      activeOpacity={0.85}
                    >
                      <Text style={styles.openFormBtnText}>{t('fillForm')}</Text>
                      <ArrowRight size={16} color="#FFFFFF" />
                    </TouchableOpacity>
                  </View>
                );
              })}
          </View>
        )}

        {viewMode === 'dueList' && activeSection === 'Pregnancy' && (
          <View>
            {/* Filter Pills */}
            <View style={styles.filterPillsRow}>
              {[
                { key: 'all', label: t('allPregnant') },
                { key: 'due', label: t('ancDue') },
                { key: 'hrp', label: t('highRiskHrp') },
                { key: 'vax', label: t('vaxDue') },
              ].map((p) => (
                <TouchableOpacity
                  key={p.key}
                  style={[
                    styles.pillBtn,
                    pregnancyFilter === p.key && styles.pillBtnActive,
                  ]}
                  onPress={() => setPregnancyFilter(p.key as any)}
                >
                  <Text
                    style={[
                      styles.pillText,
                      pregnancyFilter === p.key && styles.pillTextActive,
                    ]}
                  >
                    {p.label}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>

            {/* List Counter */}
            <View style={styles.listHeaderRow}>
              <Text style={styles.listHeaderTitle}>
                {t('expectedList')} ({pregnantWomen.length})
              </Text>
              <Text style={styles.listHeaderBadge}>{t('register18b')}</Text>
            </View>

            {/* Beneficiary Cards */}
            {pregnantWomen.map((woman, idx) => {
              const fam = getFamilyInfo(woman.familyUnitId);
              const husbandName = woman.fatherOrHusbandName || fam.head;
              const survey = surveys.find((s) => s.familyMemberId === woman.id);
              const answers = survey?.answers || {};

              return (
                <View key={woman.id} style={styles.cleanCard}>
                  <View style={styles.cardHeader}>
                    <View style={styles.avatarCircle}>
                      <Text style={styles.avatarText}>{idx + 1}</Text>
                    </View>
                    <View style={{ flex: 1 }}>
                      <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                        <Text style={styles.cleanCardTitle}>{woman.name}</Text>
                        <Text style={styles.cleanCardAge}>, {woman.age}</Text>
                      </View>
                      <Text style={styles.cleanCardSub}>
                        {fam.head}: {husbandName} • {fam.house}
                      </Text>
                    </View>

                    {woman.isHrp ? (
                      <View style={styles.hrpBadge}>
                        <ShieldAlert size={12} color="#DC2626" style={{ marginRight: 3 }} />
                        <Text style={styles.hrpBadgeText}>HRP</Text>
                      </View>
                    ) : answers.ancVisitNumber ? (
                      <View style={styles.dueBadge}>
                        <Text style={styles.dueBadgeText}>{answers.ancVisitNumber}</Text>
                      </View>
                    ) : null}
                  </View>

                  <View style={styles.chipsRow}>
                    <View style={styles.infoChip}>
                      <Text style={styles.infoChipText}>
                        TT: {answers.ttGiven ? '✓' : t('pendingLabel')}
                      </Text>
                    </View>
                    <View style={styles.infoChip}>
                      <Text style={styles.infoChipText}>
                        BP: {answers.bp || '—'}
                      </Text>
                    </View>
                    <View style={styles.infoChip}>
                      <Text style={styles.infoChipText}>
                        Hb: {answers.hemoglobin || '—'}
                      </Text>
                    </View>
                  </View>

                  <TouchableOpacity
                    style={styles.openFormBtn}
                    onPress={() => onOpenPregnancyForm(woman, woman.familyUnitId)}
                    activeOpacity={0.85}
                  >
                    <Text style={styles.openFormBtnText}>{t('fillForm')}</Text>
                    <ArrowRight size={16} color="#FFFFFF" />
                  </TouchableOpacity>
                </View>
              );
            })}
          </View>
        )}

        {viewMode === 'dueList' && activeSection === 'Child' && (
          <View>
            <View style={styles.filterPillsRow}>
              {[
                { key: 'all', label: t('allChildren') },
                { key: 'due', label: t('vaxDue') },
                { key: 'growth', label: t('growthWeight') },
              ].map((p) => (
                <TouchableOpacity
                  key={p.key}
                  style={[
                    styles.pillBtn,
                    childFilter === p.key && styles.pillBtnActive,
                  ]}
                  onPress={() => setChildFilter(p.key as any)}
                >
                  <Text
                    style={[
                      styles.pillText,
                      childFilter === p.key && styles.pillTextActive,
                    ]}
                  >
                    {p.label}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>

            <View style={styles.listHeaderRow}>
              <Text style={styles.listHeaderTitle}>
                {t('childDueList')} ({children.length})
              </Text>
              <Text style={styles.listHeaderBadge}>{t('register18a')}</Text>
            </View>

            {children.map((child, idx) => {
              const fam = getFamilyInfo(child.familyUnitId);
              const fatherName = child.fatherOrHusbandName || fam.head;
              const ageMonths = child.age == null ? 0 : child.age <= 1 ? 3 : child.age * 12;
              const dueVaccine = getDueVaccineForAge(ageMonths);

              return (
                <View key={child.id} style={styles.cleanCard}>
                  <View style={styles.cardHeader}>
                    <View style={[styles.avatarCircle, { backgroundColor: '#E0F2FE' }]}>
                      <Text style={[styles.avatarText, { color: '#0369A1' }]}>{idx + 1}</Text>
                    </View>
                    <View style={{ flex: 1 }}>
                      <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                        <Text style={styles.cleanCardTitle}>{child.name}</Text>
                        <Text style={styles.cleanCardAge}> ({ageMonths} {tr('months', 'महिने')})</Text>
                      </View>
                      <Text style={styles.cleanCardSub}>
                        {tr('Father:', 'वडील:')} {fatherName} • {fam.house}
                      </Text>
                    </View>
                    <View style={styles.childAgeBadge}>
                      <Text style={styles.childAgeBadgeText}>{child.age || 1} {tr('yr', 'वर्षे')}</Text>
                    </View>
                  </View>

                  <View style={styles.vaccineDueNotice}>
                    <Syringe size={14} color="#0284C7" style={{ marginRight: 6 }} />
                    <Text style={styles.vaccineDueText} numberOfLines={1}>
                      {tr('Due:', 'देय:')} {dueVaccine}
                    </Text>
                  </View>

                  <View style={styles.cardButtonRow}>
                    <TouchableOpacity
                      style={styles.quickVaxBtn}
                      onPress={async () => {
                        await updateChildVaccine(child.id, 'Penta-1', 'Given');
                        setQuickSavedName(child.name);
                      }}
                      activeOpacity={0.8}
                    >
                      <CheckCircle size={15} color="#059669" style={{ marginRight: 5 }} />
                      <Text style={styles.quickVaxText}>{t('vaxGiven')}</Text>
                    </TouchableOpacity>

                    <TouchableOpacity
                      style={styles.openFormBtnSmall}
                      onPress={() => onOpenChildForm(child, child.familyUnitId)}
                      activeOpacity={0.85}
                    >
                      <Text style={styles.openFormBtnText}>{t('fillForm')}</Text>
                      <ArrowRight size={14} color="#FFFFFF" style={{ marginLeft: 4 }} />
                    </TouchableOpacity>
                  </View>
                </View>
              );
            })}
          </View>
        )}

        {viewMode === 'dueList' && activeSection === 'OtherServices' && (
          <View>
            <View style={styles.filterPillsRow}>
              {[
                { key: 'fp', label: t('familyPlanning') },
                { key: 'pnc', label: t('lactatingMother') },
                { key: 'adolescent', label: t('adolescentHealth') },
              ].map((p) => (
                <TouchableOpacity
                  key={p.key}
                  style={[
                    styles.pillBtn,
                    otherCategory === p.key && styles.pillBtnActive,
                  ]}
                  onPress={() => setOtherCategory(p.key as any)}
                >
                  <Text
                    style={[
                      styles.pillText,
                      otherCategory === p.key && styles.pillTextActive,
                    ]}
                  >
                    {p.label}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>

            <View style={styles.listHeaderRow}>
              <Text style={styles.listHeaderTitle}>
                {t('otherBeneficiaries')} ({otherBeneficiaries.length})
              </Text>
              <Text style={styles.listHeaderBadge}>{t('register18c')}</Text>
            </View>

            {otherBeneficiaries.map((member, idx) => {
              const fam = getFamilyInfo(member.familyUnitId);

              return (
                <View key={member.id} style={styles.cleanCard}>
                  <View style={styles.cardHeader}>
                    <View style={[styles.avatarCircle, { backgroundColor: '#ECFDF5' }]}>
                      <Text style={[styles.avatarText, { color: '#047857' }]}>{idx + 1}</Text>
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.cleanCardTitle}>{member.name}</Text>
                      <Text style={styles.cleanCardSub}>
                        {member.gender === 'Female' ? t('female') : t('male')}, {member.age} • {fam.house}
                      </Text>
                    </View>
                    <View style={styles.otherServiceBadge}>
                      <Text style={styles.otherServiceBadgeText}>
                        {otherCategory === 'fp'
                          ? t('familyPlanning')
                          : otherCategory === 'pnc'
                          ? t('lactatingMother')
                          : t('adolescentHealth')}
                      </Text>
                    </View>
                  </View>

                  <TouchableOpacity
                    style={styles.openFormBtn}
                    onPress={() =>
                      onOpenOtherServiceForm(member, member.familyUnitId, otherCategory)
                    }
                    activeOpacity={0.85}
                  >
                    <Text style={styles.openFormBtnText}>{t('fillForm')}</Text>
                    <ArrowRight size={16} color="#FFFFFF" />
                  </TouchableOpacity>
                </View>
              );
            })}
          </View>
        )}
      
        {/* ============================================================== */}
        {/* VIEW MODE 3: ALL 24 FAMILIES & MEMBERS DIRECT LIST            */}
        {/* ============================================================== */}
        {viewMode === 'families' && (
          <View style={{ paddingBottom: 24 }}>
            {/* Search Box */}
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                backgroundColor: '#FFFFFF',
                borderRadius: 12,
                borderWidth: 1,
                borderColor: '#E2E8F0',
                paddingHorizontal: 12,
                paddingVertical: 8,
                marginBottom: 12,
              }}
            >
              <Users size={16} color="#64748B" style={{ marginRight: 8 }} />
              <TextInput
                style={{ flex: 1, fontSize: 13, color: '#0F172A', padding: 0 }}
                placeholder={tr('Search by house number, head, or member name...', 'घर क्रमांक, कुटुंबप्रमुख किंवा सदस्याच्या नावाने शोधा...')}
                placeholderTextColor="#94A3B8"
                value={homeFamilySearch}
                onChangeText={setHomeFamilySearch}
              />
              {homeFamilySearch ? (
                <TouchableOpacity onPress={() => setHomeFamilySearch('')} style={{ minWidth: 36, minHeight: 36, alignItems: 'center', justifyContent: 'center' }}>
                  <X size={16} color={color.muted} />
                </TouchableOpacity>
              ) : null}
            </View>

            <View style={styles.listHeaderRow}>
              <Text style={styles.listHeaderTitle}>
                {tr(`${families.length} families • ${members.length} members`, `${families.length} कुटुंबे • ${members.length} सदस्य`)}
              </Text>
              <Text style={styles.listHeaderBadge}>{tr('Register', 'नोंदवही')}</Text>
            </View>

            {families
              .filter((fam) => {
                if (!homeFamilySearch) return true;
                const q = homeFamilySearch.toLowerCase().trim();
                if (fam.houseNumber.toString().includes(q)) return true;
                if (fam.headName.toLowerCase().includes(q)) return true;
                const famMems = members.filter((m) => m.familyUnitId === fam.id);
                return famMems.some((m) => m.name.toLowerCase().includes(q));
              })
              .map((fam) => {
                const famMembers = members.filter((m) => m.familyUnitId === fam.id);
                return (
                  <View key={fam.id} style={styles.cleanCard}>
                    <View style={styles.cardHeader}>
                      <View style={[styles.avatarCircle, { backgroundColor: color.greenSoft }]}>
                        <Text style={[styles.avatarText, { color: color.greenText }]}>#{fam.houseNumber}</Text>
                      </View>
                      <View style={{ flex: 1, minWidth: 0 }}>
                        <Text style={styles.cleanCardTitle}>{fam.headName}</Text>
                        <Text style={styles.cleanCardSub}>
                          {tr('House', 'घर')} #{fam.houseNumber}
                          {fam.primaryPhone ? ` • ${fam.primaryPhone}` : ''} • {famMembers.length || fam.totalMembers} {tr('members', 'सदस्य')}
                        </Text>
                      </View>
                      <TouchableOpacity
                        style={{
                          minHeight: 44,
                          backgroundColor: color.accent,
                          paddingVertical: 8,
                          paddingHorizontal: 12,
                          borderRadius: radius.control,
                          flexDirection: 'row',
                          alignItems: 'center',
                          gap: 4,
                        }}
                        onPress={() => {
                          if (onNavigateToFamilyDetail) {
                            onNavigateToFamilyDetail(Number(fam.houseNumber), fam.headName);
                          }
                        }}
                      >
                        <Text style={{ color: color.white, fontSize: 12, fontWeight: '700' }}>{tr('View members', 'सदस्य पहा')}</Text>
                        <ArrowRight size={13} color={color.white} />
                      </TouchableOpacity>
                    </View>

                    {/* Member Tags */}
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 8 }}>
                      {famMembers.map((m) => (
                        <View
                          key={m.id}
                          style={{
                            backgroundColor: color.canvas,
                            borderWidth: 1,
                            borderColor: color.line,
                            borderRadius: 6,
                            paddingVertical: 4,
                            paddingHorizontal: 8,
                            flexDirection: 'row',
                            alignItems: 'center',
                            gap: 4,
                          }}
                        >
                          <Text style={{ fontSize: 12, fontWeight: '700', color: color.ink }}>{m.name}</Text>
                          <Text style={{ fontSize: 11, color: color.muted }}>({m.age} {tr('yrs', 'वर्षे')}, {m.gender === 'Female' ? tr('Female', 'स्त्री') : tr('Male', 'पुरुष')})</Text>
                          {m.gender === 'Female' && m.isPregnant && <Baby size={12} color={color.accent} />}
                          {(m.isChild || (m.age && m.age <= 5)) && <Syringe size={12} color={color.info} />}
                          {(m.hasChronicCondition || m.isNcdPatient) && <HeartPulse size={12} color={color.red} />}
                        </View>
                      ))}
                    </View>
                  </View>
                );
              })}
          </View>
        )}
      </ScrollView>

      {/* FAMILY BOTTOM SHEET MODAL */}
      <FamilyBottomSheet
        dot={selectedDot}
        onClose={() => setSelectedDot(null)}
        onViewMembers={(dot) => {
          setSelectedDot(null);
          if (onNavigateToFamilyDetail) {
            onNavigateToFamilyDetail(dot.houseNo, dot.familyName);
          }
        }}
      />
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: color.canvas,
  },
  tabBar: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    backgroundColor: color.surface,
    padding: 8,
    borderBottomWidth: 1,
    borderBottomColor: color.line,
    gap: 6,
  },
  tabBtn: {
    flex: 1,
    minWidth: 74,
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 8,
    paddingHorizontal: 6,
    borderRadius: radius.control,
    backgroundColor: color.canvas,
    borderWidth: 1,
    borderColor: color.line,
    gap: 4,
  },
  tabBtnActive: {
    backgroundColor: color.accentSoft,
    borderColor: color.accent,
  },
  tabText: {
    fontSize: 12,
    fontWeight: '600',
    color: color.muted,
    flexShrink: 1,
  },
  tabTextActive: {
    color: color.accentPressed,
    fontWeight: '700',
  },
  viewModeToggleRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    backgroundColor: color.surface,
    paddingHorizontal: space.md,
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: color.line,
    gap: 8,
  },
  viewModeBtn: {
    flex: 1,
    minWidth: 94,
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 8,
    paddingHorizontal: 8,
    borderRadius: radius.control,
    backgroundColor: color.canvas,
    borderWidth: 1,
    borderColor: color.line,
    gap: 6,
  },
  viewModeBtnActive: {
    backgroundColor: color.accentSoft,
    borderColor: color.accent,
  },
  viewModeBtnText: {
    fontSize: 12,
    fontWeight: '600',
    color: color.muted,
    flexShrink: 1,
  },
  viewModeBtnTextActive: {
    color: color.accentPressed,
    fontWeight: '700',
  },
  quickToast: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginHorizontal: space.md,
    marginTop: space.sm,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    borderRadius: radius.control,
    backgroundColor: color.greenSoft,
    borderWidth: 1,
    borderColor: color.greenLine,
  },
  quickToastText: {
    flex: 1,
    minWidth: 0,
    fontSize: 13,
    fontWeight: '700',
    color: color.greenText,
  },
  clearIconBtn: {
    minWidth: 36,
    minHeight: 36,
    alignItems: 'center',
    justifyContent: 'center',
  },
  suchiSummaryBox: {
    backgroundColor: color.surface,
    borderRadius: radius.card,
    padding: 14,
    marginTop: 12,
    borderWidth: 1,
    borderColor: color.line,
  },
  suchiSummaryTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: color.ink,
  },
  suchiSummaryHint: {
    fontSize: 12,
    color: color.muted,
    marginTop: 3,
  },
  scrollList: {
    padding: space.md,
    paddingBottom: 96,
  },
  filterPillsRow: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 12,
    flexWrap: 'wrap',
  },
  pillBtn: {
    minHeight: 40,
    justifyContent: 'center',
    paddingVertical: 6,
    paddingHorizontal: 12,
    borderRadius: radius.pill,
    backgroundColor: color.surface,
    borderWidth: 1,
    borderColor: color.line,
  },
  pillBtnActive: {
    backgroundColor: color.accent,
    borderColor: color.accent,
  },
  pillText: {
    fontSize: 12,
    fontWeight: '600',
    color: color.muted,
  },
  pillTextActive: {
    color: color.white,
    fontWeight: '700',
  },
  listHeaderRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    marginBottom: 10,
    marginTop: 4,
  },
  listHeaderTitle: {
    fontSize: 14,
    fontWeight: '800',
    color: color.ink,
  },
  listHeaderBadge: {
    fontSize: 11,
    fontWeight: '700',
    color: color.accentPressed,
    backgroundColor: color.accentSoft,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  cleanCard: {
    backgroundColor: color.surface,
    borderRadius: radius.card,
    padding: 14,
    marginBottom: 10,
    borderWidth: 1,
    borderColor: color.line,
  },
  cardHeader: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 8,
    marginBottom: 10,
  },
  avatarCircle: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: '#FEE2E2',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 10,
  },
  avatarText: {
    fontSize: 12,
    fontWeight: '800',
    color: '#DC2626',
  },
  cleanCardTitle: {
    fontSize: 15,
    fontWeight: '800',
    color: '#0F172A',
  },
  cleanCardAge: {
    fontSize: 13,
    fontWeight: '600',
    color: '#64748B',
  },
  cleanCardSub: {
    fontSize: 12,
    color: '#64748B',
    marginTop: 1,
  },
  hrpBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FEE2E2',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
  },
  hrpBadgeText: {
    fontSize: 11,
    fontWeight: '800',
    color: '#DC2626',
  },
  dueBadge: {
    backgroundColor: '#EFF6FF',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
  },
  dueBadgeText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#2563EB',
  },
  childAgeBadge: {
    backgroundColor: '#EFF6FF',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  childAgeBadgeText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#0284C7',
  },
  otherServiceBadge: {
    backgroundColor: '#ECFDF5',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  otherServiceBadgeText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#059669',
  },
  chipsRow: {
    flexDirection: 'row',
    gap: 6,
    marginBottom: 10,
  },
  infoChip: {
    backgroundColor: '#F1F5F9',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
  },
  infoChipText: {
    fontSize: 11,
    fontWeight: '600',
    color: '#475569',
  },
  vaccineDueNotice: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F0F9FF',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    marginBottom: 10,
    borderWidth: 1,
    borderColor: '#BAE6FD',
  },
  vaccineDueText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#0369A1',
    flex: 1,
  },
  openFormBtn: {
    minHeight: touch,
    backgroundColor: color.accent,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 10,
    borderRadius: radius.control,
    gap: 6,
  },
  openFormBtnText: {
    fontSize: 13,
    fontWeight: '700',
    color: color.white,
  },
  cardButtonRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  quickVaxBtn: {
    flex: 1,
    minWidth: 120,
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: color.greenSoft,
    borderWidth: 1,
    borderColor: color.greenLine,
    borderRadius: radius.control,
    paddingVertical: 9,
    paddingHorizontal: 8,
  },
  quickVaxText: {
    fontSize: 12,
    fontWeight: '700',
    color: color.greenText,
  },
  openFormBtnSmall: {
    flex: 1,
    minWidth: 120,
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: color.accent,
    borderRadius: radius.control,
    paddingVertical: 9,
    paddingHorizontal: 8,
  },
  senderDataCard: {
    backgroundColor: color.surface,
    borderRadius: radius.card,
    padding: 16,
    marginTop: 16,
    marginBottom: 20,
    borderWidth: 1,
    borderColor: color.line,
  },
  senderDataHeader: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 8,
    marginBottom: 12,
  },
  senderDataIconWrap: {
    width: 36,
    height: 36,
    borderRadius: 10,
    backgroundColor: color.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  senderDataTitle: {
    fontSize: 14,
    fontWeight: '800',
    color: color.ink,
  },
  senderDataSubtitle: {
    fontSize: 12,
    color: color.muted,
    marginTop: 1,
  },
  pendingBadge: {
    backgroundColor: color.amberSoft,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: color.amberLine,
  },
  pendingBadgeText: {
    fontSize: 11,
    fontWeight: '700',
    color: color.amberText,
  },
  senderMetricsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginBottom: 14,
  },
  senderMetricItem: {
    flex: 1,
    minWidth: 84,
    backgroundColor: color.canvas,
    borderRadius: radius.control,
    paddingVertical: 8,
    paddingHorizontal: 6,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: color.line,
  },
  senderMetricVal: {
    fontSize: 15,
    fontWeight: '800',
    color: color.ink,
    marginVertical: 2,
  },
  senderMetricLabel: {
    fontSize: 11,
    color: color.muted,
    fontWeight: '600',
    textAlign: 'center',
  },
  senderActionBtn: {
    minHeight: touch,
    backgroundColor: color.accent,
    borderRadius: radius.control,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 12,
    paddingHorizontal: 14,
  },
  senderActionBtnText: {
    fontSize: 13,
    fontWeight: '800',
    color: color.white,
  },
});
