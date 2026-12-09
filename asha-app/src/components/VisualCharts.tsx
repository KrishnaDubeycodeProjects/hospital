/**
 * Visual-First Data Charts & Predictable Stepper Primitives
 *
 * Implements the 80% Visual / 20% Concise Numbers architecture:
 *  - MetricStrip: Bold tabular numbers + icon + short 1-3 word label (tactile & clickable)
 *  - StackedBarChart: Proportional segmented ratio bar with bold numeric breakdown
 *  - MiniColumnChart: Vertical numeric column bars with crisp labels (no heavy chart deps)
 *  - StepProgressTrack: Predictable node-and-line stepper for multi-step flows & timelines
 */
import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Check, type LucideIcon } from 'lucide-react-native';
import { color, radius, space, tabularNum } from '../ui/theme';

export interface MetricItem {
  key: string;
  value: number | string;
  label: string;
  icon: LucideIcon;
  tone?: 'accent' | 'green' | 'amber' | 'red' | 'neutral';
  active?: boolean;
  onPress?: () => void;
}

const TONE_MAP = {
  accent: { fg: color.accent, bg: color.accentSoft, border: color.accentLine, text: color.accentPressed },
  green: { fg: color.green, bg: color.greenSoft, border: color.greenLine, text: color.greenText },
  amber: { fg: color.amber, bg: color.amberSoft, border: color.amberLine, text: color.amberText },
  red: { fg: color.red, bg: color.redSoft, border: color.redLine, text: color.redText },
  neutral: { fg: color.muted, bg: color.canvas, border: color.line, text: color.ink },
};

export const MetricStrip: React.FC<{ items: MetricItem[] }> = ({ items }) => (
  <View style={styles.stripRow}>
    {items.map((item) => {
      const Icon = item.icon;
      const pal = TONE_MAP[item.tone || 'neutral'];
      const Wrapper: React.ComponentType<any> = item.onPress ? Pressable : View;
      return (
        <Wrapper
          key={item.key}
          onPress={item.onPress}
          accessibilityRole={item.onPress ? 'button' : undefined}
          accessibilityLabel={`${item.label}: ${item.value}`}
          style={({ pressed }: { pressed?: boolean }) => [
            styles.metricTile,
            item.active && { borderColor: pal.fg, backgroundColor: pal.bg, borderWidth: 1.5 },
            pressed && { opacity: 0.8 },
          ]}
        >
          <View style={[styles.metricIconWrap, { backgroundColor: pal.bg }]}>
            <Icon size={15} color={pal.fg} strokeWidth={2.2} />
          </View>
          <Text style={[styles.metricValue, tabularNum, { color: item.tone && item.tone !== 'neutral' ? pal.text : color.ink }]} numberOfLines={1}>
            {item.value}
          </Text>
          <Text style={styles.metricLabel} numberOfLines={1}>
            {item.label}
          </Text>
        </Wrapper>
      );
    })}
  </View>
);

export interface StackedSegment {
  key: string;
  label: string;
  value: number;
  tone: 'accent' | 'green' | 'amber' | 'red' | 'neutral';
  onPress?: () => void;
}

export const StackedBarChart: React.FC<{
  title?: string;
  totalLabel?: string;
  segments: StackedSegment[];
}> = ({ title, totalLabel, segments }) => {
  const total = segments.reduce((sum, s) => sum + Math.max(0, s.value), 0);
  return (
    <View style={styles.chartCard}>
      {(title || totalLabel) ? (
        <View style={styles.chartHeader}>
          {title ? <Text style={styles.chartTitle}>{title}</Text> : <View />}
          {totalLabel ? <Text style={[styles.chartTotal, tabularNum]}>{totalLabel}</Text> : null}
        </View>
      ) : null}

      <View style={styles.barTrack}>
        {total === 0 ? (
          <View style={[styles.barSeg, { flex: 1, backgroundColor: color.line }]} />
        ) : (
          segments
            .filter((s) => s.value > 0)
            .map((s) => (
              <View
                key={s.key}
                style={[
                  styles.barSeg,
                  {
                    flex: s.value,
                    backgroundColor: TONE_MAP[s.tone].fg,
                  },
                ]}
              />
            ))
        )}
      </View>

      <View style={styles.legendRow}>
        {segments.map((s) => {
          const pal = TONE_MAP[s.tone];
          const Wrapper: React.ComponentType<any> = s.onPress ? Pressable : View;
          return (
            <Wrapper
              key={s.key}
              onPress={s.onPress}
              style={styles.legendItem}
            >
              <View style={[styles.legendDot, { backgroundColor: pal.fg }]} />
              <Text style={[styles.legendNum, tabularNum]}>{s.value}</Text>
              <Text style={styles.legendLbl} numberOfLines={1}>
                {s.label}
              </Text>
            </Wrapper>
          );
        })}
      </View>
    </View>
  );
};

export interface ColumnBarDatum {
  key: string;
  label: string;
  value: number;
  tone?: 'accent' | 'green' | 'amber' | 'red' | 'neutral';
  onPress?: () => void;
}

