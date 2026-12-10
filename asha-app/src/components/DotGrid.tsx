/**
 * Hierarchical household heatmap: Building -> Wing -> Floor -> Flat/House tiles,
 * with cascading Building/Wing/Floor filter chips, multi-token search, urgency clusters,
 * and selected-house card. Cells remain >= 64 dp tactile tiles; colour = visit urgency
 * (red 7 days · amber 15 days · neutral 30 days / no data · green visited).
 */
import React, { useMemo, useState } from 'react';
import { View, Text, StyleSheet, Pressable, Linking, TextInput, ScrollView } from 'react-native';
import {
  Phone,
  Baby,
  Syringe,
  HeartPulse,
  FolderOpen,
  CircleCheck,
  Building2,
  MapPin,
  Search,
  X,
  ChevronDown,
  ChevronUp,
  Layers,
} from 'lucide-react-native';
import {
  Card,
  Button,
  StatusPill,
  IconButton,
  EmptyState,
  Tone,
  tonePalette,
  color,
  radius,
  space,
  text,
  touch,
  monoCode,
  tabularNum,
  useTr,
} from '../ui';
import {
  buildLocationHierarchy,
  filterHeatmapDots,
  formatLocationBreadcrumb,
  formatTileLabel,
  getLocationFilterOptions,
  NO_WING_KEY,
} from '../services/locationHeatmap';

export interface HouseholdMemberPreview {
  id: string;
  name: string;
  age?: number;
  gender?: string;
  condition?: string;
  isPregnant?: boolean;
  isChild?: boolean;
  hasDisease?: boolean;
}

export interface HouseholdDot {
  id: number;
  houseNo: number;
  familyName: string;
  totalMembers: number;
  lastVisited: string;
  nextVisit: string;
  status: '7days' | '15days' | '30days' | 'visited' | 'noData';
  sectionData?: {
    pregnancy?: boolean;
    disease?: boolean;
    child?: boolean;
  };
  familyUnitId?: string;
  primaryPhone?: string;
  villageName?: string;
  buildingName?: string;
  wing?: string;
  floor?: string;
  flatUnitNumber?: string;
  toiletType?: string;
  waterSource?: string;
  bplCard?: boolean;
  rationCardType?: string;
  membersList?: HouseholdMemberPreview[];
}

interface DotGridProps {
  dots: HouseholdDot[];
  onDotPress: (dot: HouseholdDot) => void;
  selectedDotId?: number;
  onViewFamilyDetail?: (dot: HouseholdDot) => void;
  onMarkVisited?: (familyUnitId: string) => void;
  showLocationControls?: boolean;
}

const toneFor = (status: HouseholdDot['status']): Tone =>
  status === '7days' ? 'red' : status === '15days' ? 'amber' : status === 'visited' ? 'green' : 'neutral';

const pad = (n: number) => (n < 10 ? `0${n}` : String(n));

