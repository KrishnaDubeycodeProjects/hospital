/**
 * Role-based bottom navigation — icon + short label, 48 dp+ targets, active = tinted pill.
 *   ASHA: My Priorities · Families · Nearby (500m Location) · Meetings · Me
 *   ANM : Today · ASHA · Session · Me
 *   CHO : Performance · Referrals · ASHA · Me
 */
import React from 'react';
import { View, Text, Pressable, StyleSheet } from 'react-native';
import {
  CalendarCheck,
  CalendarDays,
  Users,
  Compass,
  UserRound,
  ClipboardList,
  QrCode,
  Route,
  ChartColumn,
  type LucideIcon,
} from 'lucide-react-native';
import { UserRole } from '../context/AuthContext';
import { color, radius, icon as iconSize, useTr } from '../ui';

export type TabKey =
  | 'today'
  | 'families'
  | 'meetings'
  | 'me'
  | 'anmQueue'
  | 'anmWorkers'
  | 'anmSession'
  | 'choPerformance'
  | 'choReferrals'
  | 'choWorkers';

export function homeTabFor(role: UserRole): TabKey {
  return role === 'CHO' ? 'choPerformance' : role === 'ANM' ? 'anmQueue' : 'today';
}

interface BottomNavProps {
  role: UserRole;
  activeTab: TabKey;
  onTabChange: (tab: TabKey) => void;
  onNearbyPress?: () => void;
  onAddPress?: () => void;
  badges?: Partial<Record<TabKey, number>>;
}

export const BottomNav: React.FC<BottomNavProps> = ({
  role,
  activeTab,
  onTabChange,
  onNearbyPress,
  onAddPress,
  badges = {},
}) => {
  const tr = useTr();

  const tabs: { key: TabKey; label: string; icon: LucideIcon }[] =
    role === 'CHO'
      ? [
          { key: 'choPerformance', label: tr('Performance', 'कामगिरी'), icon: ChartColumn },
          { key: 'choReferrals', label: tr('Referrals', 'संदर्भ'), icon: Route },
          { key: 'choWorkers', label: tr('ASHA', 'आशा'), icon: Users },
          { key: 'me', label: tr('Me', 'मी'), icon: UserRound },
        ]
      : role === 'ANM'
      ? [
          { key: 'anmQueue', label: tr('Today', 'आज'), icon: ClipboardList },
          { key: 'anmWorkers', label: tr('ASHA', 'आशा'), icon: Users },
          { key: 'anmSession', label: tr('Session', 'सत्र'), icon: QrCode },
          { key: 'me', label: tr('Me', 'मी'), icon: UserRound },
        ]
      : [
          { key: 'today', label: tr('Priorities', 'प्राधान्ये'), icon: CalendarCheck },
          { key: 'families', label: tr('Families', 'कुटुंबे'), icon: Users },
          { key: 'meetings', label: tr('Meetings', 'बैठका'), icon: CalendarDays },
          { key: 'me', label: tr('Me', 'मी'), icon: UserRound },
        ];

  const renderTab = (t: { key: TabKey; label: string; icon: LucideIcon }) => {
    const active = t.key === activeTab;
    const Icon = t.icon;
    const badge = badges[t.key];
    return (
      <Pressable
        key={t.key}
        onPress={() => onTabChange(t.key)}
        accessibilityRole="tab"
        accessibilityState={{ selected: active }}
        accessibilityLabel={t.label}
        style={styles.tab}
      >
        <View style={[styles.iconPill, active && styles.iconPillActive]}>
          <Icon size={iconSize.lg} color={active ? color.accent : color.muted} strokeWidth={active ? 2.4 : iconSize.stroke} />
          {badge ? (
            <View style={styles.badge}>
              <Text style={styles.badgeText}>{badge > 99 ? '99+' : badge}</Text>
            </View>
          ) : null}
        </View>
        <Text style={[styles.label, active && styles.labelActive]} numberOfLines={2}>
          {t.label}
        </Text>
      </Pressable>
    );
  };

  const centerAction = onNearbyPress || onAddPress;
  const showCenter = role === 'ASHA' && !!centerAction;
  const left = showCenter ? tabs.slice(0, 2) : tabs;
  const right = showCenter ? tabs.slice(2) : [];

  return (
    <View style={styles.bar}>
      {left.map(renderTab)}
      {showCenter ? (
        <Pressable
          onPress={centerAction}
          accessibilityRole="button"
          accessibilityLabel={tr('Nearby', 'जवळपास')}
          style={({ pressed }) => [styles.addWrap, pressed && { transform: [{ scale: 0.95 }] }]}
        >
          <View style={styles.addButton}>
            <Compass size={24} color={color.white} strokeWidth={2.2} />
          </View>
        </Pressable>
      ) : null}
      {right.map(renderTab)}
    </View>
  );
};

const styles = StyleSheet.create({
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: color.surface,
    borderTopWidth: 1,
    borderTopColor: color.line,
    paddingHorizontal: 4,
    paddingTop: 6,
    paddingBottom: 10,
    minHeight: 68,
  },
  tab: {
    flex: 1,
    minWidth: 0,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3,
    minHeight: 52,
    paddingHorizontal: 2,
  },
  iconPill: {
    width: 48,
    height: 32,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconPillActive: {
    backgroundColor: color.accentSoft,
  },
  badge: {
    position: 'absolute',
    top: 0,
    right: 2,
    minWidth: 18,
    height: 18,
    borderRadius: 9,
    backgroundColor: color.red,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 4,
    borderWidth: 1.5,
    borderColor: color.surface,
  },
  badgeText: {
    color: color.white,
    fontSize: 10,
    fontWeight: '800',
  },
  label: {
    fontSize: 11,
    fontWeight: '700',
    color: color.muted,
    lineHeight: 14,
    textAlign: 'center',
    flexShrink: 1,
  },
  labelActive: {
    color: color.accentPressed,
  },
  addWrap: {
    width: 68,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: -18,
  },
  addButton: {
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: color.accent,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 3,
    borderColor: color.surface,
    elevation: 4,
  },
});
