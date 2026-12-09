import React, { useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  ScrollView,
} from 'react-native';
import { DotGrid, HouseholdDot } from '../components/DotGrid';
import { FamilyBottomSheet } from '../components/FamilyBottomSheet';
import { QrCode, X, Filter } from 'lucide-react-native';
import { useOfflineData } from '../context/OfflineDataContext';
import { useLanguage } from '../context/LanguageContext';
import { VoiceGuideBanner } from '../components/VoiceGuideBanner';
import { calculatePregnancyMetrics } from '../services/maternalMath';
import { color, radius, space, touch, useTr } from '../ui';

interface GridScreenProps {
  onNavigateToFamilyDetail: (houseNo: number, familyName: string) => void;
  onNavigateToSync: () => void;
}

type MainCategory = 'All' | 'Pregnancy' | 'Disease' | 'Child';

export const GridScreen: React.FC<GridScreenProps> = ({
  onNavigateToFamilyDetail,
  onNavigateToSync,
}) => {
  const { families, members, surveys } = useOfflineData();
  const { t } = useLanguage();
  const tr = useTr();

  const [activeCategory, setActiveCategory] = useState<MainCategory>('All');
  const [selectedSubFilter, setSelectedSubFilter] = useState<string | null>(null);
  const [selectedDot, setSelectedDot] = useState<HouseholdDot | null>(null);

  // Sub-filter options per category
  const subFilterOptions: Record<MainCategory, { key: string; labelEn: string; labelMr: string }[]> = {
    All: [
      { key: 'all', labelEn: 'All', labelMr: 'सर्व' },
      { key: 'due7', labelEn: 'Urgent (7d)', labelMr: 'तातडीचे (७ दि)' },
      { key: 'due15', labelEn: 'Due (15d)', labelMr: 'देय (१५ दि)' },
      { key: 'due30', labelEn: 'Routine (30d)', labelMr: 'नियमित (३० दि)' },
    ],
    Pregnancy: [
      { key: 'all_preg', labelEn: 'All Pregnant', labelMr: 'सर्व गरोदर' },
      { key: 'anc1', labelEn: '1st Trimester (ANC 1)', labelMr: 'पहिली तिमाही (ANC 1)' },
      { key: 'anc2', labelEn: '2nd Trimester (ANC 2)', labelMr: 'दुसरी तिमाही (ANC 2)' },
      { key: 'hrp', labelEn: 'High Risk (HRP)', labelMr: 'उच्च जोखीम (HRP)' },
      { key: 'due_delivery', labelEn: 'Delivery Due Soon', labelMr: 'प्रसूती जवळ' },
    ],
    Disease: [
      { key: 'all_ncd', labelEn: 'All NCD', labelMr: 'सर्व NCD' },
      { key: 'htn', labelEn: 'Hypertension (BP)', labelMr: 'उच्च रक्तदाब (BP)' },
      { key: 'diabetes', labelEn: 'Diabetes (Sugar)', labelMr: 'मधुमेह (Sugar)' },
      { key: 'oral_cancer', labelEn: 'Oral Cancer', labelMr: 'तोंडाचा कर्करोग' },
      { key: 'breast_cancer', labelEn: 'Breast Cancer', labelMr: 'स्तनाचा कर्करोग' },
      { key: 'cervical_cancer', labelEn: 'Cervical Cancer', labelMr: 'गर्भाशय मुख कर्करोग' },
    ],
    Child: [
      { key: 'all_child', labelEn: 'All Children', labelMr: 'सर्व बालके' },
      { key: 'infants', labelEn: '0-1 Year Infants', labelMr: '0-1 वर्षे बालके' },
      { key: 'vax_due', labelEn: 'Vaccine Due', labelMr: 'लस देय' },
      { key: 'vax_done', labelEn: 'Fully Immunised', labelMr: 'पूर्ण लसीकरण' },
    ],
  };

  const handleMainTabPress = (tab: MainCategory) => {
    setActiveCategory(tab);
    setSelectedSubFilter(null); // Reset sub-filter when switching tabs
  };

  const handleSelectSubFilter = (key: string) => {
    if (selectedSubFilter === key) {
      setSelectedSubFilter(null);
    } else {
      setSelectedSubFilter(key);
    }
  };

  // Check if a family matches the active category & sub-filter
  const checkFamilyMatch = (fam: any): boolean => {
    if (activeCategory === 'All') {
      if (!selectedSubFilter || selectedSubFilter === 'all') return true;
      if (selectedSubFilter === 'due7') return fam.status === '7days';
      if (selectedSubFilter === 'due15') return fam.status === '15days';
      if (selectedSubFilter === 'due30') return fam.status === '30days';
      return true;
    }

    if (activeCategory === 'Pregnancy') {
      if (!fam.hasPregnancy) return false;
      if (!selectedSubFilter || selectedSubFilter === 'all_preg') return true;

      const famMembers = members.filter((m) => m.familyUnitId === fam.id);
      if (selectedSubFilter === 'hrp') {
        return famMembers.some((m) => m.isPregnant && m.isHrp);
      }
      if (selectedSubFilter === 'anc1') {
        const famSurveys = surveys.filter((s) => s.familyUnitId === fam.id && s.categoryCode === 'PREGNANCY');
        return famSurveys.some((s) => s.answers?.ancVisitNumber === 'ANC 1' || s.answers?.trimester === '1st Trimester');
      }
      if (selectedSubFilter === 'anc2') {
        const famSurveys = surveys.filter((s) => s.familyUnitId === fam.id && s.categoryCode === 'PREGNANCY');
        return famSurveys.some((s) => s.answers?.ancVisitNumber === 'ANC 2' || s.answers?.trimester === '2nd Trimester');
      }
      if (selectedSubFilter === 'due_delivery') {
        return famMembers.some(
          (m) =>
            m.isPregnant &&
            calculatePregnancyMetrics({
              lmpDate: m.lmpDate,
              expectedDeliveryDate: m.expectedDeliveryDate,
              isHrp: m.isHrp,
              hb: m.pregnancyCare?.hb,
              bp: m.pregnancyCare?.bp,
              age: m.age,
            }).isDeliveryNear
        );
      }
      return true;
    }

    if (activeCategory === 'Disease') {
      if (!fam.hasDisease) return false;
      if (!selectedSubFilter || selectedSubFilter === 'all_ncd') return true;

      const famMembers = members.filter((m) => m.familyUnitId === fam.id);
      if (selectedSubFilter === 'htn') {
        return famMembers.some((m) => m.hasChronicCondition && (m.chronicConditionType?.toLowerCase().includes('hyper') || m.ncdDiagnosis === 'Hypertension'));
      }
      if (selectedSubFilter === 'diabetes') {
        return famMembers.some((m) => m.hasChronicCondition && (m.chronicConditionType?.toLowerCase().includes('diabet') || m.ncdDiagnosis === 'Diabetes'));
      }
      if (selectedSubFilter === 'oral_cancer') {
        return famMembers.some((m) => m.ncdDiagnosis === 'Oral Cancer' || m.chronicConditionType?.toLowerCase().includes('oral'));
      }
      if (selectedSubFilter === 'breast_cancer') {
        return famMembers.some((m) => m.ncdDiagnosis === 'Breast Cancer' || m.chronicConditionType?.toLowerCase().includes('breast'));
      }
      if (selectedSubFilter === 'cervical_cancer') {
        return famMembers.some((m) => m.ncdDiagnosis === 'Cervical Cancer' || m.chronicConditionType?.toLowerCase().includes('cervic'));
      }
      return true;
    }

    if (activeCategory === 'Child') {
      if (!fam.hasChild) return false;
      if (!selectedSubFilter || selectedSubFilter === 'all_child') return true;

      const famMembers = members.filter((m) => m.familyUnitId === fam.id);
      if (selectedSubFilter === 'infants') {
        return famMembers.some((m) => m.isChild && m.age != null && m.age <= 1);
      }
      if (selectedSubFilter === 'vax_due') {
        return fam.status === '7days' || fam.status === '15days';
      }
      if (selectedSubFilter === 'vax_done') {
        return fam.status === 'visited';
      }
      return true;
    }

    return true;
  };

  // Map all households to interactive hierarchical heatmap dots (no fixed 24-house cap)
  const gridDots: HouseholdDot[] = families
    .filter((fam) => {
      const num = Number(fam.houseNumber) || fam.sequentialNumber;
      return num >= 1;
    })
    .sort((a, b) => (Number(a.houseNumber) || a.sequentialNumber) - (Number(b.houseNumber) || b.sequentialNumber))
    .map((fam) => {
      const isMatch = checkFamilyMatch(fam);
      const dotStatus = isMatch ? fam.status : 'noData';
      const famMembers = members.filter((m) => m.familyUnitId === fam.id);

      return {
        id: fam.sequentialNumber,
        houseNo: Number(fam.houseNumber),
        familyName: fam.headName,
        totalMembers: famMembers.length || fam.totalMembers,
        lastVisited: fam.lastVisitedAt || t('noData'),
        nextVisit: fam.nextVisitDate,
        status: dotStatus,
        sectionData: {
          pregnancy: fam.hasPregnancy,
          disease: fam.hasDisease,
          child: fam.hasChild,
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

  const matchingCount = gridDots.filter((d) => d.status !== 'noData').length;
  const currentSubOptions = subFilterOptions[activeCategory] || [];
  const activeSubOption = currentSubOptions.find((o) => o.key === selectedSubFilter);

  return (
    <View style={styles.container}>
      <ScrollView contentContainerStyle={styles.scrollContent}>
        {/* Offline Audio Guidance Banner */}
        <VoiceGuideBanner
          sectionTitle={tr('ASHA 3x8 Family Grid (24 Houses)', 'आशा 3x8 कुटुंब ग्रिड (24 घरे)')}
          guideTextMr="येथे तुमच्या क्षेत्रातील २४ घरांचा ३x८ ग्रिड आहे. वरील श्रेणी निवडा आणि लगेच फिल्टर करा."
          guideTextEn="Here is the 3x8 grid of 24 village households. Tap categories above and choose sub-filters to filter directly."
        />

        {/* 1. Top Primary Category Tabs (All / Pregnancy / Disease / Child) */}
        <View style={styles.mainTabRow}>
          {(['All', 'Pregnancy', 'Disease', 'Child'] as const).map((tab) => {
            const isActive = activeCategory === tab;
            return (
              <TouchableOpacity
                key={tab}
                style={[styles.mainTabBtn, isActive && styles.mainTabBtnActive]}
                onPress={() => handleMainTabPress(tab)}
                activeOpacity={0.8}
              >
                <Text style={[styles.mainTabText, isActive && styles.mainTabTextActive]}>
                  {tab === 'All'
                    ? tr('All', 'सर्व')
                    : tab === 'Pregnancy'
                    ? tr('Pregnancy (ANC)', 'गर्भधारणा (ANC)')
                    : tab === 'Disease'
                    ? tr('Disease screening (NCD)', 'आजार तपासणी (NCD)')
                    : tr('Child health', 'बाल आरोग्य')}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>

        {/* 2. Sub-Filter Bar directly below categories (In-Place UX, No page jump) */}
        <View style={styles.subFilterSection}>
          <View style={styles.subFilterHeader}>
            <Filter size={13} color={color.accent} style={{ marginRight: 5 }} />
            <Text style={styles.subFilterTitle}>
              {activeCategory === 'All'
                ? tr('Priority filter:', 'प्राधान्य फिल्टर:')
                : activeCategory === 'Pregnancy'
                ? tr('Maternal health sub-filter:', 'मातृ आरोग्य उप-फिल्टर:')
                : activeCategory === 'Disease'
                ? tr('Disease type sub-filter:', 'आजार प्रकार उप-फिल्टर:')
                : tr('Child health sub-filter:', 'बाल आरोग्य उप-फिल्टर:')}
            </Text>
          </View>

          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.subScrollRow}>
            {currentSubOptions.map((opt) => {
              const isSelected = selectedSubFilter === opt.key;
              return (
                <TouchableOpacity
                  key={opt.key}
                  style={[styles.subPill, isSelected && styles.subPillSelected]}
                  onPress={() => handleSelectSubFilter(opt.key)}
                  activeOpacity={0.75}
                >
                  <Text style={[styles.subPillText, isSelected && styles.subPillTextSelected]}>
                    {tr(opt.labelEn, opt.labelMr)}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </ScrollView>

          {/* Active Filter Dismissible Badge */}
          {selectedSubFilter && activeSubOption && (
            <View style={styles.activeFilterChipRow}>
              <View style={styles.activeFilterBadge}>
                <Text style={styles.activeFilterText}>
                  {tr('Active:', 'सक्रिय:')} {tr(activeSubOption.labelEn, activeSubOption.labelMr)}
                </Text>
                <TouchableOpacity
                  onPress={() => setSelectedSubFilter(null)}
                  style={styles.clearFilterBtn}
                  activeOpacity={0.7}
                >
                  <X size={13} color="#FFFFFF" />
                </TouchableOpacity>
              </View>
              <Text style={styles.matchCountText}>
                {matchingCount} {tr(matchingCount === 1 ? 'house matches' : 'houses match', matchingCount === 1 ? 'घर जुळते' : 'घरे जुळतात')}
              </Text>
            </View>
          )}
        </View>

        {/* 3. 3x8 Household Matrix Grid */}
        <View style={styles.cardWrapper}>
          <DotGrid
            dots={gridDots}
            onDotPress={(dot) => setSelectedDot(dot)}
            selectedDotId={selectedDot?.id || (gridDots.length > 0 ? gridDots[0].id : 1)}
            onViewFamilyDetail={(dot) => {
              if (onNavigateToFamilyDetail) {
                onNavigateToFamilyDetail(dot.houseNo, dot.familyName);
              }
            }}
          />
        </View>



        {/* 5. Direct QR Scanning / ANM Sync CTA */}
        <TouchableOpacity
          style={styles.sendDataButton}
          onPress={onNavigateToSync}
          activeOpacity={0.85}
        >
          <QrCode size={20} color="#FFFFFF" style={{ marginRight: 8 }} />
          <Text style={styles.sendDataText}>{tr('Direct QR Scan / Send Data to ANM', 'थेट QR स्कॅन / एएनएमला डेटा पाठवा')}</Text>
        </TouchableOpacity>
      </ScrollView>

      {/* Slide-Up Bottom Sheet on Dot Tap */}
      <FamilyBottomSheet
        dot={selectedDot}
        onClose={() => setSelectedDot(null)}
        onViewMembers={(dot) => {
          setSelectedDot(null);
          onNavigateToFamilyDetail(dot.houseNo, dot.familyName);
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
  scrollContent: {
    padding: space.md,
    paddingBottom: 96,
  },
  mainTabRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    backgroundColor: color.surface,
    borderRadius: radius.control,
    padding: 4,
    gap: 4,
    marginBottom: 8,
    borderWidth: 1,
    borderColor: color.line,
  },
  mainTabBtn: {
    flex: 1,
    minWidth: 74,
    minHeight: 44,
    justifyContent: 'center',
    paddingVertical: 8,
    paddingHorizontal: 6,
    alignItems: 'center',
    borderRadius: 8,
  },
  mainTabBtnActive: {
    backgroundColor: color.accent,
  },
  mainTabText: {
    fontSize: 12,
    fontWeight: '700',
    color: color.muted,
    textAlign: 'center',
  },
  mainTabTextActive: {
    color: color.white,
  },
  subFilterSection: {
    backgroundColor: color.surface,
    borderRadius: radius.control,
    padding: 10,
    marginBottom: 12,
    borderWidth: 1,
    borderColor: color.line,
  },
  subFilterHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 6,
  },
  subFilterTitle: {
    fontSize: 12,
    fontWeight: '700',
    color: color.accent,
  },
  subScrollRow: {
    flexDirection: 'row',
  },
  subPill: {
    minHeight: 40,
    justifyContent: 'center',
    backgroundColor: color.canvasAlt,
    borderRadius: radius.pill,
    paddingHorizontal: 12,
    paddingVertical: 6,
    marginRight: 8,
    borderWidth: 1,
    borderColor: color.line,
  },
  subPillSelected: {
    backgroundColor: color.accentSoft,
    borderColor: color.accent,
  },
  subPillText: {
    fontSize: 12,
    fontWeight: '600',
    color: color.muted,
  },
  subPillTextSelected: {
    color: color.accentPressed,
    fontWeight: '700',
  },
  activeFilterChipRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    marginTop: 8,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: color.line,
  },
  activeFilterBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: color.accent,
    borderRadius: radius.pill,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  activeFilterText: {
    fontSize: 12,
    fontWeight: '700',
    color: color.white,
    marginRight: 6,
  },
  clearFilterBtn: {
    minWidth: 28,
    minHeight: 28,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 14,
    backgroundColor: 'rgba(255,255,255,0.25)',
  },
  matchCountText: {
    fontSize: 12,
    color: color.muted,
    fontWeight: '600',
  },
  cardWrapper: {
    backgroundColor: color.surface,
    borderRadius: radius.card,
    padding: 10,
    borderWidth: 1,
    borderColor: color.line,
    marginBottom: 12,
  },
  legendContainer: {
    backgroundColor: color.surface,
    borderRadius: radius.control,
    padding: 12,
    borderWidth: 1,
    borderColor: color.line,
    marginBottom: 12,
  },
  legendTitle: {
    fontSize: 12,
    fontWeight: '700',
    color: color.ink,
    marginBottom: 8,
  },
  legendRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    justifyContent: 'space-between',
  },
  legendItem: {
    flexDirection: 'row',
    alignItems: 'center',
    minWidth: 130,
    flex: 1,
  },
  legendBox: {
    width: 14,
    height: 14,
    borderRadius: 3,
    marginRight: 8,
  },
  legendText: {
    fontSize: 12,
    color: color.muted,
    fontWeight: '500',
    flexShrink: 1,
  },
  sendDataButton: {
    minHeight: touch,
    backgroundColor: color.accent,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 14,
    borderRadius: radius.control,
  },
  sendDataText: {
    color: color.white,
    fontSize: 14,
    fontWeight: '700',
  },
});
