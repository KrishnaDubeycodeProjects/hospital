/**
 * My Priorities (माझी प्राधान्ये) — Visual-first, ultra-scannable ASHA home screen.
 *
 * - Stacked ratio bar + clickable numeric KPI strip (Urgent | Due | Routine)
 * - Clean priority cards (80% visual / 20% essential text) with SpeakButton
 * - Optional House Grid & Building drill-down view
 */
import React, { useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import {
  AlertTriangle,
  Baby,
  Building2,
  CalendarClock,
  CheckCircle2,
  ChevronRight,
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
import { DotGrid, HouseholdDot } from '../components/DotGrid';
import { SpeakButton } from '../components/SpeakButton';
import { MetricStrip, StackedBarChart } from '../components/VisualCharts';
import { VisitLogSheet, VisitLogTarget } from '../components/VisitLogSheet';
import { useLanguage } from '../context/LanguageContext';
import { useOfflineData } from '../context/OfflineDataContext';
import {
  computeMyPriorities,
  HealthcarePriorityLevel,
  PriorityProgramme,
  PriorityWorkItem,
} from '../services/clinicalPriority';
import { buildAllottedBuildings } from '../services/taskDeduplication';
import { FamilyMember } from '../types/storage';
import {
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

type PrioFilter = 'all' | 'Urgent' | 'Due' | 'Routine';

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
    followUps,
    childVaccinations,
    visitLogs,
    isLoading,
  } = useOfflineData();

  const [view, setView] = useState<'priorities' | 'grid'>('priorities');
  const [prioFilter, setPrioFilter] = useState<PrioFilter>('all');
  const [broadcasts, setBroadcasts] = useState<Broadcast[]>([]);
  const [visitTarget, setVisitTarget] = useState<VisitLogTarget | null>(null);

  const priorities = useMemo(
    () => computeMyPriorities({ families, members, followUps, childVaccinations, visitLogs }),
    [families, members, followUps, childVaccinations, visitLogs]
  );

  const counts = useMemo(
    () => ({
      urgent: priorities.filter((p) => p.priorityLevel === 'Urgent').length,
      due: priorities.filter((p) => p.priorityLevel === 'Due').length,
      routine: priorities.filter((p) => p.priorityLevel === 'Routine').length,
    }),
    [priorities]
  );

  const visiblePriorities = useMemo(() => {
    if (prioFilter === 'all') return priorities;
    return priorities.filter((p) => p.priorityLevel === prioFilter);
  }, [priorities, prioFilter]);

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

  const openPriorityTarget = (item: PriorityWorkItem) => {
    const fam = families.find((f) => f.id === item.familyUnitId);
    const houseNo = fam ? Number(fam.houseNumber) || fam.sequentialNumber : Number(item.houseNumber) || 1;
    const famName = fam?.headName || item.familyHeadName;

    if (item.openTarget === 'followup') {
      onOpenFollowUps();
      return;
    }
    if (item.memberId && (item.openTarget === 'childVax' || item.openTarget === 'pregnancy')) {
      const m = members.find((x) => x.id === item.memberId);
      if (m) {
        onOpenMember(m, houseNo, famName);
        return;
      }
    }
    onOpenFamily(houseNo, famName);
  };

  const priorityMeta = (level: HealthcarePriorityLevel): { tone: Tone; icon: any; label: string } => {
    if (level === 'Urgent') return { tone: 'red', icon: AlertTriangle, label: tr('Urgent', 'तातडीचे') };
    if (level === 'Due') return { tone: 'amber', icon: CalendarClock, label: tr('Due', 'देय') };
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
        return { icon: HeartPulse, label: tr('NCD', 'दीर्घकालीन') };
      default:
        return { icon: Building2, label: tr('Visit', 'भेट') };
    }
  };

  const assignmentLabel = (st: PriorityWorkItem['assignmentStatus']) => {
    switch (st) {
      case 'Completed':
        return tr('Done', 'पूर्ण');
      case 'Approved by CHO':
        return tr('Verified', 'प्रमाणित');
      case 'Referral Open':
        return tr('Open', 'खुला');
      default:
        return tr('Pending', 'बाकी');
    }
  };

  return (
    <View style={styles.container}>
      <Screen>
        <View style={styles.topHeader}>
          <Text style={styles.pageTitle}>{tr('My Priorities', 'माझी प्राधान्ये')}</Text>
          <SpeakButton
            id="my-priorities-summary"
            text={
              language === 'mr'
                ? `प्राधान्ये. तातडीचे ${counts.urgent}, देय ${counts.due}, नियमित ${counts.routine}.`
                : `Priorities. ${counts.urgent} urgent, ${counts.due} due, ${counts.routine} routine.`
            }
          />
        </View>

        {/* Visual KPI Strip (clickable filter toggles) + Ratio Bar */}
        <MetricStrip
          items={[
            {
              key: 'all',
              value: priorities.length,
              label: tr('Total', 'एकूण'),
              icon: List,
              tone: 'accent',
              active: prioFilter === 'all',
              onPress: () => setPrioFilter('all'),
            },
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
          title={tr('Workload Mix', 'कामाचे विभाजन')}
          totalLabel={`${priorities.length}`}
          segments={[
            { key: 'u', label: tr('Urgent', 'तातडीचे'), value: counts.urgent, tone: 'red', onPress: () => setPrioFilter('Urgent') },
            { key: 'd', label: tr('Due', 'देय'), value: counts.due, tone: 'amber', onPress: () => setPrioFilter('Due') },
            { key: 'r', label: tr('Routine', 'नियमित'), value: counts.routine, tone: 'neutral', onPress: () => setPrioFilter('Routine') },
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
                title={tr('All clear', 'सर्व पूर्ण')}
              />
            ) : (
              visiblePriorities.map((item) => {
                const pm = priorityMeta(item.priorityLevel);
                const prog = programmeLabel(item.programme);
                const PrioIcon = pm.icon;
                const ProgIcon = prog.icon;
                const dueChip =
                  item.daysDelta > 0
                    ? `+${item.daysDelta}d`
                    : item.daysDelta === 0 && item.dueDateIso
                    ? tr('Today', 'आज')
                    : item.dueDateIso || '';

                const spokenText =
                  language === 'mr'
                    ? `${pm.label}. ${item.beneficiaryName}. ${prog.label}. ${item.reasonMr}. ${item.requiredActionMr}`
                    : `${pm.label}. ${item.beneficiaryName}. ${prog.label}. ${item.reasonEn}. ${item.requiredActionEn}`;

                return (
                  <Pressable
                    key={item.id}
                    onPress={() => openPriorityTarget(item)}
                    accessibilityRole="button"
                    accessibilityLabel={`${pm.label}: ${item.beneficiaryName}`}
                    style={({ pressed }) => [styles.prioCard, pressed && styles.pressed]}
                  >
                    <View style={styles.cardTopRow}>
                      <StatusPill tone={pm.tone} icon={PrioIcon} label={pm.label} />
                      <StatusPill tone="accent" label={assignmentLabel(item.assignmentStatus)} />
                      {dueChip ? (
                        <Text
                          style={[
                            styles.dueNum,
                            tabularNum,
                            item.daysDelta > 0 && { color: color.redText },
                          ]}
                        >
                          {dueChip}
                        </Text>
                      ) : null}
                      <SpeakButton id={`prio-${item.id}`} text={spokenText} />
                    </View>

                    <View style={styles.midRow}>
                      <View style={styles.flex}>
                        <Text style={styles.beneficiary} numberOfLines={1}>
                          {item.beneficiaryName}
                        </Text>
                        <View style={styles.progRow}>
                          <ProgIcon size={14} color={color.accent} />
                          <Text style={styles.progText}>{prog.label}</Text>
                          <Text style={styles.locText} numberOfLines={1}>
                            · {item.buildingLabel !== '—' ? item.buildingLabel : `#${item.houseNumber}`} · {item.areaLabel}
                          </Text>
                        </View>
                      </View>
                      <ChevronRight size={18} color={color.faint} />
                    </View>

                    <Text style={styles.reasonText} numberOfLines={2}>
                      {tr(item.reasonEn, item.reasonMr)}
                    </Text>
                  </Pressable>
                );
              })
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
    </View>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: color.canvas },
  flex: { flex: 1 },
  topHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  pageTitle: { fontSize: 22, fontWeight: '800', color: color.ink },
  prioCard: {
    backgroundColor: color.surface,
    borderRadius: radius.card,
    borderWidth: 1,
    borderColor: color.line,
    padding: space.md,
    gap: 6,
  },
  pressed: { opacity: 0.8 },
  cardTopRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 6 },
  dueNum: { fontSize: 12, fontWeight: '800', color: color.muted },
  midRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  beneficiary: { fontSize: 17, fontWeight: '800', color: color.ink },
  progRow: { flexDirection: 'row', alignItems: 'center', gap: 5, marginTop: 2 },
  progText: { fontSize: 12, fontWeight: '700', color: color.accent },
  locText: { fontSize: 12, color: color.muted, fontWeight: '600', flex: 1 },
  reasonText: { fontSize: 13, color: color.ink, lineHeight: 18 },
  gridWrap: { gap: space.md },
});
