/**
 * Login — ASHA Worker ID + Password authentication (English & Marathi only).
 * Mobile OTP is removed from routine login; supervisor-assisted recovery and forced
 * first-login password change are supported cleanly.
 */
import React, { useEffect, useRef, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  Image,
  Platform,
  KeyboardAvoidingView,
  Pressable,
  Modal,
} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  UserCheck,
  Lock,
  Eye,
  EyeOff,
  LogIn,
  HelpCircle,
  AlertTriangle,
  CircleCheck,
  CheckSquare,
  Square,
  X,
  KeyRound,
} from 'lucide-react-native';
import { useAuth } from '../context/AuthContext';
import { Button, Card, Field, IconBadge, IconButton, color, radius, space, text } from '../ui';

const LANGUAGE_STORAGE_KEY = '@asha_selected_language';

export const LoginScreen: React.FC = () => {
  const { loginWithWorkerId, requestPasswordReset, rememberedWorkerId } = useAuth();
  const [lang, setLang] = useState<'en' | 'mr'>('en');
  const tr = (en: string, mr: string) => (lang === 'mr' ? mr : en);

  const [workerId, setWorkerId] = useState(rememberedWorkerId || '');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [rememberId, setRememberId] = useState(true);
  const [loadingLogin, setLoadingLogin] = useState(false);
  const [status, setStatus] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Forgot password modal
  const [forgotOpen, setForgotOpen] = useState(false);
  const [forgotWorkerId, setForgotWorkerId] = useState('');
  const [forgotReason, setForgotReason] = useState('');
  const [forgotLoading, setForgotLoading] = useState(false);
  const [forgotStatus, setForgotStatus] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const didInitRememberedRef = useRef(false);

  useEffect(() => {
    if (rememberedWorkerId && !didInitRememberedRef.current && !workerId) {
      didInitRememberedRef.current = true;
      setWorkerId(rememberedWorkerId);
    }
  }, [rememberedWorkerId, workerId]);

  useEffect(() => {
    AsyncStorage.getItem(LANGUAGE_STORAGE_KEY)
      .then((v) => {
        if (v === 'mr' || v === 'en') {
          setLang(v);
        } else {
          setLang('en');
          AsyncStorage.setItem(LANGUAGE_STORAGE_KEY, 'en').catch(() => {});
        }
      })
      .catch(() => {});
  }, []);

  const switchLang = (next: 'en' | 'mr') => {
    setLang(next);
    AsyncStorage.setItem(LANGUAGE_STORAGE_KEY, next).catch(() => {});
  };

  const handleLogin = async () => {
    if (loadingLogin) return;
    setStatus(null);
    const cleanId = workerId.trim().toUpperCase();
    if (!cleanId) {
      setStatus({ type: 'error', text: tr('Enter your ASHA Worker ID.', 'कृपया तुमचा आशा कार्यकर्ता आयडी टाका.') });
      return;
    }
    if (!password) {
      setStatus({ type: 'error', text: tr('Enter your password.', 'कृपया पासवर्ड टाका.') });
      return;
    }
    setLoadingLogin(true);
    const result = await loginWithWorkerId(cleanId, password, rememberId);
    setLoadingLogin(false);
    if (!result.success) {
      setStatus({ type: 'error', text: result.message });
    }
  };

  const handleForgotSubmit = async () => {
    if (forgotLoading) return;
    setForgotStatus(null);
    const idToUse = (forgotWorkerId || workerId).trim().toUpperCase();
    if (!idToUse) {
      setForgotStatus({ type: 'error', text: tr('Enter your Worker ID.', 'कृपया तुमचा कार्यकर्ता आयडी टाका.') });
      return;
    }
    setForgotLoading(true);
    const res = await requestPasswordReset(idToUse, forgotReason);
    setForgotLoading(false);
    setForgotStatus({ type: res.success ? 'success' : 'error', text: res.message });
  };

  const logoSource =
    Platform.OS === 'web'
      ? { uri: '/aarogya_flow_icon_transparent_hd.png' }
      : require('../../assets/aarogya_flow_icon_transparent_hd.png');

  return (
    <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={styles.flex}>
      <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
        {/* Language Selection (English & Marathi only) */}
        <View style={styles.langRow} accessibilityRole="tablist">
          {(['en', 'mr'] as const).map((l) => (
            <Pressable
              key={l}
              onPress={() => switchLang(l)}
              accessibilityRole="tab"
              accessibilityState={{ selected: lang === l }}
              style={[styles.langChip, lang === l && styles.langChipActive]}
            >
              <Text style={[styles.langText, lang === l && styles.langTextActive]}>
                {l === 'mr' ? 'मराठी' : 'English'}
              </Text>
            </Pressable>
          ))}
        </View>

        {/* Brand */}
        <View style={styles.brand}>
          <View style={styles.logoSquircle}>
            <Image source={logoSource} style={styles.logo} resizeMode="contain" />
          </View>
          <Text style={text.title}>{tr('AarogyaFlow', 'आरोग्यफ्लो')}</Text>
          <Text style={text.caption}>{tr('ASHA • ANM • CHO', 'आशा • एएनएम • सीएचओ')}</Text>
        </View>

        <Card>
          <View style={styles.cardHead}>
            <IconBadge icon={UserCheck} tone="accent" />
            <View style={styles.flex}>
              <Text style={text.heading}>{tr('Worker Login', 'कार्यकर्ता लॉगिन')}</Text>
              <Text style={text.caption}>{tr('Sign in with your assigned Worker ID', 'दिलेल्या कार्यकर्ता आयडीने लॉगिन करा')}</Text>
            </View>
          </View>

          {status ? (
            <View
              style={[styles.status, status.type === 'error' ? styles.statusError : styles.statusOk]}
              accessibilityLiveRegion="polite"
            >
              {status.type === 'error' ? (
                <AlertTriangle size={18} color={color.red} strokeWidth={2} />
              ) : (
                <CircleCheck size={18} color={color.green} strokeWidth={2} />
              )}
              <Text style={[text.body, styles.flex, { color: status.type === 'error' ? color.redText : color.greenText }]}>
                {status.text}
              </Text>
            </View>
          ) : null}

          <View style={styles.gap}>
            <Field
              label={tr('ASHA Worker ID', 'आशा कार्यकर्ता आयडी')}
              value={workerId}
              onChangeText={(v) => {
                setWorkerId(v.toUpperCase());
                setStatus(null);
              }}
              autoCapitalize="characters"
              autoCorrect={false}
              placeholder="ASHA-3210"
              right={<UserCheck size={20} color={color.faint} strokeWidth={2} />}
            />

            <Field
              label={tr('Password', 'पासवर्ड')}
              value={password}
              onChangeText={(v) => {
                setPassword(v);
                setStatus(null);
              }}
              secureTextEntry={!showPassword}
              autoCapitalize="none"
              autoCorrect={false}
              returnKeyType="go"
              onSubmitEditing={handleLogin}
              placeholder="••••••••"
              right={
                <Pressable
                  onPress={() => setShowPassword((s) => !s)}
                  accessibilityRole="button"
                  accessibilityLabel={showPassword ? tr('Hide password', 'पासवर्ड लपवा') : tr('Show password', 'पासवर्ड दाखवा')}
                  hitSlop={10}
                  style={styles.eyeBtn}
                >
                  {showPassword ? (
                    <EyeOff size={20} color={color.muted} strokeWidth={2} />
                  ) : (
                    <Eye size={20} color={color.muted} strokeWidth={2} />
                  )}
                </Pressable>
              }
            />

            <View style={styles.optionsRow}>
              <Pressable
                onPress={() => setRememberId((r) => !r)}
                accessibilityRole="checkbox"
                accessibilityState={{ checked: rememberId }}
                style={styles.rememberWrap}
              >
                {rememberId ? (
                  <CheckSquare size={20} color={color.accent} strokeWidth={2} />
                ) : (
                  <Square size={20} color={color.muted} strokeWidth={2} />
                )}
                <Text style={text.body}>{tr('Remember ID', 'आयडी लक्षात ठेवा')}</Text>
              </Pressable>

              <Pressable
                onPress={() => {
                  setForgotWorkerId(workerId);
                  setForgotStatus(null);
                  setForgotOpen(true);
                }}
                accessibilityRole="button"
                style={styles.forgotLink}
              >
                <HelpCircle size={16} color={color.accent} strokeWidth={2} />
                <Text style={[text.label, { color: color.accent }]}>
                  {tr('Forgot Password?', 'पासवर्ड विसरलात?')}
                </Text>
              </Pressable>
            </View>

            <Button
              label={tr('Login', 'लॉगिन करा')}
              icon={LogIn}
              loading={loadingLogin}
              disabled={!workerId.trim() || !password}
              onPress={handleLogin}
            />
          </View>
        </Card>

        <Text style={styles.footnote}>
          {tr(
            'Official Worker IDs and passwords are issued by your CHO or administrator.',
            'अधिकृत कार्यकर्ता आयडी आणि पासवर्ड सीएचओ किंवा प्रशासकांकडून दिले जातात.'
          )}
        </Text>
      </ScrollView>

      {/* Forgot Password Modal */}
      <Modal visible={forgotOpen} transparent animationType="slide" onRequestClose={() => setForgotOpen(false)}>
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
          style={styles.modalWrap}
        >
          <Pressable style={styles.scrim} onPress={() => setForgotOpen(false)} />
          <View style={styles.sheet}>
            <ScrollView
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={false}
              contentContainerStyle={styles.sheetScroll}
            >
              <View style={styles.sheetHead}>
                <View style={styles.sheetTitleRow}>
                  <IconBadge icon={KeyRound} tone="accent" size="sm" />
                  <Text style={[text.heading, styles.sheetTitleText]}>{tr('Password Recovery', 'पासवर्ड पुनर्प्राप्ती')}</Text>
                </View>
                <IconButton icon={X} label={tr('Close', 'बंद करा')} onPress={() => setForgotOpen(false)} />
              </View>
              <Text style={[text.body, { color: color.muted, marginBottom: space.md }]}>
                {tr(
                  'Submit a reset request for your Worker ID. Your CHO or administrator will issue a temporary password that you must change on your next login.',
                  'तुमच्या कार्यकर्ता आयडीसाठी रीसेट विनंती पाठवा. तुमचे सीएचओ किंवा प्रशासक तात्पुरता पासवर्ड देतील, जो तुम्हाला पुढील लॉगिनवेळी बदलावा लागेल.'
                )}
              </Text>

              {forgotStatus ? (
                <View
                  style={[
                    styles.status,
                    forgotStatus.type === 'error' ? styles.statusError : styles.statusOk,
                  ]}
                >
                  <Text
                    style={[
                      text.body,
                      styles.flex,
                      { color: forgotStatus.type === 'error' ? color.redText : color.greenText },
                    ]}
                  >
                    {forgotStatus.text}
                  </Text>
                </View>
              ) : null}

              <View style={styles.gap}>
                <Field
                  label={tr('ASHA Worker ID', 'आशा कार्यकर्ता आयडी')}
                  value={forgotWorkerId}
                  onChangeText={(v) => setForgotWorkerId(v.toUpperCase())}
                  autoCapitalize="characters"
                  placeholder="ASHA-3210"
                  right={<Lock size={18} color={color.faint} strokeWidth={2} />}
                />
                <Field
                  label={tr('Note for supervisor (optional)', 'पर्यवेक्षकांसाठी टीप (ऐच्छिक)')}
                  value={forgotReason}
                  onChangeText={setForgotReason}
                  placeholder={tr('e.g. Forgot password / new phone', 'उदा. पासवर्ड विसरले / नवीन फोन')}
                />
                <Button
                  label={tr('Request Reset', 'रीसेट विनंती पाठवा')}
                  icon={KeyRound}
                  loading={forgotLoading}
                  onPress={handleForgotSubmit}
                />
              </View>
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </KeyboardAvoidingView>
  );
};

