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
        <Text style={styles.brandTitle} numberOfLines={1}>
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
          <Shield size={12} color={color.accent} strokeWidth={2.2} />
          <Text style={styles.cadreText} numberOfLines={1}>{cadre}</Text>
        </Pressable>
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    minHeight: 42,
    paddingHorizontal: space.md,
    paddingVertical: 4,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.sm,
    backgroundColor: color.surface,
    borderBottomWidth: 1,
    borderBottomColor: color.line,
  },
  brand: { flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 1, minWidth: 0 },
  // Brand logo: compact emblem
  logoSquircle: {
    width: 26,
    height: 26,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  brandTitle: { fontSize: 15, fontWeight: '800', color: color.ink, lineHeight: 20 },
  logo: { width: '100%', height: '100%' },
  right: { flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 0 },
  cadre: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    minHeight: 26,
    paddingHorizontal: 8,
    borderRadius: 999,
    backgroundColor: color.accentSoft,
  },
  cadreText: { fontSize: 11, fontWeight: '800', color: color.accentPressed, lineHeight: 15 },
});
