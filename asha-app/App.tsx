import React, { useCallback, useEffect, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  SafeAreaView,
  StatusBar,
  Platform,
  BackHandler,
  KeyboardAvoidingView,
  ScrollView,
} from 'react-native';
import { AuthProvider, useAuth } from './src/context/AuthContext';
import { LanguageProvider } from './src/context/LanguageContext';
import { OfflineDataProvider, useOfflineData } from './src/context/OfflineDataContext';
import { Header } from './src/components/Header';
import { FailedSyncBar } from './src/components/FailedSyncBar';
import { VoicePackBanner } from './src/components/VoicePackBanner';
import { BottomNav, TabKey, homeTabFor } from './src/components/BottomNav';
import { ErrorBoundary } from './src/components/ErrorBoundary';
import { Button, Field, color, useTr } from './src/ui';
import { FamilyMember } from './src/types/storage';
import { DictationEventBridge } from './src/voice/dictation';
import { StartingAnimation } from './src/components/StartingAnimation';
import { SpeechEngine } from './src/voice/speechEngine';
import { runBackGuard } from './src/navigation/backGuard';
import { computeMyPriorities } from './src/services/clinicalPriority';

// Auth (ASHA Worker ID + Password — workers provisioned by CHO/admin)
import { LoginScreen } from './src/screens/LoginScreen';

// Tab roots
import { TodayScreen } from './src/screens/TodayScreen';
import { FamiliesScreen } from './src/screens/FamiliesScreen';
import { ProfileScreen } from './src/screens/ProfileScreen';
import { AnmOpenFormsScreen } from './src/screens/AnmOpenFormsScreen';
import { ChoDashboardScreen } from './src/screens/ChoDashboardScreen';
import { ChoPerformanceScreen } from './src/screens/ChoPerformanceScreen';

// Sub-screens
import { FamilyDetailScreen } from './src/screens/FamilyDetailScreen';
import { MemberResponsesScreen } from './src/screens/MemberResponsesScreen';
import { SurveyQuestionScreen } from './src/screens/SurveyQuestionScreen';
import { FollowUpScreen } from './src/screens/FollowUpScreen';
import { SendDataScreen } from './src/screens/SendDataScreen';
import { SyncSuccessScreen } from './src/screens/SyncSuccessScreen';
import { AnmWorkerDetailScreen, AnmMemberForms } from './src/screens/AnmWorkerDetailScreen';
import { AnmFormDetailScreen } from './src/screens/AnmFormDetailScreen';
import { AshaMeetingsScreen } from './src/screens/AshaMeetingsScreen';
import { NearbyDiscoveryScreen } from './src/screens/NearbyDiscoveryScreen';
import { VoiceSettingsScreen } from './src/screens/VoiceSettingsScreen';

/** Sub-screens pushed on top of the active tab (per-tab history; back pops). */
type SubScreen =
  | 'familyDetail'
  | 'member'
  | 'survey'
  | 'followUps'
  | 'meetings'
  | 'nearby'
  | 'voiceSettings'
  | 'sendData'
  | 'syncSuccess'
  | 'anmWorkerDetail'
  | 'anmFormDetail';

type SurveyType = 'PREGNANCY' | 'CHILD' | 'OTHER';