export const DotGrid: React.FC<DotGridProps> = ({
  dots,
  onDotPress,
  selectedDotId,
  onViewFamilyDetail,
  onMarkVisited,
  showLocationControls = true,
}) => {
  const tr = useTr();

  const [selectedBuilding, setSelectedBuilding] = useState<string | null>(null);
  const [selectedWing, setSelectedWing] = useState<string | null>(null);
  const [selectedFloor, setSelectedFloor] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [expandedBuildings, setExpandedBuildings] = useState<Record<string, boolean>>({});

  // Every registered house, in house-number order (no fixed 24-house cap)
  const villageDots = useMemo(
    () => dots.filter((d) => d.houseNo >= 1).sort((a, b) => a.houseNo - b.houseNo),
    [dots]
  );

  const filterOptions = useMemo(
    () => getLocationFilterOptions(villageDots, selectedBuilding, selectedWing),
    [villageDots, selectedBuilding, selectedWing]
  );

  const hasStructuredLocations =
    filterOptions.buildings.length > 0 || filterOptions.wings.length > 0 || filterOptions.floors.length > 0;

  const filteredDots = useMemo(
    () =>
      filterHeatmapDots(villageDots, {
        building: selectedBuilding,
        wing: selectedWing,
        floor: selectedFloor,
        query: searchQuery,
      }),
    [villageDots, selectedBuilding, selectedWing, selectedFloor, searchQuery]
  );

  const hierarchy = useMemo(
    () =>
      buildLocationHierarchy(filteredDots, {
        fallbackBuilding: tr('Other Houses', 'इतर घरे'),
        wingPrefix: tr('Wing', 'विंग'),
        generalWing: tr('Main Section', 'मुख्य विभाग'),
        floorPrefix: tr('Floor', 'मजला'),
        groundFloor: tr('Ground Floor', 'तळमजला'),
        otherFloor: tr('Other', 'इतर मजला'),
      }),
    [filteredDots, tr]
  );

  const activeDot = useMemo(
    () =>
      filteredDots.find((d) => d.id === selectedDotId || d.houseNo === selectedDotId) ||
      (filteredDots.length > 0 ? filteredDots[0] : null),
    [filteredDots, selectedDotId]
  );

  const statusLabel = (s: HouseholdDot['status']) =>
    s === '7days'
      ? tr('7 days', '7 दिवस')
      : s === '15days'
      ? tr('15 days', '15 दिवस')
      : s === '30days'
      ? tr('30 days', '30 दिवस')
      : s === 'visited'
      ? tr('Visit done', 'भेट पूर्ण')
      : tr('No data', 'माहिती नाही');

  const legend: { tone: Tone; label: string }[] = [
    { tone: 'red', label: tr('7 days', '7 दिवस') },
    { tone: 'amber', label: tr('15 days', '15 दिवस') },
    { tone: 'neutral', label: tr('30 days', '30 दिवस') },
    { tone: 'green', label: tr('Visit done', 'भेट पूर्ण') },
  ];

  const hasActiveFilters = Boolean(selectedBuilding || selectedWing || selectedFloor || searchQuery.trim());

  const clearAllFilters = () => {
    setSelectedBuilding(null);
    setSelectedWing(null);
    setSelectedFloor(null);
    setSearchQuery('');
  };

  const handleSelectBuilding = (building: string | null) => {
    setSelectedBuilding(building);
    setSelectedWing(null);
    setSelectedFloor(null);
  };

  const handleSelectWing = (wing: string | null) => {
    setSelectedWing(wing);
    setSelectedFloor(null);
  };

  const toggleBuildingCollapse = (key: string, currentlyCollapsed: boolean) => {
    setExpandedBuildings((prev) => ({ ...prev, [key]: currentlyCollapsed }));
  };

  if (villageDots.length === 0) {
    return (
      <Card>
        <Text style={[text.body, styles.center]}>{tr('No houses yet', 'अद्याप घर नाही')}</Text>
      </Card>
    );
  }

  return (
    <View style={styles.wrap}>
      {showLocationControls ? (
        <Card style={styles.controlsCard}>
          {/* Search input for building, wing, floor, flat, house, or name */}
          <View style={styles.searchRow}>
            <Search size={18} color={color.muted} strokeWidth={2} />
            <TextInput
              style={styles.searchInput}
              value={searchQuery}
              onChangeText={setSearchQuery}
              placeholder={tr(
                'Search building, wing, flat, or name…',
                'इमारत, विंग, फ्लॅट किंवा नाव शोधा…'
              )}
              placeholderTextColor={color.faint}
              accessibilityLabel={tr('Search location', 'ठिकाण शोधा')}
            />
            {searchQuery.length > 0 ? (
              <Pressable
                onPress={() => setSearchQuery('')}
                accessibilityRole="button"
                accessibilityLabel={tr('Clear', 'साफ करा')}
                hitSlop={8}
              >
                <X size={18} color={color.muted} strokeWidth={2} />
              </Pressable>
            ) : null}
          </View>

          {hasStructuredLocations ? (
            <View style={styles.filtersWrap}>
              {filterOptions.buildings.length > 0 ? (
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipRow}>
                  <FilterChip
                    label={tr('All Buildings', 'सर्व इमारती')}
                    active={selectedBuilding === null}
                    onPress={() => handleSelectBuilding(null)}
                  />
                  {filterOptions.buildings.map((b) => (
                    <FilterChip
                      key={b}
                      label={b}
                      active={selectedBuilding === b}
                      onPress={() => handleSelectBuilding(selectedBuilding === b ? null : b)}
                    />
                  ))}
                </ScrollView>
              ) : null}

              {filterOptions.wings.length > 0 ? (
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipRow}>
                  <FilterChip
                    label={tr('All Wings', 'सर्व विंग')}
                    active={selectedWing === null}
                    onPress={() => handleSelectWing(null)}
                  />
                  {filterOptions.wings.map((w) => (
                    <FilterChip
                      key={w}
                      label={`${tr('Wing', 'विंग')} ${w}`}
                      active={selectedWing === w}
                      onPress={() => handleSelectWing(selectedWing === w ? null : w)}
                    />
                  ))}
                </ScrollView>
              ) : null}

              {filterOptions.floors.length > 0 ? (
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipRow}>
                  <FilterChip
                    label={tr('All Floors', 'सर्व मजले')}
                    active={selectedFloor === null}
                    onPress={() => setSelectedFloor(null)}
                  />
                  {filterOptions.floors.map((fl) => (
                    <FilterChip
                      key={fl}
                      label={
                        fl.toLowerCase() === 'ground' || fl === '0' || fl.toLowerCase() === 'g'
                          ? tr('Ground', 'तळमजला')
                          : `${tr('Floor', 'मजला')} ${fl}`
                      }
                      active={selectedFloor === fl}
                      onPress={() => setSelectedFloor(selectedFloor === fl ? null : fl)}
                    />
                  ))}
                </ScrollView>
              ) : null}
            </View>
          ) : null}

          {hasActiveFilters ? (
            <View style={styles.filterMetaRow}>
              <Text style={[text.caption, tabularNum]}>
                {filteredDots.length} / {villageDots.length} {tr('Units', 'घरे')}
              </Text>
              <Pressable onPress={clearAllFilters} accessibilityRole="button" hitSlop={8}>
                <Text style={styles.clearLink}>{tr('Reset filters', 'फिल्टर काढा')}</Text>
              </Pressable>
            </View>
          ) : null}
        </Card>
      ) : null}

      {/* Hierarchical Building -> Wing -> Floor Heatmap */}
      {hierarchy.length === 0 ? (
        <Card>
          <EmptyState
            icon={Building2}
            tone="neutral"
            title={tr('No matching flats or houses', 'जुळणारे घर सापडले नाही')}
            action={
              hasActiveFilters ? (
                <Button
                  label={tr('Reset filters', 'फिल्टर काढा')}
                  variant="secondary"
                  full={false}
                  onPress={clearAllFilters}
                />
              ) : undefined
            }
          />
        </Card>
      ) : (
        hierarchy.map((bldg, bIdx) => {
          const hasExplicitState = Object.prototype.hasOwnProperty.call(expandedBuildings, bldg.buildingKey);
          const isExpanded =
            Boolean(searchQuery.trim() || selectedBuilding)
              ? hasExplicitState
                ? expandedBuildings[bldg.buildingKey]
                : true
              : hasExplicitState
              ? expandedBuildings[bldg.buildingKey]
              : bIdx === 0;
          const isCollapsed = !isExpanded;
          const wingCount = bldg.wings.filter((w) => w.wingKey !== NO_WING_KEY).length;
          const summaryText =
            wingCount > 1
              ? `${wingCount} ${tr('Wings', 'विंग')} • ${bldg.total} ${tr('Units', 'घरे')}`
              : `${bldg.total} ${tr('Units', 'घरे')}`;

          return (
            <Card key={bldg.buildingKey} style={styles.buildingCard}>
              <Pressable
                onPress={() => toggleBuildingCollapse(bldg.buildingKey, isCollapsed)}
                accessibilityRole="button"
                accessibilityLabel={bldg.buildingLabel}
                style={styles.buildingHeader}
              >
                <View style={styles.buildingTitleRow}>
                  <View style={styles.buildingIconWrap}>
                    <Building2 size={18} color={color.accent} strokeWidth={2} />
                  </View>
                  <View style={styles.buildingTitleText}>
                    <Text style={styles.buildingTitle} numberOfLines={1}>
                      {bldg.buildingLabel}
                    </Text>
                    <Text style={[text.caption, tabularNum]}>{summaryText}</Text>
                  </View>
                </View>

                <View style={styles.clusterBadges}>
                  {bldg.counts.red > 0 ? <CountBadge tone="red" count={bldg.counts.red} /> : null}
                  {bldg.counts.amber > 0 ? <CountBadge tone="amber" count={bldg.counts.amber} /> : null}
                  {bldg.counts.green > 0 ? <CountBadge tone="green" count={bldg.counts.green} /> : null}
                  {isCollapsed ? (
                    <ChevronDown size={18} color={color.muted} strokeWidth={2} />
                  ) : (
                    <ChevronUp size={18} color={color.muted} strokeWidth={2} />
                  )}
                </View>
              </Pressable>

              {!isCollapsed ? (
                <View style={styles.buildingBody}>
                  {bldg.wings.map((wing) => {
                    const showWingHeader = !(bldg.wings.length === 1 && wing.wingKey === NO_WING_KEY);
                    return (
                      <View key={wing.wingKey} style={styles.wingSection}>
                        {showWingHeader ? (
                          <View style={styles.wingHeader}>
                            <Text style={styles.wingTitle}>{wing.wingLabel}</Text>
                            <View style={styles.clusterBadges}>
                              {wing.counts.red > 0 ? <CountBadge tone="red" count={wing.counts.red} compact /> : null}
                              {wing.counts.amber > 0 ? <CountBadge tone="amber" count={wing.counts.amber} compact /> : null}
                              {wing.counts.green > 0 ? <CountBadge tone="green" count={wing.counts.green} compact /> : null}
                            </View>
                          </View>
                        ) : null}

                        {wing.floors.map((fl) => (
                          <View key={fl.floorKey} style={styles.floorSection}>
                            <View style={styles.floorLabelRow}>
                              <Layers size={12} color={color.muted} strokeWidth={2} />
                              <Text style={styles.floorLabel}>{fl.floorLabel}</Text>
                              <Text style={[styles.floorCount, tabularNum]}>{fl.dots.length}</Text>
                            </View>

                            <View style={styles.grid} accessibilityRole="list">
                              {fl.dots.map((dot) => {
                                const tone = toneFor(dot.status);
                                const p = tonePalette(tone);
                                const selected =
                                  dot.familyUnitId && activeDot?.familyUnitId
                                    ? dot.familyUnitId === activeDot.familyUnitId
                                    : activeDot?.id === dot.id;
                                const filled = tone === 'red' || tone === 'amber' || tone === 'green';
                                const tileLabel = formatTileLabel(dot);
                                const hasDistinctFlat = Boolean(
                                  dot.flatUnitNumber && dot.flatUnitNumber.trim() !== String(dot.houseNo)
                                );

                                return (
                                  <Pressable
                                    key={dot.familyUnitId || dot.id}
                                    onPress={() => onDotPress(dot)}
                                    accessibilityRole="button"
                                    accessibilityLabel={`${tileLabel}, ${dot.familyName}, ${statusLabel(dot.status)}`}
                                    accessibilityState={{ selected }}
                                    style={({ pressed }) => [
                                      styles.cell,
                                      {
                                        backgroundColor: filled ? p.fg : color.lineSoft,
                                        borderColor: filled ? p.fg : color.line,
                                      },
                                      selected && styles.cellSelected,
                                      pressed && styles.cellPressed,
                                    ]}
                                  >
                                    <Text
                                      style={[
                                        tileLabel.length > 3 ? styles.cellNoCompact : styles.cellNo,
                                        { color: filled ? color.white : color.text },
                                      ]}
                                      numberOfLines={1}
                                    >
                                      {tileLabel}
                                    </Text>
                                    {hasDistinctFlat ? (
                                      <Text
                                        style={[styles.cellSub, { color: filled ? color.white : color.muted }]}
                                        numberOfLines={1}
                                      >
                                        #{pad(dot.houseNo)}
                                      </Text>
                                    ) : null}
                                    <View style={styles.cellIcons}>
                                      {dot.sectionData?.pregnancy ? (
                                        <Baby size={12} color={filled ? color.white : color.muted} strokeWidth={2} />
                                      ) : null}
                                      {dot.sectionData?.child ? (
                                        <Syringe size={12} color={filled ? color.white : color.muted} strokeWidth={2} />
                                      ) : null}
                                      {dot.sectionData?.disease ? (
                                        <HeartPulse size={12} color={filled ? color.white : color.muted} strokeWidth={2} />
                                      ) : null}
                                    </View>
                                  </Pressable>
                                );
                              })}
                            </View>
                          </View>
                        ))}
                      </View>
                    );
                  })}
                </View>
              ) : null}
            </Card>
          );
        })
      )}

      {/* Shared Legend */}
      <Card style={styles.legendCard}>
        <View style={styles.legend}>
          {legend.map((l) => (
            <View key={l.tone} style={styles.legendItem}>
              <View style={[styles.legendDot, { backgroundColor: l.tone === 'neutral' ? color.line : tonePalette(l.tone).fg }]} />
              <Text style={text.micro}>{l.label}</Text>
            </View>
          ))}
        </View>
      </Card>

      {/* Selected House / Flat Card */}
      {activeDot ? (
        <Card tone={toneFor(activeDot.status)}>
          <View style={styles.headRow}>
            <View style={[styles.houseBadge, { backgroundColor: tonePalette(toneFor(activeDot.status)).bg }]}>
              <Text
                style={[
                  formatTileLabel(activeDot).length > 3 ? styles.badgeCompact : styles.badgeDisplay,
                  { color: tonePalette(toneFor(activeDot.status)).text },
                ]}
                numberOfLines={1}
              >
                {formatTileLabel(activeDot)}
              </Text>
            </View>
            <View style={styles.headText}>
              <Text style={text.heading} numberOfLines={1}>
                {activeDot.familyName}
              </Text>
              <View style={styles.locationRow}>
                <MapPin size={13} color={color.muted} strokeWidth={2} />
                <Text style={[text.caption, styles.locationText]} numberOfLines={2}>
                  {formatLocationBreadcrumb(activeDot, {
                    wingPrefix: tr('Wing', 'विंग'),
                    floorPrefix: tr('Floor', 'मजला'),
                    flatPrefix: tr('Flat', 'फ्लॅट'),
                    housePrefix: tr('House', 'घर'),
                  })}
                </Text>
              </View>
              <Text style={[text.caption, tabularNum]} numberOfLines={1}>
                {`${activeDot.totalMembers} ${tr('Members', 'सदस्य')}`}
              </Text>
              <StatusPill tone={toneFor(activeDot.status)} label={statusLabel(activeDot.status)} />
            </View>
            {activeDot.primaryPhone ? (
              <IconButton
                icon={Phone}
                tone="accent"
                filled
                label={tr('Call', 'कॉल करा')}
                onPress={() => Linking.openURL(`tel:${activeDot.primaryPhone}`)}
              />
            ) : null}
          </View>

          <View style={styles.flags}>
            {activeDot.sectionData?.pregnancy ? (
              <StatusPill tone="accent" icon={Baby} label={tr('Pregnant', 'गरोदर')} />
            ) : null}
            {activeDot.sectionData?.child ? (
              <StatusPill tone="amber" icon={Syringe} label={tr('Infant', 'बाळ')} />
            ) : null}
            {activeDot.sectionData?.disease ? (
              <StatusPill tone="red" icon={HeartPulse} label={tr('NCD', 'NCD')} />
            ) : null}
          </View>

          <View style={styles.actions}>
            <Button
              label={tr('Open family', 'कुटुंब उघडा')}
              icon={FolderOpen}
              onPress={() => (onViewFamilyDetail ? onViewFamilyDetail(activeDot) : onDotPress(activeDot))}
            />
            {onMarkVisited && activeDot.familyUnitId ? (
              <Button
                label={tr('Record visit', 'भेटीची नोंद')}
                icon={CircleCheck}
                variant="secondary"
                onPress={() => onMarkVisited(activeDot.familyUnitId as string)}
              />
            ) : null}
          </View>
        </Card>
      ) : null}
    </View>
  );
};

