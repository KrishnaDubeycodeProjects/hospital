/** Household quick-view sheet (opened from a grid dot). Same props as before. */
import React from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { Home, Users, CalendarClock, CalendarCheck, ChevronRight, MapPin, CreditCard } from 'lucide-react-native';
import { HouseholdDot } from './DotGrid';
import { StatusBadge } from './StatusBadge';
import { formatLocationBreadcrumb, formatTileLabel } from '../services/locationHeatmap';
import { Sheet, ListRow, Button, IconBadge, color, space, text, tabularNum, useTr } from '../ui';

interface FamilyBottomSheetProps {
  dot: HouseholdDot | null;
  onClose: () => void;
  onViewMembers: (dot: HouseholdDot) => void;
}

export const FamilyBottomSheet: React.FC<FamilyBottomSheetProps> = ({ dot, onClose, onViewMembers }) => {
  const tr = useTr();
  if (!dot) return null;

  const locationSummary = formatLocationBreadcrumb(dot, {
    wingPrefix: tr('Wing', 'विंग'),
    floorPrefix: tr('Floor', 'मजला'),
    flatPrefix: tr('Flat', 'फ्लॅट'),
    housePrefix: tr('House', 'घर'),
  });

  const rationSummary = dot.rationCardType || (dot.bplCard != null ? (dot.bplCard ? 'BPL' : tr('Non-BPL', 'बिगर-BPL')) : null);

  return (
    <Sheet
      visible={!!dot}
      scrollable
      onClose={onClose}
      closeLabel={tr('Close', 'बंद करा')}
      title={dot.flatUnitNumber ? `${tr('Flat', 'फ्लॅट')} ${formatTileLabel(dot)}` : `${tr('House', 'घर')} ${dot.houseNo}`}
    >
      <View style={styles.head}>
        <IconBadge icon={Home} tone="accent" size="lg" />
        <View style={styles.headText}>
          <Text style={text.title} numberOfLines={1}>
            {dot.familyName}
          </Text>
          <StatusBadge type={dot.status} />
        </View>
      </View>

      <View style={styles.rows}>
        {locationSummary ? (
          <ListRow icon={MapPin} tone="accent" title={tr('Location', 'ठिकाण')} subtitle={locationSummary} />
        ) : null}
        <ListRow
          icon={Users}
          tone="neutral"
          title={tr('Members', 'सदस्य')}
          right={<Text style={[text.heading, tabularNum]}>{dot.totalMembers}</Text>}
        />
        <ListRow
          icon={CalendarCheck}
          tone="neutral"
          title={tr('Last visit', 'मागील भेट')}
          right={<Text style={styles.value}>{dot.lastVisited || '—'}</Text>}
        />
        {rationSummary || dot.toiletType || dot.waterSource ? (
          <ListRow
            icon={CreditCard}
            tone="neutral"
            title={tr('Sanitation & ration', 'स्वच्छता व रेशन')}
            subtitle={[dot.toiletType, dot.waterSource, rationSummary].filter(Boolean).join(' · ')}
          />
        ) : null}
        <ListRow
          icon={CalendarClock}
          tone="neutral"
          title={tr('Next visit', 'पुढील भेट')}
          right={<Text style={styles.value}>{dot.nextVisit || '—'}</Text>}
        />
      </View>

      <Button label={tr('View members', 'सदस्य पहा')} icon={ChevronRight} onPress={() => onViewMembers(dot)} />
    </Sheet>
  );
};

const styles = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  headText: { flex: 1, gap: space.sm },
  rows: { gap: space.sm },
  value: { ...text.label, ...tabularNum, color: color.text, maxWidth: 140, textAlign: 'right' },
});