const MainAppContent: React.FC = () => {
  const { user, mustChangePassword, changePassword } = useAuth();
  const tr = useTr();
  const { families, members, followUps, childVaccinations, visitLogs, pendingSyncCount, failedSyncCount } =
    useOfflineData();

  const [curTempPwd, setCurTempPwd] = useState('');
  const [newPwd, setNewPwd] = useState('');
  const [confirmPwd, setConfirmPwd] = useState('');
  const [pwdErr, setPwdErr] = useState<string | null>(null);
  const [pwdSaving, setPwdSaving] = useState(false);

  const [activeTab, setActiveTab] = useState<TabKey>(homeTabFor(user.role));
  const [stack, setStack] = useState<SubScreen[]>([]);
  const [familiesIntent, setFamiliesIntent] = useState<{ intent: 'survey' | 'referral' | null; create: boolean }>({
    intent: null,
    create: false,
  });

  // Navigation parameters
  const [surveyFormType, setSurveyFormType] = useState<SurveyType>('PREGNANCY');
  const [selectedHouse, setSelectedHouse] = useState<{ houseNo: number; familyName: string }>({ houseNo: 0, familyName: '' });
  const [selectedMember, setSelectedMember] = useState<FamilyMember | null>(null);
  const [selectedAshaWorker, setSelectedAshaWorker] = useState<{ name: string; village: string; phone: string }>({
    name: '',
    village: '',
    phone: '',
  });
  const [selectedAnmMember, setSelectedAnmMember] = useState<AnmMemberForms | null>(null);

  // Roles are immutable post-login; reset to the cadre home tab if the session changes.
  useEffect(() => {
    setActiveTab(homeTabFor(user.role));
    setStack([]);
  }, [user.role]);

  const push = useCallback((s: SubScreen) => setStack((st) => [...st, s]), []);
  const pop = useCallback(() => setStack((st) => st.slice(0, -1)), []);
  const reset = useCallback(() => setStack([]), []);

  // Android hardware back pops the sub-screen stack first, or locks inside password-change gate.
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (mustChangePassword) return true;
      // A screen with unsaved work (e.g. a half-filled survey) decides for itself.
      if (runBackGuard()) return true;
      if (stack.length > 0) {
        pop();
        return true;
      }
      if (activeTab !== homeTabFor(user.role)) {
        setActiveTab(homeTabFor(user.role));
        return true;
      }
      return false;
    });
    return () => sub.remove();
  }, [mustChangePassword, stack, activeTab, pop, user.role]);

  const handleTabChange = (tab: TabKey) => {
    setActiveTab(tab);
    reset();
    if (tab === 'families') setFamiliesIntent({ intent: null, create: false });
  };

  const openFamily = (houseNo: number, familyName: string) => {
    setSelectedHouse({ houseNo, familyName });
    push('familyDetail');
  };
  const openMember = (member: FamilyMember, houseNo: number, familyName: string) => {
    setSelectedHouse({ houseNo, familyName });
    setSelectedMember(member);
    push('member');
  };
  const startSurvey = (type: SurveyType) => {
    setSurveyFormType(type);
    push('survey');
  };
  const surveyTypeFor = (m: FamilyMember | null): SurveyType =>
    m?.isPregnant ? 'PREGNANCY' : m && (m.isChild || (m.age != null && m.age <= 5)) ? 'CHILD' : 'OTHER';

  const handleForcedPasswordSave = async () => {
    setPwdErr(null);
    if (!curTempPwd.trim() || newPwd.length < 8) {
      setPwdErr(
        tr(
          'Enter temporary password and a new password (at least 8 characters).',
          'तात्पुरता पासवर्ड आणि किमान ८ अक्षरांचा नवीन पासवर्ड लिहा.'
        )
      );
      return;
    }
    if (newPwd !== confirmPwd) {
      setPwdErr(tr('New password and confirmation do not match.', 'नवीन पासवर्ड आणि पुष्टी जुळत नाहीत.'));
      return;
    }
    setPwdSaving(true);
    try {
      const res = await changePassword(curTempPwd.trim(), newPwd);
      if (!res.success) {
        setPwdErr(res.message || tr('Could not change password. Try again.', 'पासवर्ड बदलता आला नाही. पुन्हा प्रयत्न करा.'));
      } else {
        setCurTempPwd('');
        setNewPwd('');
        setConfirmPwd('');
      }
    } finally {
      setPwdSaving(false);
    }
  };

  const renderSubScreen = (screen: SubScreen) => {
    switch (screen) {
      case 'familyDetail':
        return (
          <FamilyDetailScreen
            houseNo={selectedHouse.houseNo}
            familyName={selectedHouse.familyName}
            onBack={pop}
            onSelectMember={(member) => {
              setSelectedMember(member);
              push('member');
            }}
          />
        );
      case 'member':
        return selectedMember ? (
          <MemberResponsesScreen
            member={selectedMember}
            houseNo={selectedHouse.houseNo}
            familyName={selectedHouse.familyName}
            onBack={pop}
            onStartNewSurvey={() => startSurvey(surveyTypeFor(selectedMember))}
          />
        ) : null;
      case 'survey':
        return (
          <SurveyQuestionScreen
            onBack={pop}
            onComplete={pop}
            familyUnitId={selectedMember?.familyUnitId}
            familyMemberId={selectedMember?.id}
            memberName={selectedMember?.name}
            formType={surveyFormType}
          />
        );
      case 'followUps':
        return <FollowUpScreen onBack={pop} />;
      case 'meetings':
        return <AshaMeetingsScreen onBack={pop} onOpenSendToAnm={() => push('sendData')} />;
      case 'nearby':
        return (
          <NearbyDiscoveryScreen
            onBack={pop}
            onSelectFamily={(houseNo, famName) => {
              setSelectedHouse({ houseNo, familyName: famName });
              push('familyDetail');
            }}
          />
        );
      case 'voiceSettings':
        return <VoiceSettingsScreen onBack={pop} />;
      case 'sendData':
        return <SendDataScreen onBack={pop} onSuccess={() => push('syncSuccess')} />;
      case 'syncSuccess':
        return (
          <SyncSuccessScreen
            onSendAnother={pop}
            onBackToHome={() => {
              reset();
              setActiveTab(homeTabFor(user.role));
            }}
          />
        );
      case 'anmWorkerDetail':
        return (
          <AnmWorkerDetailScreen
            ashaName={selectedAshaWorker.name}
            village={selectedAshaWorker.village}
            ashaPhone={selectedAshaWorker.phone}
            onBack={pop}
            onSelectMember={(m) => {
              setSelectedAnmMember(m);
              push('anmFormDetail');
            }}
          />
        );
      case 'anmFormDetail':
        return (
          <AnmFormDetailScreen
            memberName={selectedAnmMember?.memberName}
            forms={selectedAnmMember?.forms}
            onBack={pop}
          />
        );
      default:
        return null;
    }
  };

  const renderTabRoot = () => {
    switch (activeTab) {
      case 'today':
        return <TodayScreen onOpenFamily={openFamily} onOpenMember={openMember} onOpenFollowUps={() => push('followUps')} />;
      case 'families':
        return (
          <FamiliesScreen
            intent={familiesIntent.intent}
            autoOpenCreate={familiesIntent.create}
            onSelectFamily={openFamily}
            onSelectMember={openMember}
          />
        );
      case 'meetings':
        return <AshaMeetingsScreen onOpenSendToAnm={() => push('sendData')} />;
      case 'anmQueue':
      case 'anmWorkers':
      case 'anmSession':
        return (
          <AnmOpenFormsScreen
            view={activeTab === 'anmQueue' ? 'queue' : activeTab === 'anmWorkers' ? 'workers' : 'session'}
            onSelectAsha={(worker) => {
              setSelectedAshaWorker(worker);
              push('anmWorkerDetail');
            }}
          />
        );
      case 'choPerformance':
        return <ChoPerformanceScreen />;
      case 'choReferrals':
      case 'choWorkers':
        return <ChoDashboardScreen view={activeTab === 'choReferrals' ? 'referrals' : 'workers'} />;
      case 'me':
      default:
        return (
          <ProfileScreen
            onOpenMeetings={() => {
              setActiveTab('meetings');
              reset();
            }}
            onOpenVoiceSettings={() => push('voiceSettings')}
          />
        );
    }
  };

  const top = stack.length > 0 ? stack[stack.length - 1] : undefined;
  const isFormFilling = top === 'survey';
  const isSubScreen = stack.length > 0;

  const urgentAndDueCount = React.useMemo(
    () =>
      computeMyPriorities({ families, members, followUps, childVaccinations, visitLogs }).filter(
        (p) => p.priorityLevel === 'Urgent' || p.priorityLevel === 'Due'
      ).length,
    [families, members, followUps, childVaccinations, visitLogs]
  );

  const badges: Partial<Record<TabKey, number>> = {
    today: urgentAndDueCount || undefined,
    meetings: failedSyncCount + pendingSyncCount || undefined,
  };

  if (mustChangePassword) {
    return (
      <View style={styles.outerContainer}>
        <SafeAreaView style={styles.safeArea}>
          <StatusBar barStyle="dark-content" backgroundColor="#FFFFFF" />
          <KeyboardAvoidingView
            style={styles.forcedPwdGate}
            behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
          >
            <ScrollView
              contentContainerStyle={styles.tempModalScroll}
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={false}
            >
              <View style={styles.tempModalCard}>
                <Text style={styles.tempModalTitle}>
                  {tr('Update Temporary Password', 'तात्पुरता पासवर्ड बदला')}
                </Text>
                <Text style={styles.tempModalSub}>
                  {tr(
                    'Your account was reset with a temporary password. Please set your new personal password (at least 8 characters) to continue.',
                    'तुमच्या खात्यासाठी तात्पुरता पासवर्ड सेट केला आहे. पुढे जाण्यासाठी कृपया तुमचा नवीन पासवर्ड (किमान ८ अक्षरे) सेट करा.'
                  )}
                </Text>
                <Field
                  label={tr('Temporary Password', 'तात्पुरता पासवर्ड')}
                  value={curTempPwd}
                  onChangeText={setCurTempPwd}
                  secureTextEntry
                  autoCapitalize="none"
                />
                <Field
                  label={tr('New Password (min 8 chars)', 'नवीन पासवर्ड (किमान ८ अक्षरे)')}
                  value={newPwd}
                  onChangeText={setNewPwd}
                  secureTextEntry
                  autoCapitalize="none"
                  helper={tr('Use at least 8 characters.', 'किमान ८ अक्षरे वापरा.')}
                />
                <Field
                  label={tr('Confirm New Password', 'नवीन पासवर्डची पुष्टी करा')}
                  value={confirmPwd}
                  onChangeText={setConfirmPwd}
                  secureTextEntry
                  autoCapitalize="none"
                />
                {pwdErr ? <Text style={styles.tempModalErr}>{pwdErr}</Text> : null}
                <Button
                  label={tr('Save New Password', 'नवीन पासवर्ड जतन करा')}
                  loading={pwdSaving}
                  onPress={handleForcedPasswordSave}
                />
              </View>
            </ScrollView>
          </KeyboardAvoidingView>
        </SafeAreaView>
      </View>
    );
  }

  return (
    <View style={styles.outerContainer}>
      <SafeAreaView style={styles.safeArea}>
        <StatusBar barStyle="dark-content" backgroundColor="#FFFFFF" />
        {!isSubScreen && <Header />}
        {!isFormFilling && <FailedSyncBar />}
        {/* Voice model banner with live byte/MB/% progress and direct link to Voice Settings */}
        <VoicePackBanner onOpenVoiceSettings={() => push('voiceSettings')} />

        <View style={styles.body}>{top ? renderSubScreen(top) : renderTabRoot()}</View>

        {!isFormFilling && (
          <BottomNav
            role={user.role}
            activeTab={activeTab}
            onTabChange={handleTabChange}
            onNearbyPress={() => push('nearby')}
            badges={badges}
          />
        )}

        {/* Routes native speech events to whichever mic is listening (no popup). */}
        <DictationEventBridge />
      </SafeAreaView>
    </View>
  );
};

