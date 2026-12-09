/**
 * मैं (Me) hub — server-loaded profile (read-only) + settings rows:
 * भाषा · आवाज़ · बैठकें · प्रशिक्षण · लॉगआउट.
 *
 * Preserved brand treatment: white squircle logo (borderRadius 24, #FFFFFF) with the entry
 * spring zoom, ambient breathing pulse and tap-zoom spring.
 */
import React, { useEffect, useRef, useState } from 'react';
import { View, Text, StyleSheet, Pressable, Image, Platform, Animated, Easing, Switch } from 'react-native';
import {
  Languages,
  Volume2,
  VolumeX,
  Users,
  GraduationCap,
  LogOut,
  MapPin,
  Phone,
  House,
  ShieldCheck,
  UserRound,
  ChevronDown,
  ChevronUp,
  ChevronRight,
  KeyRound,
  CloudOff,
} from 'lucide-react-native';
import { useAuth } from '../context/AuthContext';
import { useOfflineData } from '../context/OfflineDataContext';
import { useLanguage } from '../context/LanguageContext';
import { NhmCoursesCard } from '../components/NhmCoursesCard';
import { Screen, Card, ListRow, SectionTitle, Button, StatusPill, Segmented, Field, Sheet, color, space, text, useTr } from '../ui';

