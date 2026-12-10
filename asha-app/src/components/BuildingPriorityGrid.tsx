/**
 * BuildingPriorityGrid — High-speed offline heatmap grid ranking buildings/clusters
 * from highest healthcare urgency to lowest:
 *   Dark Red (critical urgent) -> Light Red (urgent) -> Dark Orange (high due)
 *   -> Light Orange (due) -> Soft Yellow (upcoming/pending) -> Green (all clear).
 *
 * Designed to display all buildings simultaneously on one mobile screen without scrolling,
 * and drill into a single building's families/flats cleanly via FlatList when tapped.
 */
import React, { useMemo, useState } from 'react';
import { FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import { ArrowLeft, Building2, ChevronRight, ClipboardCheck, Users } from 'lucide-react-native';
import { formatBuildingLabel } from '../services/locationHeatmap';
import type { PriorityWorkItem } from '../services/clinicalPriority';
import type { FamilyUnit } from '../types/storage';
import { Button, color, radius, space, tabularNum, useTr } from '../ui';

export type BuildingHeatTier =
  | 'darkRed'
  | 'lightRed'
  | 'darkOrange'
  | 'lightOrange'
  | 'amber'
  | 'green';

export interface RankedBuildingBox {
  key: string;
  label: string;
  totalFamilies: number;
  urgentCount: number;
  dueCount: number;
  upcomingCount: number;
  routineCount: number;
  visitedCount: number;
  score: number;
  tier: BuildingHeatTier;
  families: FamilyUnit[];
}

const HEAT_STYLE: Record<
  BuildingHeatTier,
  { bg: string; border: string; title: string; meta: string; badgeBg: string; badgeText: string }
> = {
  darkRed: {
    bg: '#B91C1C',
    border: '#7F1D1D',
    title: '#FFFFFF',
    meta: '#FEE2E2',
    badgeBg: '#7F1D1D',
    badgeText: '#FFFFFF',
  },
  lightRed: {
    bg: '#FEE2E2',
    border: '#DC2626',
    title: '#7F1D1D',
    meta: '#991B1B',
    badgeBg: '#DC2626',
    badgeText: '#FFFFFF',
  },
  darkOrange: {
    bg: '#EA580C',
    border: '#9A3412',
    title: '#FFFFFF',
    meta: '#FFEDD5',
    badgeBg: '#9A3412',
    badgeText: '#FFFFFF',
  },
  lightOrange: {
    bg: '#FFEDD5',
    border: '#F97316',
    title: '#9A3412',
    meta: '#C2410C',
    badgeBg: '#EA580C',
    badgeText: '#FFFFFF',
  },
  amber: {
    bg: '#FEF3C7',
    border: '#D97706',
    title: '#78350F',
    meta: '#92400E',
    badgeBg: '#D97706',
    badgeText: '#FFFFFF',
  },
  green: {
    bg: '#DCFCE7',
    border: '#16A34A',
    title: '#14532D',
    meta: '#166534',
    badgeBg: '#16A34A',
    badgeText: '#FFFFFF',
  },
};

function buildingGroupForFamily(f: FamilyUnit): { key: string; label: string } {
  const bLabel = formatBuildingLabel(f);
  if (bLabel && bLabel !== '—') {
    return { key: `b:${bLabel.toLowerCase()}`, label: bLabel };
  }
  const cluster = (f.clusterName || f.areaName || f.villageName || '').trim();
  if (cluster) {
    return { key: `c:${cluster.toLowerCase()}`, label: cluster };
  }
  return { key: 'other', label: 'Other Houses' };
}

export function classifyBuildingTier(
  urgentCount: number,
  dueCount: number,
  upcomingCount: number,
  routineCount: number,
  totalFamilies: number,
  visitedCount: number
): BuildingHeatTier {
  if (urgentCount >= 3) return 'darkRed';
  if (urgentCount >= 1) return 'lightRed';
  if (dueCount >= 3) return 'darkOrange';
  if (dueCount >= 1) return 'lightOrange';
  if (upcomingCount >= 1 || (routineCount > 0 && visitedCount < totalFamilies)) return 'amber';
  return 'green';
}

export function rankBuildingsByPriority(
  families: FamilyUnit[],
  priorities: PriorityWorkItem[]
): RankedBuildingBox[] {
  const groups = new Map<
    string,
    {
      key: string;
      label: string;
      families: FamilyUnit[];
      urgentCount: number;
      dueCount: number;
      upcomingCount: number;
      routineCount: number;
      visitedCount: number;
    }
  >();

  const famToGroupKey = new Map<string, string>();

  for (const f of families) {
    const { key, label } = buildingGroupForFamily(f);
    famToGroupKey.set(f.id, key);
    let g = groups.get(key);
    if (!g) {
      g = {
        key,
        label,
        families: [],
        urgentCount: 0,
        dueCount: 0,
        upcomingCount: 0,
        routineCount: 0,
        visitedCount: 0,
      };
      groups.set(key, g);
    }
    g.families.push(f);
    if (f.status === 'visited') {
      g.visitedCount += 1;
    }
  }

  for (const p of priorities) {
    const gKey = famToGroupKey.get(p.familyUnitId);
    if (!gKey) continue;
    const g = groups.get(gKey);
    if (!g) continue;
    if (p.priorityLevel === 'Urgent') g.urgentCount += 1;
    else if (p.priorityLevel === 'Due') g.dueCount += 1;
    else if (p.priorityLevel === 'Upcoming') g.upcomingCount += 1;
    else g.routineCount += 1;
  }

  const ranked: RankedBuildingBox[] = [];
  for (const g of groups.values()) {
    const totalFamilies = g.families.length;
    const unvisited = Math.max(0, totalFamilies - g.visitedCount);
    const score =
      g.urgentCount * 1000 +
      g.dueCount * 100 +
      g.upcomingCount * 15 +
      g.routineCount * 3 +
      unvisited;
    const tier = classifyBuildingTier(
      g.urgentCount,
      g.dueCount,
      g.upcomingCount,
      g.routineCount,
      totalFamilies,
      g.visitedCount
    );
    ranked.push({
      key: g.key,
      label: g.label,
      totalFamilies,
      urgentCount: g.urgentCount,
      dueCount: g.dueCount,
      upcomingCount: g.upcomingCount,
      routineCount: g.routineCount,
      visitedCount: g.visitedCount,
      score,
      tier,
      families: g.families,
    });
  }

  ranked.sort((a, b) => b.score - a.score || b.totalFamilies - a.totalFamilies || a.label.localeCompare(b.label));
  return ranked;
}

interface BuildingPriorityGridProps {
  families: FamilyUnit[];
  priorities: PriorityWorkItem[];
  onOpenFamily: (houseNo: number, familyName: string) => void;
  onLogVisit?: (family: FamilyUnit) => void;
}

export const BuildingPriorityGrid: React.FC<BuildingPriorityGridProps> = ({
  families,
  priorities,
  onOpenFamily,
  onLogVisit,
}) => {
  const tr = useTr();
  const [selectedKey, setSelectedKey] = useState<string | null>(null);

  const rankedBuildings = useMemo(
    () => rankBuildingsByPriority(families, priorities),
    [families, priorities]
  );

  const selectedBuilding = useMemo(
    () => (selectedKey ? rankedBuildings.find((b) => b.key === selectedKey) || null : null),
    [rankedBuildings, selectedKey]
  );

  const familyUrgencyMap = useMemo(() => {
    const m = new Map<string, { urgent: number; due: number }>();
    for (const p of priorities) {
      const cur = m.get(p.familyUnitId) || { urgent: 0, due: 0 };
      if (p.priorityLevel === 'Urgent') cur.urgent += 1;
      else if (p.priorityLevel === 'Due') cur.due += 1;
      m.set(p.familyUnitId, cur);
    }
    return m;
  }, [priorities]);

  if (selectedBuilding) {
    const sortedFamilies = [...selectedBuilding.families].sort((a, b) => {
      const pa = familyUrgencyMap.get(a.id) || { urgent: 0, due: 0 };
      const pb = familyUrgencyMap.get(b.id) || { urgent: 0, due: 0 };
      return pb.urgent * 100 + pb.due * 10 - (pa.urgent * 100 + pa.due * 10);
    });

    return (
      <View style={styles.drillWrap}>
        <View style={styles.drillHeader}>
          <Pressable
            onPress={() => setSelectedKey(null)}
            accessibilityRole="button"
            style={({ pressed }) => [styles.backBtn, pressed && styles.pressed]}
          >
            <ArrowLeft size={16} color={color.ink} strokeWidth={2.2} />
            <Text style={styles.backText}>{tr('Grid', 'ग्रिड')}</Text>
          </Pressable>
          <View style={styles.drillTitleWrap}>
            <Text style={styles.drillTitle} numberOfLines={1}>
              {selectedBuilding.label}
            </Text>
            <Text style={[styles.drillSub, tabularNum]}>
              {selectedBuilding.urgentCount > 0 ? `${selectedBuilding.urgentCount} ${tr('Urgent', 'तातडीचे')} · ` : ''}
              {selectedBuilding.dueCount > 0 ? `${selectedBuilding.dueCount} ${tr('Due', 'देय')} · ` : ''}
              {selectedBuilding.totalFamilies} {tr('Houses', 'घरे')}
            </Text>
          </View>
        </View>

        <FlatList
          data={sortedFamilies}
          keyExtractor={(f) => f.id}
          contentContainerStyle={styles.drillList}
          showsVerticalScrollIndicator={false}
          renderItem={({ item: fam }) => {
            const counts = familyUrgencyMap.get(fam.id) || { urgent: 0, due: 0 };
            const houseNo = Number(fam.houseNumber) || fam.sequentialNumber;
            const unitLabel = fam.flatUnitNumber
              ? `${fam.wing ? `${fam.wing}-` : ''}${fam.flatUnitNumber}`
              : `#${fam.houseNumber}`;
            const rowTone =
              counts.urgent > 0 ? HEAT_STYLE.lightRed : counts.due > 0 ? HEAT_STYLE.lightOrange : HEAT_STYLE.green;
            return (
              <View style={styles.familyRow}>
                <Pressable
                  onPress={() => onOpenFamily(houseNo, fam.headName)}
                  style={({ pressed }) => [styles.familyMain, pressed && styles.pressed]}
                >
                  <View style={[styles.unitBadge, { backgroundColor: rowTone.bg, borderColor: rowTone.border }]}>
                    <Text style={[styles.unitText, { color: rowTone.title }]} numberOfLines={1}>
                      {unitLabel}
                    </Text>
                  </View>
                  <View style={styles.familyInfo}>
                    <Text style={styles.familyName} numberOfLines={1}>
                      {fam.headName}
                    </Text>
                    <Text style={[styles.familyMeta, tabularNum]} numberOfLines={1}>
                      {counts.urgent > 0
                        ? `${counts.urgent} ${tr('Urgent', 'तातडीचे')}`
                        : counts.due > 0
                        ? `${counts.due} ${tr('Due', 'देय')}`
                        : tr('Up to date', 'पूर्ण')}
                      {fam.totalMembers ? ` · ${fam.totalMembers} ${tr('members', 'सदस्य')}` : ''}
                    </Text>
                  </View>
                  <ChevronRight size={18} color={color.muted} />
                </Pressable>
                {onLogVisit ? (
                  <Button
                    label={tr('Visit', 'भेट')}
                    icon={ClipboardCheck}
                    variant="secondary"
                    full={false}
                    onPress={() => onLogVisit(fam)}
                  />
                ) : null}
              </View>
            );
          }}
        />
      </View>
    );
  }

  if (rankedBuildings.length === 0) {
    return (
      <View style={styles.emptyCard}>
        <Building2 size={24} color={color.muted} />
        <Text style={styles.emptyText}>{tr('No buildings registered yet', 'अद्याप इमारती नोंदवल्या नाहीत')}</Text>
      </View>
    );
  }

  const cols = rankedBuildings.length > 12 ? 4 : 3;
  const rows: RankedBuildingBox[][] = [];
  for (let i = 0; i < rankedBuildings.length; i += cols) {
    rows.push(rankedBuildings.slice(i, i + cols));
  }
  const compactMode = rows.length >= 5;

  return (
    <View style={styles.gridContainer}>
      {/* Compact priority heat legend */}
      <View style={styles.legendBar}>
        <View style={styles.legendItem}>
          <View style={[styles.swatch, { backgroundColor: HEAT_STYLE.darkRed.bg }]} />
          <Text style={styles.legendText}>{tr('Critical', 'अतितातडी')}</Text>
        </View>
        <View style={styles.legendItem}>
          <View style={[styles.swatch, { backgroundColor: HEAT_STYLE.lightRed.bg, borderColor: HEAT_STYLE.lightRed.border, borderWidth: 1 }]} />
          <Text style={styles.legendText}>{tr('Urgent', 'तातडी')}</Text>
        </View>
        <View style={styles.legendItem}>
          <View style={[styles.swatch, { backgroundColor: HEAT_STYLE.darkOrange.bg }]} />
          <Text style={styles.legendText}>{tr('High Due', 'जास्त देय')}</Text>
        </View>
        <View style={styles.legendItem}>
          <View style={[styles.swatch, { backgroundColor: HEAT_STYLE.lightOrange.bg, borderColor: HEAT_STYLE.lightOrange.border, borderWidth: 1 }]} />
          <Text style={styles.legendText}>{tr('Due', 'देय')}</Text>
        </View>
        <View style={styles.legendItem}>
          <View style={[styles.swatch, { backgroundColor: HEAT_STYLE.green.bg, borderColor: HEAT_STYLE.green.border, borderWidth: 1 }]} />
          <Text style={styles.legendText}>{tr('Done', 'पूर्ण')}</Text>
        </View>
      </View>

      {/* Non-scrolling heatmap box matrix fitting mobile viewport */}
      <View style={styles.matrixWrap}>
        {rows.map((rowItems, rIdx) => (
          <View key={rIdx} style={styles.matrixRow}>
            {rowItems.map((b) => {
              const hs = HEAT_STYLE[b.tier];
              const urgentPlusDue = b.urgentCount + b.dueCount;
              return (
                <Pressable
                  key={b.key}
                  onPress={() => setSelectedKey(b.key)}
                  accessibilityRole="button"
                  accessibilityLabel={`${b.label}: ${b.urgentCount} urgent, ${b.dueCount} due, ${b.totalFamilies} houses`}
                  style={({ pressed }) => [
                    styles.box,
                    compactMode && styles.boxCompact,
                    { backgroundColor: hs.bg, borderColor: hs.border },
                    pressed && styles.pressed,
                  ]}
                >
                  <Text style={[styles.boxTitle, compactMode && styles.boxTitleCompact, { color: hs.title }]} numberOfLines={2}>
                    {b.label}
                  </Text>
                  <View style={styles.boxFooter}>
                    <View style={[styles.countChip, { backgroundColor: hs.badgeBg }]}>
                      <Text style={[styles.countChipText, tabularNum, { color: hs.badgeText }]} numberOfLines={1}>
                        {b.urgentCount > 0
                          ? `U${b.urgentCount}${b.dueCount > 0 ? `·D${b.dueCount}` : ''}`
                          : b.dueCount > 0
                          ? `D${b.dueCount}`
                          : urgentPlusDue === 0
                          ? '✓'
                          : `${urgentPlusDue}`}
                      </Text>
                    </View>
                    <View style={styles.houseCountRow}>
                      <Users size={10} color={hs.meta} strokeWidth={2.2} />
                      <Text style={[styles.boxHouses, tabularNum, { color: hs.meta }]}>{b.totalFamilies}</Text>
                    </View>
                  </View>
                </Pressable>
              );
            })}
            {rowItems.length < cols
              ? Array.from({ length: cols - rowItems.length }).map((_, padIdx) => (
                  <View key={`pad-${padIdx}`} style={styles.boxSpacer} />
                ))
              : null}
          </View>
        ))}
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  gridContainer: { flex: 1, gap: 6 },
  legendBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 6,
    paddingHorizontal: 6,
    paddingVertical: 4,
    backgroundColor: color.surface,
    borderRadius: radius.control,
    borderWidth: 1,
    borderColor: color.line,
  },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  swatch: { width: 10, height: 10, borderRadius: 3 },
  legendText: { fontSize: 10, fontWeight: '700', color: color.muted },
  matrixWrap: { flex: 1, gap: 6 },
  matrixRow: { flexDirection: 'row', gap: 6, flex: 1, minHeight: 54 },
  box: {
    flex: 1,
    borderRadius: 10,
    borderWidth: 1.5,
    padding: 6,
    justifyContent: 'space-between',
  },
  boxCompact: {
    padding: 5,
    borderRadius: 8,
  },
  boxSpacer: { flex: 1 },
  boxTitle: { fontSize: 11, fontWeight: '800', lineHeight: 14 },
  boxTitleCompact: { fontSize: 10, lineHeight: 12.5 },
  boxFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 3,
    marginTop: 3,
  },
  countChip: {
    paddingHorizontal: 5,
    paddingVertical: 1.5,
    borderRadius: 5,
  },
  countChipText: { fontSize: 10, fontWeight: '800' },
  houseCountRow: { flexDirection: 'row', alignItems: 'center', gap: 2 },
  boxHouses: { fontSize: 10, fontWeight: '700' },
  pressed: { opacity: 0.85, transform: [{ scale: 0.98 }] },
  emptyCard: {
    padding: space.lg,
    borderRadius: radius.card,
    backgroundColor: color.surface,
    borderWidth: 1,
    borderColor: color.line,
    alignItems: 'center',
    gap: space.sm,
  },
  emptyText: { fontSize: 13, fontWeight: '600', color: color.muted },
  drillWrap: { flex: 1, gap: space.sm },
  drillHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    backgroundColor: color.surface,
    padding: space.sm,
    borderRadius: radius.card,
    borderWidth: 1,
    borderColor: color.line,
  },
  backBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: radius.control,
    backgroundColor: color.canvas,
    borderWidth: 1,
    borderColor: color.line,
  },
  backText: { fontSize: 13, fontWeight: '700', color: color.ink },
  drillTitleWrap: { flex: 1, minWidth: 0 },
  drillTitle: { fontSize: 15, fontWeight: '800', color: color.ink },
  drillSub: { fontSize: 11, fontWeight: '600', color: color.muted },
  drillList: { gap: space.xs, paddingBottom: space.md },
  familyRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
    backgroundColor: color.surface,
    borderRadius: radius.control,
    borderWidth: 1,
    borderColor: color.line,
    padding: space.sm,
  },
  familyMain: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: space.sm },
  unitBadge: {
    minWidth: 46,
    paddingHorizontal: 6,
    paddingVertical: 5,
    borderRadius: 8,
    borderWidth: 1,
    alignItems: 'center',
  },
  unitText: { fontSize: 11, fontWeight: '800' },
  familyInfo: { flex: 1, minWidth: 0 },
  familyName: { fontSize: 14, fontWeight: '700', color: color.ink },
  familyMeta: { fontSize: 11, fontWeight: '600', color: color.muted },
});