const styles = StyleSheet.create({
  flex: { flex: 1 },
  scroll: {
    flexGrow: 1,
    padding: space.lg,
    gap: space.xl,
    backgroundColor: color.canvas,
    justifyContent: 'center',
  },
  langRow: { flexDirection: 'row', alignSelf: 'flex-end', gap: space.sm },
  langChip: {
    minHeight: 40,
    minWidth: 64,
    paddingHorizontal: space.md,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: color.line,
    backgroundColor: color.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  langChipActive: { borderColor: color.accent, backgroundColor: color.accentSoft },
  langText: { fontSize: 14, fontWeight: '700', color: color.muted, lineHeight: 19 },
  langTextActive: { color: color.accentPressed },
  brand: { alignItems: 'center', gap: space.sm },
  logoSquircle: { width: 96, height: 96, alignItems: 'center', justifyContent: 'center' },
  logo: { width: '100%', height: '100%' },
  cardHead: { flexDirection: 'row', alignItems: 'center', gap: space.md, marginBottom: space.lg },
  gap: { gap: space.lg },
  status: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: space.sm,
    padding: space.md,
    borderRadius: radius.control,
    borderWidth: 1,
    marginBottom: space.lg,
  },
  statusError: { backgroundColor: color.redSoft, borderColor: color.redLine },
  statusOk: { backgroundColor: color.greenSoft, borderColor: color.greenLine },
  eyeBtn: { minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  optionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: space.sm,
  },
  rememberWrap: { flexDirection: 'row', alignItems: 'center', gap: space.xs, minHeight: 44 },
  forgotLink: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 44 },
  footnote: { ...text.caption, textAlign: 'center' },
  modalWrap: { flex: 1, justifyContent: 'flex-end' },
  scrim: { flex: 1, backgroundColor: 'rgba(15, 23, 42, 0.45)' },
  sheet: {
    backgroundColor: color.surface,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    maxHeight: '90%',
    paddingHorizontal: space.lg,
    paddingTop: space.lg,
  },
  sheetScroll: { paddingBottom: space.xxl },
  sheetHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.sm,
    marginBottom: space.sm,
  },
  sheetTitleRow: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: space.sm },
  sheetTitleText: { flex: 1, minWidth: 0 },
});