const FilterChip: React.FC<{ label: string; active: boolean; onPress: () => void }> = ({ label, active, onPress }) => (
  <Pressable
    onPress={onPress}
    accessibilityRole="button"
    accessibilityState={{ selected: active }}
    style={[styles.filterChip, active && styles.filterChipActive]}
  >
    <Text style={[styles.filterChipText, active && styles.filterChipTextActive]} numberOfLines={1}>
      {label}
    </Text>
  </Pressable>
);

const CountBadge: React.FC<{ tone: Tone; count: number; compact?: boolean }> = ({ tone, count, compact }) => {
  const p = tonePalette(tone);
  return (
    <View style={[styles.countBadge, compact && styles.countBadgeCompact, { backgroundColor: p.bg, borderColor: p.line }]}>
      <View style={[styles.countDot, { backgroundColor: p.fg }]} />
      <Text style={[styles.countText, { color: p.text }]}>{count}</Text>
    </View>
  );
};

const styles = StyleSheet.create({
  wrap: { gap: space.md },
  center: { textAlign: 'center' },
  controlsCard: { gap: space.sm },
  searchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    minHeight: touch,
    paddingHorizontal: space.md,
    borderRadius: radius.control,
    backgroundColor: color.canvas,
    borderWidth: 1,
    borderColor: color.line,
  },
  searchInput: {
    flex: 1,
    fontSize: 14,
    fontWeight: '500',
    color: color.ink,
    paddingVertical: space.sm,
  },
  filtersWrap: { gap: space.xs },
  chipRow: { gap: space.xs, paddingVertical: 2 },
  filterChip: {
    minHeight: 36,
    paddingHorizontal: space.md,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: color.line,
    backgroundColor: color.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  filterChipActive: {
    backgroundColor: color.accentSoft,
    borderColor: color.accent,
  },
  filterChipText: {
    fontSize: 13,
    fontWeight: '600',
    color: color.text,
  },
  filterChipTextActive: {
    color: color.accentPressed,
    fontWeight: '700',
  },
  filterMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: 2,
  },
  clearLink: {
    fontSize: 13,
    fontWeight: '700',
    color: color.accent,
  },
  buildingCard: {
    gap: space.md,
    borderWidth: 1,
    borderColor: color.line,
    borderRadius: radius.card,
  },
  buildingHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.sm,
  },
  buildingTitleRow: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
  },
  buildingIconWrap: {
    width: 38,
    height: 38,
    borderRadius: radius.control,
    backgroundColor: color.accentSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  buildingTitleText: { flex: 1, gap: 2 },
  buildingTitle: {
    fontSize: 17,
    fontWeight: '800',
    lineHeight: 23,
    color: color.ink,
  },
  clusterBadges: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  countBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: radius.pill,
    borderWidth: 1,
  },
  countBadgeCompact: { paddingHorizontal: 6, paddingVertical: 2 },
  countDot: { width: 7, height: 7, borderRadius: 4 },
  countText: { ...monoCode, fontSize: 12, fontWeight: '800' },
  buildingBody: { gap: space.md },
  wingSection: {
    gap: space.sm,
    paddingTop: space.sm,
    borderTopWidth: 1,
    borderTopColor: color.lineSoft,
  },
  wingHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  wingTitle: {
    fontSize: 13,
    fontWeight: '800',
    letterSpacing: 0.5,
    textTransform: 'uppercase',
    color: color.ink,
  },
  floorSection: { gap: space.xs },
  floorLabelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: space.sm,
    paddingVertical: 4,
    borderRadius: radius.control,
    backgroundColor: color.canvas,
    alignSelf: 'flex-start',
  },
  floorLabel: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.4,
    color: color.muted,
  },
  floorCount: {
    ...monoCode,
    fontSize: 11,
    fontWeight: '800',
    color: color.text,
  },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  cell: {
    width: '23%',
    minWidth: 62,
    minHeight: 64,
    paddingHorizontal: 4,
    paddingVertical: 6,
    borderRadius: radius.control,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
  },
  cellSelected: { borderWidth: 3, borderColor: color.ink },
  cellPressed: { transform: [{ scale: 0.96 }] },
  cellNo: { ...monoCode, fontSize: 18, fontWeight: '800', lineHeight: 23 },
  cellNoCompact: { ...monoCode, fontSize: 14, fontWeight: '800', lineHeight: 19 },
  cellSub: { ...monoCode, fontSize: 10, fontWeight: '700', opacity: 0.9 },
  cellIcons: { flexDirection: 'row', gap: 2, minHeight: 12 },
  legendCard: { paddingVertical: space.sm },
  legend: { flexDirection: 'row', flexWrap: 'wrap', gap: space.md },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  legendDot: { width: 10, height: 10, borderRadius: 5 },
  headRow: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  houseBadge: {
    width: 64,
    height: 64,
    borderRadius: radius.control,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 4,
  },
  badgeDisplay: { ...monoCode, fontSize: 24, fontWeight: '800', textAlign: 'center' },
  badgeCompact: { ...monoCode, fontSize: 15, fontWeight: '800', textAlign: 'center' },
  headText: { flex: 1, gap: 4 },
  locationRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 4 },
  locationText: { flex: 1 },
  flags: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm, marginTop: space.md },
  actions: { gap: space.sm, marginTop: space.md },
});