const AppRootCoordinator: React.FC = () => {
  const { isAuthenticated, isLoading } = useAuth();
  const [isStarting, setIsStarting] = React.useState(true);

  React.useEffect(() => {
    // Probe which speech packs are on the phone (never downloads without asking the worker)
    SpeechEngine.initializeOfflineSpeech().catch(() => {});
  }, []);

  if (isStarting || isLoading) {
    return (
      <View style={styles.outerContainer}>
        <SafeAreaView style={styles.safeArea}>
          <StatusBar barStyle="dark-content" backgroundColor="#FFFFFF" />
          <StartingAnimation
            minDurationMs={2000}
            onAnimationFinish={() => setIsStarting(false)}
          />
        </SafeAreaView>
      </View>
    );
  }

  if (!isAuthenticated) {
    return (
      <View style={styles.outerContainer}>
        <SafeAreaView style={styles.safeArea}>
          <StatusBar barStyle="dark-content" backgroundColor="#FFFFFF" />
          <LoginScreen />
        </SafeAreaView>
      </View>
    );
  }

  return (
    <LanguageProvider>
      <OfflineDataProvider>
        <MainAppContent />
      </OfflineDataProvider>
    </LanguageProvider>
  );
};

export default function App() {
  return (
    <ErrorBoundary>
      <AuthProvider>
        <AppRootCoordinator />
      </AuthProvider>
    </ErrorBoundary>
  );
}

