/**
 * Profile (मी) hub — server-loaded profile (read-only) + settings:
 * Language · Voice & Packs · Change Password · Meetings & Uploads · Training · Log out.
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

const MIN_PASSWORD_LENGTH = 8;

export const ProfileScreen: React.FC<{ onOpenMeetings?: () => void; onOpenVoiceSettings?: () => void }> = ({
  onOpenMeetings,
  onOpenVoiceSettings,
}) => {
  const { user, isOfflineSession, mustChangePassword, changePassword, logout } = useAuth();
  const { families } = useOfflineData();
  const householdCount = user.role === 'ASHA' ? families.length : user.householdCount;
  const { language, setLanguage, ttsEnabled, setTtsEnabled } = useLanguage();
  const tr = useTr();
  const [coursesOpen, setCoursesOpen] = useState(false);
  const [confirmLogout, setConfirmLogout] = useState(false);
  const [pwdOpen, setPwdOpen] = useState(false);
  const [curPwd, setCurPwd] = useState('');
  const [newPwd, setNewPwd] = useState('');
  const [confirmPwd, setConfirmPwd] = useState('');
  const [pwdMsg, setPwdMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pwdSaving, setPwdSaving] = useState(false);

  // Squircle logo animations (preserved)
  const zoomScale = useRef(new Animated.Value(0.3)).current;
  const zoomOpacity = useRef(new Animated.Value(0)).current;
  const pulseScale = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    Animated.parallel([
      Animated.spring(zoomScale, { toValue: 1, friction: 5, tension: 40, useNativeDriver: true }),
      Animated.timing(zoomOpacity, { toValue: 1, duration: 450, easing: Easing.out(Easing.ease), useNativeDriver: true }),
    ]).start(() => {
      Animated.loop(
        Animated.sequence([
          Animated.timing(pulseScale, { toValue: 1.06, duration: 1200, easing: Easing.inOut(Easing.sin), useNativeDriver: true }),
          Animated.timing(pulseScale, { toValue: 1.0, duration: 1200, easing: Easing.inOut(Easing.sin), useNativeDriver: true }),
        ])
      ).start();
    });
  }, [zoomScale, zoomOpacity, pulseScale]);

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

  const area = [user.blockName, user.districtName].filter(Boolean).join(' · ');

  const newPwdTooShort = newPwd.length > 0 && newPwd.length < MIN_PASSWORD_LENGTH;
  const newPwdError = newPwdTooShort
    ? tr('Password must be at least 8 characters.', 'पासवर्ड किमान ८ अक्षरांचा असावा.')
    : null;
  const confirmPwdError =
    confirmPwd.length > 0 && confirmPwd !== newPwd
      ? tr('Passwords do not match.', 'नवीन पासवर्ड जुळत नाही.')
      : null;

  const handleSavePassword = async () => {
    setPwdMsg(null);
    if (!curPwd.trim()) {
      setPwdMsg({ ok: false, text: tr('Enter your current password.', 'सध्याचा पासवर्ड टाका.') });
      return;
    }
    if (newPwd.length < MIN_PASSWORD_LENGTH) {
      setPwdMsg({
        ok: false,
        text: tr('New password must be at least 8 characters.', 'नवीन पासवर्ड किमान ८ अक्षरांचा असावा.'),
      });
      return;
    }
    if (newPwd === curPwd) {
      setPwdMsg({
        ok: false,
        text: tr('New password must be different from your current password.', 'नवीन पासवर्ड सध्याच्या पासवर्डपेक्षा वेगळा असावा.'),
      });
      return;
    }
    if (newPwd !== confirmPwd) {
      setPwdMsg({
        ok: false,
        text: tr('New password and confirmation do not match.', 'नवीन पासवर्ड आणि पुष्टी जुळत नाहीत.'),
      });
      return;
    }
    setPwdSaving(true);
    try {
      const res = await changePassword(curPwd, newPwd);
      setPwdMsg({ ok: res.success, text: res.message });
      if (res.success) {
        setCurPwd('');
        setNewPwd('');
        setConfirmPwd('');
      }
    } finally {
      setPwdSaving(false);
    }
  };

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
            title={tr('Language & Voice Settings', 'भाषा आणि आवाज सेटिंग्ज')}
            subtitle={tr('English & Marathi packs, speed & sample', 'इंग्रजी व मराठी पॅक, वेग आणि नमुना')}
            onPress={onOpenVoiceSettings}
            right={<ChevronRight size={20} color={color.faint} strokeWidth={2} />}
          />
        ) : null}
        <ListRow
          icon={KeyRound}
          tone={mustChangePassword ? 'amber' : 'neutral'}
          title={tr('Change Password', 'पासवर्ड बदला')}
          subtitle={
            mustChangePassword
              ? tr('Temporary password active — please update', 'तात्पुरता पासवर्ड आहे — कृपया बदला')
              : tr('Minimum 8 characters', 'किमान ८ अक्षरे')
          }
          onPress={() => {
            setPwdMsg(null);
            setCurPwd('');
            setNewPwd('');
            setConfirmPwd('');
            setPwdOpen(true);
          }}
          right={<ChevronRight size={20} color={color.faint} strokeWidth={2} />}
        />
        {user.role === 'ASHA' && onOpenMeetings ? (
          <ListRow
            icon={Users}
            title={tr('Meetings & Uploads', 'बैठका व अपलोड')}
            subtitle={tr('Meetings, pending uploads', 'बैठका, पाठवणे बाकी नोंदी')}
            onPress={onOpenMeetings}
          />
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
          <Text style={[text.caption, styles.center]}>
            {tr('Saved records not yet uploaded stay safely on this phone.', 'पाठवणे बाकी असलेल्या नोंदी या फोनमध्ये सुरक्षित राहतील.')}
          </Text>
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
        scrollable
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
            onChangeText={(v) => { setCurPwd(v); setPwdMsg(null); }}
            secureTextEntry
            autoCapitalize="none"
          />
          <Field
            label={tr('New Password (min 8 chars)', 'नवीन पासवर्ड (किमान ८ अक्षरे)')}
            value={newPwd}
            onChangeText={(v) => { setNewPwd(v); setPwdMsg(null); }}
            secureTextEntry
            autoCapitalize="none"
            error={newPwdError}
            helper={tr('Use at least 8 characters.', 'किमान ८ अक्षरे वापरा.')}
          />
          <Field
            label={tr('Confirm New Password', 'नवीन पासवर्डची पुष्टी करा')}
            value={confirmPwd}
            onChangeText={(v) => { setConfirmPwd(v); setPwdMsg(null); }}
            secureTextEntry
            autoCapitalize="none"
            error={confirmPwdError}
          />
          <Button
            label={tr('Update Password', 'पासवर्ड अपडेट करा')}
            icon={KeyRound}
            loading={pwdSaving}
            onPress={handleSavePassword}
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
  avatarSquircle: {
    width: 92,
    height: 92,
    alignItems: 'center',
    justifyContent: 'center',
  },
  logo: { width: 88, height: 88 },
  confirmRow: { flexDirection: 'row', flexWrap: 'wrap', gap: space.md, marginTop: space.lg },
});
