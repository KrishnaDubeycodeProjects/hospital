/**
 * Hierarchical urban drill-down for the Today screen (Subtask #5 Feature 2):
 * Building Cards (live Completed/Total progress + Allotted badge)
 *   -> Demography summary (Pregnant / Child / NCD)
 *   -> Wing selector -> Floor filter -> Flat rows (Open family | Log visit)
 */
import React, { useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import {
  Building2,
  ChevronRight,
  ArrowLeft,
  Baby,
  HeartPulse,
  Syringe,
  CheckCircle2,
  ClipboardCheck,
  FolderOpen,
} from 'lucide-react-native';
import { BuildingGroupSummary, FlatUnitSummary } from '../services/taskDeduplication';
import { VisitStatus } from '../types/storage';
import { Button, Card, Chips, StatusPill, color, radius, space, text, touch, useTr } from '../ui';

const InlineBar: React.FC<{ value: number; max: number; tone?: 'green' | 'accent' }> = ({ value, max, tone = 'accent' }) => {
  const pct = max > 0 ? Math.min(100, Math.round((value / max) * 100)) : 0;
  return (
    <View style={styles.barTrack}>
      <View style={[styles.barFill, { width: `${pct}%`, backgroundColor: tone === 'green' ? color.green : color.accent }]} />
    </View>
  );
};

const statusTone = (status?: VisitStatus) =>
  status === 'Completed'
    ? 'green'
    : status === 'Follow-up Needed'
    ? 'red'
    : status
    ? 'amber'
    : 'neutral';

export const BuildingDrillDown: React.FC<{
  buildings: BuildingGroupSummary[];
  onOpenFamily: (houseNumber: number | string, headName: string) => void;
  onLogFlatVisit: (flat: FlatUnitSummary, broadcastId?: number) => void;
}> = ({ buildings, onOpenFamily, onLogFlatVisit }) => {
  const tr = useTr();
  const [selectedBuildingName, setSelectedBuildingName] = useState<string | null>(null);
  const [selectedWing, setSelectedWing] = useState<string>('ALL');
  const [selectedFloor, setSelectedFloor] = useState<string>('ALL');

  const activeBuilding = useMemo(
    () => buildings.find((b) => b.buildingName === selectedBuildingName) || null,
    [buildings, selectedBuildingName]
  );

  const floorsForWing = useMemo(() => {
    if (!activeBuilding) return [];
    const set = new Set<string>();
    for (const f of activeBuilding.flats) {
      if (selectedWing === 'ALL' || f.wingLabel === selectedWing) {
        set.add(f.floorLabel);
      }
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  }, [activeBuilding, selectedWing]);

  const visibleFlats = useMemo(() => {
    if (!activeBuilding) return [];
    return activeBuilding.flats.filter(
      (f) =>
        (selectedWing === 'ALL' || f.wingLabel === selectedWing) &&
        (selectedFloor === 'ALL' || f.floorLabel === selectedFloor)
    );
  }, [activeBuilding, selectedWing, selectedFloor]);

  if (buildings.length === 0) return null;

  if (!activeBuilding) {
    return (
      <View style={styles.wrap}>
        {buildings.map((b) => (
          <Card
            key={b.buildingName}
            tone={b.completedTodayFlats === b.totalFlats && b.totalFlats > 0 ? 'green' : b.isAllottedToday ? undefined : undefined}
            onPress={() => {
              setSelectedBuildingName(b.buildingName);
              setSelectedWing('ALL');
              setSelectedFloor('ALL');
            }}
          >
            <View style={styles.row}>
              <View style={styles.iconBox}>
                <Building2 size={22} color={color.accent} strokeWidth={2} />
              </View>
              <View style={styles.flex}>
                <View style={styles.titleLine}>
                  <Text style={[text.heading, styles.flex]} numberOfLines={1}>
                    {b.buildingName}
                  </Text>
                  {b.isAllottedToday ? (
                    <StatusPill tone="accent" label={tr('आज आवंटित', 'आज वाटप', 'Allotted')} />
                  ) : null}
                </View>
                <Text style={text.caption} numberOfLines={1}>
                  {b.allottedTitle ? `${b.allottedTitle} · ` : ''}
                  {b.completedTodayFlats}/{b.totalFlats} {tr('फ्लैट पूर्ण', 'फ्लॅट पूर्ण', 'flats done')} ({b.completionPct}%)
                </Text>
              </View>
              <ChevronRight size={20} color={color.muted} strokeWidth={2} />
            </View>

            <View style={styles.progressWrap}>
              <InlineBar value={b.completedTodayFlats} max={Math.max(1, b.totalFlats)} tone={b.completedTodayFlats === b.totalFlats && b.totalFlats > 0 ? 'green' : 'accent'} />
            </View>

            <View style={styles.demoRow}>
              {b.pregnantCount > 0 ? (
                <StatusPill tone="accent" icon={Baby} label={`${b.pregnantCount} ANC`} />
              ) : null}
              {b.childCount > 0 ? (
                <StatusPill tone="amber" icon={Syringe} label={`${b.childCount} ${tr('शिशु', 'बाळे', 'Child')}`} />
              ) : null}
              {b.ncdCount > 0 ? (
                <StatusPill tone="red" icon={HeartPulse} label={`${b.ncdCount} NCD`} />
              ) : null}
            </View>
          </Card>
        ))}
      </View>
    );
  }

  return (
    <View style={styles.wrap}>
      <Card>
        <View style={styles.row}>
          <Pressable
            onPress={() => setSelectedBuildingName(null)}
            accessibilityRole="button"
            accessibilityLabel={tr('सभी इमारतें', 'सर्व इमारती', 'All buildings')}
            style={styles.backBtn}
          >
            <ArrowLeft size={20} color={color.accent} strokeWidth={2} />
          </Pressable>
          <View style={styles.flex}>
            <Text style={text.heading} numberOfLines={1}>
              {activeBuilding.buildingName}
            </Text>
            <Text style={text.caption}>
              {activeBuilding.completedTodayFlats}/{activeBuilding.totalFlats} {tr('फ्लैट पूर्ण', 'फ्लॅट पूर्ण', 'flats completed')} · {activeBuilding.completionPct}%
            </Text>
          </View>
        </View>

        <View style={styles.progressWrap}>
          <InlineBar value={activeBuilding.completedTodayFlats} max={Math.max(1, activeBuilding.totalFlats)} tone="green" />
        </View>

        <View style={styles.demoRow}>
          <StatusPill tone="accent" icon={Baby} label={`${activeBuilding.pregnantCount} ANC`} />
          <StatusPill tone="amber" icon={Syringe} label={`${activeBuilding.childCount} ${tr('शिशु', 'बाळे', 'Child')}`} />
          <StatusPill tone="red" icon={HeartPulse} label={`${activeBuilding.ncdCount} NCD`} />
        </View>
      </Card>

      {activeBuilding.wings.length > 1 ? (
        <View style={styles.filterBlock}>
          <Text style={text.caption}>{tr('विंग चुनें', 'विंग निवडा', 'Select wing')}</Text>
          <Chips
            value={selectedWing}
            onChange={(w: string) => {
              setSelectedWing(w);
              setSelectedFloor('ALL');
            }}
            options={[
              { key: 'ALL', label: tr('सभी विंग', 'सर्व विंग', 'All wings') },
              ...activeBuilding.wings.map((w) => ({ key: w, label: `${tr('विंग', 'विंग', 'Wing')} ${w}` })),
            ]}
          />
        </View>
      ) : null}

      {floorsForWing.length > 1 ? (
        <View style={styles.filterBlock}>
          <Text style={text.caption}>{tr('मंजिल चुनें', 'मजला निवडा', 'Select floor')}</Text>
          <Chips
            value={selectedFloor}
            onChange={setSelectedFloor}
            options={[
              { key: 'ALL', label: tr('सभी मंजिल', 'सर्व मजले', 'All floors') },
              ...floorsForWing.map((fl) => ({ key: fl, label: `${tr('मंजिल', 'मजला', 'Floor')} ${fl}` })),
            ]}
          />
        </View>
      ) : null}

      {visibleFlats.map((flat) => {
        const logStatus = flat.latestTodayLog?.visitStatus;
        return (
          <Card key={flat.family.id} tone={flat.completedToday ? 'green' : undefined}>
            <View style={styles.row}>
              <View style={[styles.flatBadge, flat.completedToday && styles.flatBadgeDone]}>
                <Text style={[text.label, { color: flat.completedToday ? color.greenText : color.ink }]}>
                  {flat.flatLabel}
                </Text>
              </View>
              <View style={styles.flex}>
                <Text style={text.heading} numberOfLines={1}>
                  {flat.family.headName}
                </Text>
                <Text style={text.caption} numberOfLines={1}>
                  {tr('विंग', 'विंग', 'Wing')} {flat.wingLabel} · {tr('मंजिल', 'मजला', 'Fl')} {flat.floorLabel} · {flat.members.length || flat.family.totalMembers}{' '}
                  {tr('सदस्य', 'सदस्य', 'Members')}
                </Text>
              </View>
              {logStatus ? (
                <StatusPill tone={statusTone(logStatus)} icon={logStatus === 'Completed' ? CheckCircle2 : undefined} label={logStatus} />
              ) : null}
            </View>

            <View style={styles.actions}>
              <View style={styles.flex}>
                <Button
                  label={tr('परिवार खोलें', 'कुटुंब उघडा', 'Open family')}
                  icon={FolderOpen}
                  variant="secondary"
                  onPress={() => onOpenFamily(flat.family.houseNumber, flat.family.headName)}
                />
              </View>
              <View style={styles.flex}>
                <Button
                  label={flat.completedToday ? tr('फिर से दर्ज', 'पुन्हा नोंदवा', 'Log again') : tr('भेंट दर्ज करें', 'भेट नोंदवा', 'Log visit')}
                  icon={ClipboardCheck}
                  variant={flat.completedToday ? 'secondary' : 'primary'}
                  onPress={() => onLogFlatVisit(flat, activeBuilding.broadcastId)}
                />
              </View>
            </View>
          </Card>
        );
      })}
    </View>
  );
};

const styles = StyleSheet.create({
  wrap: { gap: space.md },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  titleLine: { flexDirection: 'row', alignItems: 'center', gap: space.xs },
  flex: { flex: 1 },
  iconBox: {
    width: touch,
    height: touch,
    borderRadius: radius.control,
    backgroundColor: color.accentSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  backBtn: {
    width: 40,
    height: 40,
    borderRadius: radius.control,
    backgroundColor: color.accentSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  flatBadge: {
    minWidth: 52,
    minHeight: 40,
    paddingHorizontal: space.xs,
    borderRadius: radius.control,
    borderWidth: 1,
    borderColor: color.line,
    backgroundColor: color.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  flatBadgeDone: {
    backgroundColor: color.greenSoft,
    borderColor: color.greenLine,
  },
  progressWrap: { marginTop: space.sm },
  barTrack: {
    height: 8,
    borderRadius: 4,
    backgroundColor: color.surface,
    borderWidth: 1,
    borderColor: color.line,
    overflow: 'hidden',
  },
  barFill: { height: '100%', borderRadius: 4 },
  demoRow: { flexDirection: 'row', flexWrap: 'wrap', gap: space.xs, marginTop: space.sm },
  filterBlock: { gap: space.xs },
  actions: { flexDirection: 'row', gap: space.sm, marginTop: space.md },
});