const isWeb = Platform.OS === 'web';

const styles = StyleSheet.create({
  loadingContainer: {
    flex: 1,
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  outerContainer: {
    flex: 1,
    width: '100%',
    height: '100%',
    backgroundColor: isWeb ? '#0F172A' : '#FFFFFF',
    alignItems: isWeb ? 'center' : 'stretch',
    justifyContent: isWeb ? 'center' : 'flex-start',
  },
  safeArea: {
    flex: 1,
    width: '100%',
    maxWidth: isWeb ? 480 : undefined,
    height: '100%',
    paddingTop: Platform.OS === 'android' ? StatusBar.currentHeight || 0 : 0,
    backgroundColor: '#FFFFFF',
    shadowColor: isWeb ? '#000' : undefined,
    shadowOffset: isWeb ? { width: 0, height: 4 } : undefined,
    shadowOpacity: isWeb ? 0.25 : undefined,
    shadowRadius: isWeb ? 16 : undefined,
    elevation: isWeb ? 8 : 0,
    overflow: 'hidden',
  },
  body: {
    flex: 1,
    backgroundColor: color.canvas,
  },
  forcedPwdGate: {
    flex: 1,
    backgroundColor: color.canvas,
  },
  tempModalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(15,23,42,0.65)',
  },
  tempModalScroll: {
    flexGrow: 1,
    justifyContent: 'center',
    padding: 20,
  },
  tempModalCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 20,
    gap: 12,
  },
  tempModalTitle: {
    fontSize: 18,
    fontWeight: '800',
    color: color.ink,
  },
  tempModalSub: {
    fontSize: 13,
    color: color.muted,
    lineHeight: 19,
  },
  tempModalErr: {
    fontSize: 13,
    color: color.redText,
    fontWeight: '600',
  },
});