export const ProfileScreen: React.FC<{ onOpenMeetings?: () => void; onOpenVoiceSettings?: () => void }> = ({
  onOpenMeetings,
  onOpenVoiceSettings,
}) => {
  const { user, isOfflineSession, mustChangePassword, changePassword, logout } = useAuth();
  const { families } = useOfflineData();
  // ASHA: live count of her registered households on this device (includes families added since
  // login and everything merged from the server); other cadres use the server-reported figure.
  const householdCount = user.role === 'ASHA' ? families.length : user.householdCount;
  const { language, setLanguage, ttsEnabled, setTtsEnabled } = useLanguage();
  const tr = useTr();
  const [coursesOpen, setCoursesOpen] = useState(false);
  const [confirmLogout, setConfirmLogout] = useState(false);
  const [pwdOpen, setPwdOpen] = useState(false);
  const [curPwd, setCurPwd] = useState('');
  const [newPwd, setNewPwd] = useState('');
  const [pwdMsg, setPwdMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pwdSaving, setPwdSaving] = useState(false);

  // Squircle logo animations (preserved)
  const zoomScale = useRef(new Animated.Value(0.3)).current;
  const zoomOpacity = useRef(new Animated.Value(0)).current;
  const pulseScale = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    // 1. Initial spring zoom-in on screen open
    Animated.parallel([
      Animated.spring(zoomScale, { toValue: 1, friction: 5, tension: 40, useNativeDriver: true }),
      Animated.timing(zoomOpacity, { toValue: 1, duration: 450, easing: Easing.out(Easing.ease), useNativeDriver: true }),
    ]).start(() => {
      // 2. Continuous subtle breathing zoom loop
      Animated.loop(
        Animated.sequence([
          Animated.timing(pulseScale, { toValue: 1.06, duration: 1200, easing: Easing.inOut(Easing.sin), useNativeDriver: true }),
          Animated.timing(pulseScale, { toValue: 1.0, duration: 1200, easing: Easing.inOut(Easing.sin), useNativeDriver: true }),
        ])
      ).start();
    });
  }, [zoomScale, zoomOpacity, pulseScale]);

  // Interactive tap zoom effect (preserved)
  const handleAvatarZoomPress = () => {
    Animated.sequence([
      Animated.timing(zoomScale, { toValue: 0.9, duration: 90, useNativeDriver: true }),
      Animated.spring(zoomScale, { toValue: 1.12, friction: 3, tension: 50, useNativeDriver: true }),
      Animated.spring(zoomScale, { toValue: 1.0, friction: 5, useNativeDriver: true }),
    ]).start();
  };

  const logoSource =
    Platform.OS === 'web'
      ? { uri: '/aarogya_flow_icon_transparent_hd.png' }
      : require('../../assets/aarogya_flow_icon_transparent_hd.png');

  const cadre =
    user.role === 'CHO'
      ? tr('Community Health Officer', 'समुदाय आरोग्य अधिकारी')
      : user.role === 'ANM'
      ? tr('ANM', 'एएनएम')
      : tr('ASHA Worker', 'आशा कार्यकर्ती');

  const area = [user.blockName, user.districtName].filter(Boolean).join(' • ');

  return (
    <Screen>
      {/* Profile header */}
      <Card style={styles.headerCard}>
        <Pressable onPress={handleAvatarZoomPress} accessibilityRole="imagebutton" accessibilityLabel={user.name} style={styles.avatarTouch}>
          <Animated.View
            style={[
              styles.avatarSquircle,
              { opacity: zoomOpacity, transform: [{ scale: Animated.multiply(zoomScale, pulseScale) }] },
            ]}
          >
            <Image source={logoSource} style={styles.logo} resizeMode="contain" />
          </Animated.View>
        </Pressable>
        <Text style={[text.title, styles.center]} numberOfLines={2}>
          {user.name || '—'}
        </Text>
        <StatusPill tone="accent" icon={ShieldCheck} label={cadre} />
        {user.workerId ? (
          <Text style={[text.caption, styles.center]}>
            {tr('Worker ID', 'कार्यकर्ता आयडी')}: {user.workerId}
          </Text>
        ) : null}
        {isOfflineSession ? (
          <StatusPill tone="amber" icon={CloudOff} label={tr('Offline session', 'ऑफलाइन सत्र')} />
        ) : null}
      </Card>

      {/* Server-assigned details (read-only) */}
      <View style={styles.list}>
        <ListRow icon={MapPin} title={user.village || '—'} subtitle={area || undefined} />
        <ListRow icon={Phone} tone="neutral" title={user.phone || '—'} />
        {householdCount != null ? (
          <ListRow
            icon={House}
            title={`${householdCount} ${tr(householdCount === 1 ? 'Family' : 'Families', householdCount === 1 ? 'कुटुंब' : 'कुटुंबे')}`}
            subtitle={tr('Assigned households', 'नेमून दिलेली घरे')}
          />
        ) : null}
        {user.assignedAnm ? (
          <ListRow icon={UserRound} tone="neutral" title={user.assignedAnm} subtitle={tr('Supervisor', 'पर्यवेक्षक')} />
        ) : null}
      </View>

      <SectionTitle label={tr('Settings', 'सेटिंग्ज')} />
      <View style={styles.list}>
        <ListRow
          icon={Languages}
          title={tr('Language', 'भाषा')}
          subtitle={language === 'mr' ? 'मराठी' : 'English'}
        />
        <Segmented
          options={[
            { key: 'en', label: 'English' },
            { key: 'mr', label: 'मराठी' },
          ]}
          value={language}
          onChange={setLanguage}
        />
        <ListRow
          icon={ttsEnabled ? Volume2 : VolumeX}
          tone={ttsEnabled ? 'accent' : 'neutral'}
          title={tr('Voice Audio', 'आवाज मार्गदर्शन')}
          subtitle={ttsEnabled ? tr('Enabled', 'चालू') : tr('Disabled', 'बंद')}
          onPress={() => setTtsEnabled(!ttsEnabled)}
          right={
            <Switch
              value={ttsEnabled}
              onValueChange={setTtsEnabled}
              trackColor={{ true: color.accentLine, false: color.line }}
              thumbColor={ttsEnabled ? color.accent : color.faint}
              accessibilityLabel={tr('Voice Audio', 'आवाज मार्गदर्शन')}
            />
          }
        />
        {onOpenVoiceSettings ? (
          <ListRow
            icon={Volume2}
            title={tr('Voice Models & Speech Settings', 'आवाज मॉडेल्स व भाषण सेटिंग्ज')}
            subtitle={tr('English & Marathi offline packs, sample & speed', 'इंग्रजी व मराठी ऑफलाइन पॅक, नमुना व वेग')}
            onPress={onOpenVoiceSettings}
            right={<ChevronRight size={20} color={color.faint} strokeWidth={2} />}
          />
        ) : null}
        <ListRow
          icon={KeyRound}
          tone={mustChangePassword ? 'amber' : 'neutral'}
          title={tr('Change Password', 'पासवर्ड बदला')}
          subtitle={mustChangePassword ? tr('Temporary password active — please update', 'तात्पुरता पासवर्ड आहे — कृपया बदला') : undefined}
          onPress={() => {
            setPwdMsg(null);
            setCurPwd('');
            setNewPwd('');
            setPwdOpen(true);
          }}
          right={<ChevronRight size={20} color={color.faint} strokeWidth={2} />}
        />
        {user.role === 'ASHA' && onOpenMeetings ? (
          <ListRow icon={Users} title={tr('Meetings', 'बैठका')} subtitle={tr('Gram Sabha, VHSNC', 'ग्रामसभा, VHSNC')} onPress={onOpenMeetings} />
        ) : null}
        <ListRow
          icon={GraduationCap}
          title={tr('Training', 'प्रशिक्षण')}
          subtitle={tr('NHM curriculum', 'NHM अभ्यासक्रम')}
          onPress={() => setCoursesOpen((o) => !o)}
          right={coursesOpen ? <ChevronUp size={20} color={color.faint} strokeWidth={2} /> : <ChevronDown size={20} color={color.faint} strokeWidth={2} />}
        />
      </View>
      {coursesOpen ? <NhmCoursesCard /> : null}

      {confirmLogout ? (
        <Card tone="red">
          <Text style={[text.heading, styles.center]}>{tr('Log out?', 'लॉगआउट करायचे?')}</Text>
          <Text style={[text.caption, styles.center]}>{tr('Unsynced data will stay on this device', 'सिंक न झालेला डेटा या फोनमध्ये सुरक्षित राहील')}</Text>
          <View style={styles.confirmRow}>
            <View style={styles.flex}>
              <Button label={tr('Cancel', 'रद्द करा')} variant="secondary" onPress={() => setConfirmLogout(false)} />
            </View>
            <View style={styles.flex}>
              <Button label={tr('Log out', 'लॉगआउट')} icon={LogOut} variant="danger" onPress={() => logout()} />
            </View>
          </View>
        </Card>
      ) : (
        <Button label={tr('Log out', 'लॉगआउट')} icon={LogOut} variant="secondary" onPress={() => setConfirmLogout(true)} />
      )}

      <Sheet
        visible={pwdOpen}
        onClose={() => setPwdOpen(false)}
        title={tr('Change Password', 'पासवर्ड बदला')}
        closeLabel={tr('Close', 'बंद करा')}
      >
        <View style={styles.list}>
          {pwdMsg ? (
            <Card tone={pwdMsg.ok ? 'green' : 'red'}>
              <Text style={[text.body, { color: pwdMsg.ok ? color.greenText : color.redText }]}>{pwdMsg.text}</Text>
            </Card>
          ) : null}
          <Field
            label={tr('Current Password', 'सध्याचा पासवर्ड')}
            value={curPwd}
            onChangeText={setCurPwd}
            secureTextEntry
            autoCapitalize="none"
          />
          <Field
            label={tr('New Password (min 8 chars)', 'नवीन पासवर्ड (किमान ८ अक्षरे)')}
            value={newPwd}
            onChangeText={setNewPwd}
            secureTextEntry
            autoCapitalize="none"
          />
          <Button
            label={tr('Update Password', 'पासवर्ड अपडेट करा')}
            icon={KeyRound}
            loading={pwdSaving}
            onPress={async () => {
              setPwdSaving(true);
              const res = await changePassword(curPwd, newPwd);
              setPwdSaving(false);
              setPwdMsg({ ok: res.success, text: res.message });
              if (res.success) {
                setCurPwd('');
                setNewPwd('');
              }
            }}
          />
        </View>
      </Sheet>
    </Screen>
  );
};

const styles = StyleSheet.create({
  flex: { flex: 1 },
  center: { textAlign: 'center' },
  list: { gap: space.sm },
  headerCard: { alignItems: 'center', gap: space.sm, paddingVertical: space.xl },
  avatarTouch: { alignItems: 'center', justifyContent: 'center', marginBottom: space.sm },
  // Clear avatar logo
  avatarSquircle: {
    width: 92,
    height: 92,
    alignItems: 'center',
    justifyContent: 'center',
  },
  logo: { width: 88, height: 88 },
  confirmRow: { flexDirection: 'row', gap: space.md, marginTop: space.lg },
});