export const MiniColumnChart: React.FC<{
  title?: string;
  data: ColumnBarDatum[];
  height?: number;
}> = ({ title, data, height = 72 }) => {
  const maxVal = Math.max(1, ...data.map((d) => d.value));
  return (
    <View style={styles.chartCard}>
      {title ? <Text style={styles.chartTitle}>{title}</Text> : null}
      <View style={[styles.colChartWrap, { minHeight: height + 40 }]}>
        {data.map((d) => {
          const pal = TONE_MAP[d.tone || 'accent'];
          const barH = d.value <= 0 ? 4 : Math.max(10, Math.round((d.value / maxVal) * height));
          const Wrapper: React.ComponentType<any> = d.onPress ? Pressable : View;
          return (
            <Wrapper
              key={d.key}
              onPress={d.onPress}
              style={styles.colItem}
            >
              <Text style={[styles.colValue, tabularNum, { color: pal.text }]}>{d.value}</Text>
              <View style={[styles.colTrack, { height }]}>
                <View style={[styles.colFill, { height: barH, backgroundColor: pal.fg }]} />
              </View>
              <Text style={styles.colLabel} numberOfLines={1}>
                {d.label}
              </Text>
            </Wrapper>
          );
        })}
      </View>
    </View>
  );
};

export interface StepNode {
  key: string;
  label: string;
  status: 'done' | 'active' | 'overdue' | 'pending';
  onPress?: () => void;
}

export const StepProgressTrack: React.FC<{ steps: StepNode[] }> = ({ steps }) => (
  <View style={styles.stepRow}>
    {steps.map((s, idx) => {
      const done = s.status === 'done';
      const active = s.status === 'active';
      const overdue = s.status === 'overdue';
      const circleBg = done
        ? color.green
        : overdue
        ? color.red
        : active
        ? color.accent
        : color.surface;
      const circleBorder = done
        ? color.green
        : overdue
        ? color.red
        : active
        ? color.accent
        : color.line;
      const Wrapper: React.ComponentType<any> = s.onPress ? Pressable : View;

      return (
        <React.Fragment key={s.key}>
          <Wrapper onPress={s.onPress} style={styles.stepNode}>
            <View style={[styles.stepCircle, { backgroundColor: circleBg, borderColor: circleBorder }]}>
              {done ? (
                <Check size={14} color="#FFF" strokeWidth={2.6} />
              ) : (
                <Text
                  style={[
                    styles.stepNum,
                    (active || overdue) && { color: '#FFF' },
                  ]}
                >
                  {idx + 1}
                </Text>
              )}
            </View>
            <Text
              style={[
                styles.stepLbl,
                active && { color: color.accentPressed, fontWeight: '800' },
                done && { color: color.greenText },
                overdue && { color: color.redText },
              ]}
              numberOfLines={1}
            >
              {s.label}
            </Text>
          </Wrapper>
          {idx < steps.length - 1 ? (
            <View
              style={[
                styles.stepLine,
                done && { backgroundColor: color.green },
              ]}
            />
          ) : null}
        </React.Fragment>
      );
    })}
  </View>
);

const styles = StyleSheet.create({
  stripRow: {
    flexDirection: 'row',
    gap: space.sm,
  },
  metricTile: {
    flex: 1,
    backgroundColor: color.surface,
    borderRadius: radius.card,
    borderWidth: 1,
    borderColor: color.line,
    paddingVertical: 10,
    paddingHorizontal: 8,
    alignItems: 'center',
    gap: 3,
  },
  metricIconWrap: {
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  metricValue: {
    fontSize: 20,
    fontWeight: '800',
    color: color.ink,
  },
  metricLabel: {
    fontSize: 11,
    fontWeight: '700',
    color: color.muted,
  },
  chartCard: {
    backgroundColor: color.surface,
    borderRadius: radius.card,
    borderWidth: 1,
    borderColor: color.line,
    padding: 12,
    gap: 8,
  },
  chartHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  chartTitle: {
    fontSize: 12,
    fontWeight: '800',
    color: color.ink,
    textTransform: 'uppercase',
    letterSpacing: 0.4,
  },
  chartTotal: {
    fontSize: 13,
    fontWeight: '800',
    color: color.accent,
  },
  barTrack: {
    height: 10,
    borderRadius: 5,
    backgroundColor: color.canvas,
    flexDirection: 'row',
    overflow: 'hidden',
    gap: 2,
  },
  barSeg: {
    height: '100%',
    borderRadius: 4,
  },
  legendRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 12,
    alignItems: 'center',
  },
  legendItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  legendDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  legendNum: {
    fontSize: 14,
    fontWeight: '800',
    color: color.ink,
  },
  legendLbl: {
    fontSize: 11,
    fontWeight: '600',
    color: color.muted,
  },
  colChartWrap: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 8,
    paddingTop: 4,
  },
  colItem: {
    flex: 1,
    alignItems: 'center',
    gap: 4,
  },
  colValue: {
    fontSize: 13,
    fontWeight: '800',
  },
  colTrack: {
    width: '100%',
    maxWidth: 34,
    justifyContent: 'flex-end',
    backgroundColor: color.canvas,
    borderRadius: 6,
    overflow: 'hidden',
  },
  colFill: {
    width: '100%',
    borderRadius: 6,
  },
  colLabel: {
    fontSize: 10,
    fontWeight: '700',
    color: color.muted,
  },
  stepRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 6,
  },
  stepNode: {
    alignItems: 'center',
    gap: 4,
    minWidth: 52,
  },
  stepCircle: {
    width: 28,
    height: 28,
    borderRadius: 14,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepNum: {
    fontSize: 12,
    fontWeight: '800',
    color: color.muted,
  },
  stepLbl: {
    fontSize: 11,
    fontWeight: '600',
    color: color.muted,
  },
  stepLine: {
    flex: 1,
    height: 2,
    backgroundColor: color.line,
    marginBottom: 16,
  },
});
