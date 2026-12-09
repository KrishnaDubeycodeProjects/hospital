/**
 * Slim top bar: emblem · app name · connectivity pill · cadre badge.
 * Language and settings live in the Me tab; sync detail lives in the Sync tab.
 */
import React from 'react';
import { View, Text, StyleSheet, Image, Platform, Pressable } from 'react-native';
import { Wifi, CloudOff, RefreshCw, Shield } from 'lucide-react-native';
import { useAuth } from '../context/AuthContext';
import { useOfflineData } from '../context/OfflineDataContext';
import { StatusPill, color, space, text, useTr } from '../ui';

interface HeaderProps {
  onRolePress?: () => void;
}

export const Header: React.FC<HeaderProps> = ({ onRolePress }) => {
  const { user } = useAuth();
  const { isSyncing, isOnline } = useOfflineData();
  const tr = useTr();

  const logoSource =
    Platform.OS === 'web'
      ? { uri: '/aarogya_flow_icon_transparent_hd.png' }
      : require('../../assets/aarogya_flow_icon_transparent_hd.png');

  const cadre = user.role === 'CHO' ? tr('CHO', 'सीएचओ') : user.role === 'ANM' ? tr('ANM', 'एएनएम') : tr('ASHA', 'आशा');

  return (
    <View style={styles.container}>
      <View style={styles.brand}>
        <View style={styles.logoSquircle}>
          <Image source={logoSource} style={styles.logo} resizeMode="contain" />
        </View>
        <Text style={text.heading} numberOfLines={1}>
          {tr('AarogyaFlow', 'आरोग्यफ्लो')}
        </Text>
      </View>

      <View style={styles.right}>
        {isSyncing ? (
          <StatusPill tone="accent" icon={RefreshCw} label={tr('Updating', 'अपडेट होत आहे')} />
        ) : (
          <StatusPill tone={isOnline ? 'green' : 'amber'} icon={isOnline ? Wifi : CloudOff} label={isOnline ? tr('Online', 'ऑनलाइन') : tr('Offline', 'ऑफलाइन')} />
        )}
        <Pressable onPress={onRolePress} accessibilityRole="button" accessibilityLabel={cadre} style={styles.cadre} hitSlop={6}>
          <Shield size={13} color={color.accent} strokeWidth={2.2} />
          <Text style={styles.cadreText} numberOfLines={1}>{cadre}</Text>
        </Pressable>
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    minHeight: 56,
    paddingHorizontal: space.lg,
    paddingVertical: space.xs,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.sm,
    backgroundColor: color.surface,
    borderBottomWidth: 1,
    borderBottomColor: color.line,
  },
  brand: { flexDirection: 'row', alignItems: 'center', gap: space.sm, flexShrink: 1, minWidth: 0 },
  // Brand logo: clear emblem
  logoSquircle: {
    width: 34,
    height: 34,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  logo: { width: '100%', height: '100%' },
  right: { flexDirection: 'row', alignItems: 'center', gap: space.xs, flexShrink: 0 },
  cadre: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    minHeight: 32,
    paddingHorizontal: 10,
    borderRadius: 999,
    backgroundColor: color.accentSoft,
  },
  cadreText: { fontSize: 12, fontWeight: '800', color: color.accentPressed, lineHeight: 17 },
});
