/**
 * My Priorities (माझी प्राधान्ये) — Clean, visual-first ASHA home screen.
 *
 * - Categories: Urgent | Due | Upcoming | Routine
 * - Each priority card shows: Person/Family + Reason + Due/Urgency + 1 clear next action button
 *   opening the right modal (Vaccination / Maternal Care) or record directly.
 * - Optional House Grid & Building drill-down view.
 */
import React, { useEffect, useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import {
  AlertTriangle,
  ArrowRight,
  Baby,
  Building2,
  CalendarClock,
  CheckCircle2,
  Clock,
  HeartPulse,
  LayoutGrid,
  List,
  Route,
  Syringe,
} from 'lucide-react-native';
import { Broadcast } from '../api/broadcastApi';
import { BroadcastInbox } from '../components/BroadcastInbox';
import { BuildingDrillDown } from '../components/BuildingDrillDown';
import { ChildVaccinationModal } from '../components/ChildVaccinationModal';
import { DotGrid, HouseholdDot } from '../components/DotGrid';
import { PregnancyCareModal } from '../components/PregnancyCareModal';
import { SpeakButton } from '../components/SpeakButton';
import { MetricStrip, StackedBarChart } from '../components/VisualCharts';
import { VisitLogSheet, VisitLogTarget } from '../components/VisitLogSheet';
import { useLanguage } from '../context/LanguageContext';
import { useOfflineData } from '../context/OfflineDataContext';
import {
  PriorityProgramme,
  PriorityWorkItem,
} from '../services/clinicalPriority';
import { buildAllottedBuildings } from '../services/taskDeduplication';
import { ChildVaccinationRecord, FamilyMember } from '../types/storage';
import {
  Button,
  EmptyState,
  Screen,
  Segmented,
  SkeletonRows,
  StatusPill,
  Tone,
  color,
  radius,
  space,
  tabularNum,
  useTr,
} from '../ui';

interface TodayScreenProps {
  onOpenFamily: (houseNo: number, familyName: string) => void;
  onOpenMember: (member: FamilyMember, houseNo: number, familyName: string) => void;
  onOpenFollowUps: () => void;
}

type PrioFilter = 'all' | 'Urgent' | 'Due' | 'Upcoming' | 'Routine';
type CategoryLevel = 'Urgent' | 'Due' | 'Upcoming' | 'Routine';
const PRIORITY_PAGE_SIZE = 25;

export const TodayScreen: React.FC<TodayScreenProps> = ({
  onOpenFamily,
  onOpenMember,
  onOpenFollowUps,
}) => {
  const tr = useTr();
  const { language } = useLanguage();
  const {
    families,
    members,
    priorities,
    childVaccinations,
    visitLogs,
    isLoading,
  } = useOfflineData();

  const [view, setView] = useState<'priorities' | 'grid'>('priorities');
  const [prioFilter, setPrioFilter] = useState<PrioFilter>('all');
  const [visibleCount, setVisibleCount] = useState(PRIORITY_PAGE_SIZE);
  const [broadcasts, setBroadcasts] = useState<Broadcast[]>([]);
  const [visitTarget, setVisitTarget] = useState<VisitLogTarget | null>(null);
  const [vaxChildId, setVaxChildId] = useState<string | null>(null);
  const [pregCareMemberId, setPregCareMemberId] = useState<string | null>(null);

  useEffect(() => {
    setVisibleCount(PRIORITY_PAGE_SIZE);
  }, [prioFilter, view]);

  const getLevel = (item: PriorityWorkItem): CategoryLevel => {
    const raw = item.priorityLevel as string;
    if (raw === 'Urgent' || raw === 'Due' || raw === 'Upcoming' || raw === 'Routine') {
      return raw;
    }
    return 'Routine';
  };

  const counts = useMemo(
    () => ({
      urgent: priorities.filter((p) => getLevel(p) === 'Urgent').length,
      due: priorities.filter((p) => getLevel(p) === 'Due').length,
      upcoming: priorities.filter((p) => getLevel(p) === 'Upcoming').length,
      routine: priorities.filter((p) => getLevel(p) === 'Routine').length,
    }),
    [priorities]
  );

  const visiblePriorities = useMemo(() => {
    if (prioFilter === 'all') return priorities;
    return priorities.filter((p) => getLevel(p) === prioFilter);
  }, [priorities, prioFilter]);

  const activeVaxRecord = useMemo<ChildVaccinationRecord | null>(() => {
    if (!vaxChildId) return null;
    const m = members.find((x) => x.id === vaxChildId);
    if (!m) return null;
    const fam = families.find((f) => f.id === m.familyUnitId);
    return (
      childVaccinations.find((c) => c.childMemberId === m.id) ||
      childVaccinations.find((c) => c.childName.toLowerCase() === m.name.toLowerCase()) || {
        id: `vax-${m.id}`,
        familyUnitId: m.familyUnitId,
        childMemberId: m.id,
        childName: m.name,
        fatherName: m.fatherOrHusbandName || fam?.headName || '—',
        gender: m.gender || 'Other',
        dob: m.dob || '—',
        ageMonths: m.age != null ? m.age * 12 : 0,
        phone: m.phone || fam?.primaryPhone,
        vaccines: {},
        updatedAt: new Date().toISOString(),
      }
    );
  }, [vaxChildId, members, childVaccinations, families]);

  const activePregCareMember = useMemo<FamilyMember | null>(() => {
    if (!pregCareMemberId) return null;
    return members.find((x) => x.id === pregCareMemberId) || null;
  }, [pregCareMemberId, members]);

  const dots: HouseholdDot[] = useMemo(
    () =>
      families.map((f, idx) => ({
        id: idx + 1,
        houseNo: Number(f.houseNumber) || f.sequentialNumber,
        familyName: f.headName,
        totalMembers: f.totalMembers || 0,
        lastVisited: f.lastVisitedAt || '',
        nextVisit: f.nextVisitDate || '',
        buildingName: f.buildingName,
        wing: f.wing,
        floor: f.floor,
        flatUnitNumber: f.flatUnitNumber,
        villageName: f.areaName || f.villageName,
        familyUnitId: f.id,
        status:
          f.status === 'visited'
            ? 'visited'
            : f.status === '7days'
            ? '7days'
            : f.status === '15days'
            ? '15days'
            : f.status === '30days'
            ? '30days'
            : 'noData',
      })),
    [families]
  );

  const buildingsList = useMemo(
    () => buildAllottedBuildings(families, members, visitLogs, broadcasts),
    [families, members, visitLogs, broadcasts]
  );

  const openPriorityAction = (item: PriorityWorkItem) => {
    const fam = families.find((f) => f.id === item.familyUnitId);
    const houseNo = fam ? Number(fam.houseNumber) || fam.sequentialNumber : Number(item.houseNumber) || 1;
    const famName = fam?.headName || item.familyHeadName;

    if (item.openTarget === 'followup') {
      onOpenFollowUps();
      return;
    }
    if (item.openTarget === 'childVax' && item.memberId) {
      const m = members.find((x) => x.id === item.memberId);
      if (m) {
        setVaxChildId(m.id);
        return;
      }
    }
    if (item.openTarget === 'pregnancy' && item.memberId) {
      const m = members.find((x) => x.id === item.memberId);
      if (m) {
        setPregCareMemberId(m.id);
        return;
      }
    }
    if (item.memberId) {
      const m = members.find((x) => x.id === item.memberId);
      if (m) {
        onOpenMember(m, houseNo, famName);
        return;
      }
    }
    onOpenFamily(houseNo, famName);
  };

  const openPersonRecord = (item: PriorityWorkItem) => {
    const fam = families.find((f) => f.id === item.familyUnitId);
    const houseNo = fam ? Number(fam.houseNumber) || fam.sequentialNumber : Number(item.houseNumber) || 1;
    const famName = fam?.headName || item.familyHeadName;
    if (item.memberId) {
      const m = members.find((x) => x.id === item.memberId);
      if (m) {
        onOpenMember(m, houseNo, famName);
        return;
      }
    }
    onOpenFamily(houseNo, famName);
  };

  const priorityMeta = (level: CategoryLevel): { tone: Tone; icon: any; label: string } => {
    if (level === 'Urgent') return { tone: 'red', icon: AlertTriangle, label: tr('Urgent', 'तातडीचे') };
    if (level === 'Due') return { tone: 'amber', icon: CalendarClock, label: tr('Due', 'देय') };
    if (level === 'Upcoming') return { tone: 'info', icon: CalendarClock, label: tr('Upcoming', 'पुढील') };
    return { tone: 'neutral', icon: Clock, label: tr('Routine', 'नियमित') };
  };

  const programmeLabel = (prog: PriorityProgramme) => {
    switch (prog) {
      case 'Pregnancy Care':
        return { icon: Baby, label: tr('Pregnancy', 'गरोदर') };
      case 'Postnatal Care':
        return { icon: Baby, label: tr('Postnatal', 'प्रसूतीपश्चात') };
      case 'Child Immunisation':
        return { icon: Syringe, label: tr('Vaccine', 'लसीकरण') };
      case 'Referral Follow-up':
        return { icon: Route, label: tr('Referral', 'संदर्भ') };
      case 'Chronic / NCD':
        return { icon: HeartPulse, label: tr('Health Check', 'तपासणी') };
      default:
        return { icon: Building2, label: tr('Visit', 'भेट') };
    }
  };

  const actionButtonLabel = (item: PriorityWorkItem): string => {
    switch (item.openTarget) {
      case 'childVax':
        return tr('Open Vaccine Card', 'लसीकरण कार्ड उघडा');
      case 'pregnancy':
        return tr('Open Pregnancy Care', 'गर्भधारणा कार्ड उघडा');
      case 'followup':
        return tr('Open Follow-up', 'पाठपुरावा पहा');
      default:
        return tr('Open Family', 'कुटुंब उघडा');
    }
  };

  return (
    <View style={styles.container}>
      <Screen>
        <View style={styles.topHeader}>
          <View style={styles.titleRow}>
            <Text style={styles.pageTitle}>{tr('My Priorities', 'माझी प्राधान्ये')}</Text>
            <StatusPill
              tone="accent"
              label={`${priorities.length} ${tr('Total', 'एकूण')}`}
            />
          </View>
          <SpeakButton
            id="my-priorities-summary"
            text={
              language === 'mr'
                ? `माझी प्राधान्ये. तातडीचे ${counts.urgent}, देय ${counts.due}, पुढील ${counts.upcoming}, नियमित ${counts.routine}.`
                : `My priorities. ${counts.urgent} urgent, ${counts.due} due, ${counts.upcoming} upcoming, ${counts.routine} routine.`
            }
          />
        </View>

        <MetricStrip
          items={[
            {
              key: 'Urgent',
              value: counts.urgent,
              label: tr('Urgent', 'तातडीचे'),
              icon: AlertTriangle,
              tone: 'red',
              active: prioFilter === 'Urgent',
              onPress: () => setPrioFilter(prioFilter === 'Urgent' ? 'all' : 'Urgent'),
            },
            {
              key: 'Due',
              value: counts.due,
              label: tr('Due', 'देय'),
              icon: CalendarClock,
              tone: 'amber',
              active: prioFilter === 'Due',
              onPress: () => setPrioFilter(prioFilter === 'Due' ? 'all' : 'Due'),
            },
            {
              key: 'Upcoming',
              value: counts.upcoming,
              label: tr('Upcoming', 'पुढील'),
              icon: CalendarClock,
              tone: 'info',
              active: prioFilter === 'Upcoming',
              onPress: () => setPrioFilter(prioFilter === 'Upcoming' ? 'all' : 'Upcoming'),
            },
            {
              key: 'Routine',
              value: counts.routine,
              label: tr('Routine', 'नियमित'),
              icon: Clock,
              tone: 'neutral',
              active: prioFilter === 'Routine',
              onPress: () => setPrioFilter(prioFilter === 'Routine' ? 'all' : 'Routine'),
            },
          ]}
        />

        <StackedBarChart
          title={tr('Health Priority Mix', 'आरोग्य प्राधान्य विभाग')}
          totalLabel={prioFilter === 'all' ? `${priorities.length}` : `${visiblePriorities.length}/${priorities.length}`}
          segments={[
            { key: 'u', label: tr('Urgent', 'तातडीचे'), value: counts.urgent, tone: 'red', onPress: () => setPrioFilter(prioFilter === 'Urgent' ? 'all' : 'Urgent') },
            { key: 'd', label: tr('Due', 'देय'), value: counts.due, tone: 'amber', onPress: () => setPrioFilter(prioFilter === 'Due' ? 'all' : 'Due') },
            { key: 'up', label: tr('Upcoming', 'पुढील'), value: counts.upcoming, tone: 'info', onPress: () => setPrioFilter(prioFilter === 'Upcoming' ? 'all' : 'Upcoming') },
            { key: 'r', label: tr('Routine', 'नियमित'), value: counts.routine, tone: 'neutral', onPress: () => setPrioFilter(prioFilter === 'Routine' ? 'all' : 'Routine') },
          ]}
        />

        <Segmented
          value={view}
          onChange={setView}
          options={[
            { key: 'priorities', label: `${tr('List', 'यादी')} (${visiblePriorities.length})`, icon: List },
            { key: 'grid', label: `${tr('Grid', 'ग्रिड')} (${families.length})`, icon: LayoutGrid },
          ]}
        />

        <BroadcastInbox onLoaded={setBroadcasts} />

        {view === 'priorities' ? (
          <>
            {isLoading && families.length === 0 ? (
              <SkeletonRows count={4} />
            ) : visiblePriorities.length === 0 ? (
              <EmptyState
                icon={CheckCircle2}
                tone="green"
                title={
                  prioFilter === 'all'
                    ? tr('All clear', 'सर्व पूर्ण')
                    : tr('No items in this category', 'या विभागात कामे नाहीत')
                }
                action={
                  prioFilter !== 'all' ? (
                    <Button
                      label={tr('Show All', 'सर्व पहा')}
                      variant="secondary"
                      full={false}
                      onPress={() => setPrioFilter('all')}
                    />
                  ) : undefined
                }
              />
            ) : (
              <>
                {visiblePriorities.slice(0, visibleCount).map((item) => {
                  const level = getLevel(item);
                  const pm = priorityMeta(level);
                  const prog = programmeLabel(item.programme);
                  const PrioIcon = pm.icon;
                  const ProgIcon = prog.icon;
                  const dueLabel =
                    item.daysDelta > 0
                      ? tr(`${item.daysDelta}d overdue`, `${item.daysDelta} दि. उशीर`)
                      : item.daysDelta === 0 && item.dueDateIso
                      ? tr('Due today', 'आज देय')
                      : item.dueDateIso || '';

                  const spokenText =
                    language === 'mr'
                      ? `${pm.label}. ${item.beneficiaryName}. ${prog.label}. ${item.reasonMr}. ${item.requiredActionMr}`
                      : `${pm.label}. ${item.beneficiaryName}. ${prog.label}. ${item.reasonEn}. ${item.requiredActionEn}`;

                  return (
                    <View key={item.id} style={styles.prioCard}>
                      <Pressable
                        onPress={() => openPersonRecord(item)}
                        accessibilityRole="button"
                        accessibilityLabel={`${pm.label}: ${item.beneficiaryName}`}
                        style={({ pressed }) => [styles.cardBodyPress, pressed && styles.pressed]}
                      >
                        <View style={styles.cardTopRow}>
                          <View style={styles.cardBadges}>
                            <StatusPill tone={pm.tone} icon={PrioIcon} label={pm.label} />
                            <StatusPill tone="accent" icon={ProgIcon} label={prog.label} />
                          </View>
                          <View style={styles.cardRightMeta}>
                            {dueLabel ? (
                              <Text
                                style={[
                                  styles.dueNum,
                                  tabularNum,
                                  item.daysDelta > 0 && { color: color.redText },
                                ]}
                              >
                                {dueLabel}
                              </Text>
                            ) : null}
                            <SpeakButton id={`prio-${item.id}`} text={spokenText} />
                          </View>
                        </View>

                        <View style={styles.personBlock}>
                          <Text style={styles.beneficiary} numberOfLines={2}>
                            {item.beneficiaryName}
                          </Text>
                          <Text style={styles.locText} numberOfLines={2}>
                            {[
                              item.familyHeadName && item.familyHeadName !== item.beneficiaryName
                                ? `${tr('Family', 'कुटुंब')}: ${item.familyHeadName}`
                                : null,
                              item.buildingLabel !== '—' ? item.buildingLabel : `#${item.houseNumber}`,
                              item.areaLabel !== '—' ? item.areaLabel : null,
                            ]
                              .filter(Boolean)
                              .join(' · ')}
                          </Text>
                        </View>

                        <Text style={styles.reasonText} numberOfLines={3}>
                          {tr(item.reasonEn, item.reasonMr)}
                        </Text>
                      </Pressable>

                      <Button
                        label={actionButtonLabel(item)}
                        icon={ArrowRight}
                        variant={level === 'Urgent' ? 'primary' : 'secondary'}
                        onPress={() => openPriorityAction(item)}
                      />
                    </View>
                  );
                })}
                {visiblePriorities.length > visibleCount ? (
                  <Button
                    label={tr(
                      `Show more (${visibleCount} of ${visiblePriorities.length})`,
                      `आणखी पहा (${visibleCount} / ${visiblePriorities.length})`
                    )}
                    variant="secondary"
                    onPress={() => setVisibleCount((c) => c + PRIORITY_PAGE_SIZE)}
                  />
                ) : null}
              </>
            )}
          </>
        ) : (
          <View style={styles.gridWrap}>
            {buildingsList.length > 0 ? (
              <BuildingDrillDown
                buildings={buildingsList}
                onOpenFamily={(houseNo, headName) =>
                  onOpenFamily(Number(houseNo) || 1, headName)
                }
                onLogFlatVisit={(flat, broadcastId) =>
                  setVisitTarget({
                    familyUnitId: flat.family.id,
                    broadcastId,
                    title: flat.family.headName,
                    buildingName: flat.family.buildingName,
                    wing: flat.family.wing,
                    floor: flat.family.floor,
                    flatUnitNumber: flat.family.flatUnitNumber,
                  })
                }
              />
            ) : null}

            <DotGrid
              dots={dots}
              onDotPress={(d) => onOpenFamily(d.houseNo, d.familyName)}
            />
          </View>
        )}
      </Screen>

      <VisitLogSheet target={visitTarget} onClose={() => setVisitTarget(null)} />
      <ChildVaccinationModal
        visible={!!activeVaxRecord}
        childRecord={activeVaxRecord}
        onClose={() => setVaxChildId(null)}
      />
      <PregnancyCareModal
        visible={!!activePregCareMember}
        member={activePregCareMember}
        onClose={() => setPregCareMemberId(null)}
      />
    </View>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: color.canvas },
  topHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.sm,
  },
  titleRow: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: space.sm,
  },
  pageTitle: { fontSize: 20, fontWeight: '800', color: color.ink, lineHeight: 28 },
  prioCard: {
    backgroundColor: color.surface,
    borderRadius: radius.card,
    borderWidth: 1,
    borderColor: color.line,
    padding: space.md,
    gap: space.sm,
  },
  cardBodyPress: { gap: space.sm },
  pressed: { opacity: 0.85 },
  cardTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 6,
  },
  cardBadges: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
    flex: 1,
    minWidth: 0,
  },
  cardRightMeta: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexShrink: 0,
  },
  dueNum: { fontSize: 12, fontWeight: '700', color: color.muted },
  personBlock: { gap: 2 },
  beneficiary: { fontSize: 17, fontWeight: '700', color: color.ink, lineHeight: 24 },
  locText: { fontSize: 13, color: color.muted, fontWeight: '500', lineHeight: 18 },
  reasonText: { fontSize: 14, color: color.text, lineHeight: 20 },
  gridWrap: { gap: space.md },
});
