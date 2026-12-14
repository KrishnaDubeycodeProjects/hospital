import React, { createContext, useContext, useState, useEffect, ReactNode } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { SpeechEngine } from '../voice/speechEngine';
import { refreshVoiceCache } from '../voice/languagePack';
import { refreshDeviceSpeechRecognition, refreshUsableOsVoices } from '../voice/voiceModelManager';

/** Supported application languages: English (default) and Marathi. */
export type LanguageCode = 'en' | 'mr';

interface LanguageContextType {
  language: LanguageCode;
  setLanguage: (lang: LanguageCode) => void;
  ttsEnabled: boolean;
  setTtsEnabled: (enabled: boolean) => void;
  localeCode: string;
  t: (key: string) => string;
}

const translations: Record<LanguageCode, Record<string, string>> = {
  en: {
    // Branding & Navigation
    appTitle: 'AarogyaFlow',
    appSubtitle: 'Care close to home, a healthier tomorrow.',
    grid: 'Grid',
    families: 'Families',
    followups: 'Follow-ups',
    meetings: 'Meetings',
    profile: 'Profile',
    more: 'Profile',

    // Common Buttons
    saveLocally: 'Save on Phone',
    saveMemberLocally: 'Save Member',
    saveProfileChanges: 'Save Profile',
    back: 'Back',
    next: 'Next',
    saveAndComplete: 'Save & Complete',
    saving: 'Saving...',
    close: 'Close',
    edit: 'Edit',
    add: 'Add',
    send: 'Send',
    yes: 'Yes',
    no: 'No',

    // Grid Screen
    all: 'All',
    pregnancy: 'Pregnancy',
    disease: 'Health Check',
    child: 'Child Health',
    selectFilter: 'Filter',
    sendDataToAnm: 'Send Records to ANM',
    sevenDays: 'Urgent',
    fifteenDays: 'Due',
    thirtyDays: 'Routine',
    visited: 'Visit Done',
    noData: 'Not Recorded',
    viewMembers: 'View Members',
    lastVisited: 'Last Visited',
    nextVisit: 'Next Visit',

    // Home & Priority Navigation
    allHouses: 'All',
    suchi: 'List View',
    childHealth: 'Child Health',
    otherServices: 'Other Services',
    houseList: 'House List',
    registerList: 'Register List',
    villageHousesTitle: 'Registered Houses',
    villageHousesSubtitle: 'Check priority colour · Tap a house',
    legend7Days: 'Urgent',
    legend15Days: 'Due',
    legend30Days: 'Routine',
    legendVisited: 'Visit Done',
    legendNoData: 'Not Recorded',
    anmDataSender: 'Send Records to ANM',
    anmDataSub: 'Safely save and send your field records',
    pendingLabel: 'Pending',
    vaccination: 'Vaccination',
    ncdDisease: 'Health Screening',
    sendToAnmBtn: 'Send to ANM',
    online: 'Online',
    syncing: 'Uploading...',
    saved: 'Saved',
    allPregnant: 'All Pregnant Women',
    ancDue: 'Check-up Due',
    highRiskHrp: 'High Risk (HRP)',
    vaxDue: 'Vaccine Due',
    fillForm: 'Fill Form',
    vaxGiven: 'Vaccine Given',
    allChildren: 'All Children',
    growthWeight: 'Growth & Weight',
    familyPlanning: 'Family Planning',
    lactatingMother: 'New Mother Care',
    adolescentHealth: 'Adolescent Health',
    register18b: 'Register 18 B',
    register18a: 'Register 18 A',
    register18c: 'Register 18 C',
    expectedList: 'Pregnant Women List',
    childDueList: 'Child Vaccination List',
    otherBeneficiaries: 'Other Care List',

    // Families Screen
    searchPlaceholder: 'Search by name or house number',
    searchListening: 'Listening... please speak',
    allFilter: 'All',
    dueFilter: 'Due',
    visitedFilter: 'Visited',
    notVisitedFilter: 'Not Visited',
    addHousehold: 'Add Family',
    addHouseholdTitle: 'Add New Family',
    familyNameLabel: 'Family Head Name',
    houseNumberLabel: 'House Number',
    phoneLabel: 'Phone Number',
    dobLabel: 'Date of Birth (DD/MM/YYYY)',
    villageLabel: 'Area / Village',
    membersCount: 'Members',

    // Family Details
    familyFolder: 'Family Folder',
    familyMembers: 'Family Members',
    addMemberBtn: '+ Add Member',
    addMemberTitle: 'Add New Member',
    fullNameLabel: 'Full Name',
    ageLabel: 'Age',
    relationshipLabel: 'Relationship',
    genderLabel: 'Gender',
    female: 'Female',
    male: 'Male',
    other: 'Other',
    pregnant: 'Pregnant',
    chronicIssue: 'Long-term Illness',
    lastSurvey: 'Last Visit',

    // Survey
    pregnancyCare: 'Mother & Child Care',
    speak: 'Speak',
    tapToSpeakObservation: 'Tap to record voice note',
    listening: 'Listening...',
    spokenNotesLabel: 'Recorded Notes:',
    firstPregnancyQuestion: 'Is this the first pregnancy? (Yes or No)',
    lmpLabel: 'Last Period Date (LMP)',
    highRiskSymptomsLabel: 'Any danger signs or symptoms?',

    pending: 'Pending',
    completed: 'Completed',
    noPendingTasks: 'No pending follow-ups. All tasks are complete.',
    noCompletedTasks: 'No completed tasks yet.',
    missedReferrals: 'Hospital Referrals',
    urgentReferralAlert: 'Hospital referral missed: urgent home visit needed.',
    referral15Alert: 'Hospital referral follow-up due soon.',
    memberHealthProfile: 'Member Health Profile',
    clinicalSummary: 'Health Summary',
    tapToListenSummary: 'Tap to listen',
    speakingSummary: 'Reading summary...',
    stopSpeaking: 'Stop Audio',
    viewDetailedResponses: 'View All Answers',
    hideDetailedResponses: 'Hide Details',
    startNewSurvey: '+ New Check-up',
    keyFindings: 'Key Health Alerts',

    // Send Data & Uploads
    sendDataTitle: 'Send Records to ANM',
    selectCareSection: 'Choose care section to send:',
    localDataReady: 'Records ready to send',
    scanAnmQr: 'Scan ANM QR Code',
    scanQrSubtitle: 'Point camera at the QR code on the ANM phone',
    privacyNote: 'Only records from the selected section will be sent.',
    enterCodeManually: 'Enter ANM Name or Code',
    hideManualInput: 'Hide Code Entry',
    autoSyncServer: 'Upload Pending Records Now',
    connecting: 'Connecting...',
    dataSentSuccess: 'Records Sent!',
    dataSentSubtitle: 'Your field records have been sent to the ANM.',
    sendAnotherForm: 'Send Another Section',
    backToHome: 'Return to Home',

    // Profile Screen
    profileTitle: 'ASHA Worker Profile',
    workerDetails: 'Worker Details',
    workerName: 'Worker Name',
    roleLabel: 'Role',
    villageSubCenter: 'Area / Sub-Centre',
    workerPhone: 'Phone Number',
    ashaId: 'Worker ID',
    assignedAnm: 'Supervisor / ANM',
    appLanguage: 'App Language',
    profileSaved: 'Profile details saved.',
  },
  mr: {
    // Branding & Navigation
    appTitle: 'आरोग्यफ्लो',
    appSubtitle: 'घराजवळ काळजी, निरोगी उद्या.',
    grid: 'ग्रिड',
    families: 'कुटुंबे',
    followups: 'पाठपुरावा',
    meetings: 'बैठका',
    profile: 'प्रोफाइल',
    more: 'प्रोफाइल',

    // Common Buttons
    saveLocally: 'फोनमध्ये जतन करा',
    saveMemberLocally: 'सदस्य जतन करा',
    saveProfileChanges: 'प्रोफाइल जतन करा',
    back: 'मागे',
    next: 'पुढे',
    saveAndComplete: 'जतन करा आणि पूर्ण करा',
    saving: 'जतन होत आहे...',
    close: 'बंद करा',
    edit: 'बदला',
    add: 'जोडा',
    send: 'पाठवा',
    yes: 'होय',
    no: 'नाही',

    // Grid Screen
    all: 'सर्व',
    pregnancy: 'गरोदरपण',
    disease: 'आरोग्य तपासणी',
    child: 'बाल आरोग्य',
    selectFilter: 'फिल्टर',
    sendDataToAnm: 'एएनएमला नोंदी पाठवा',
    sevenDays: 'तातडीचे',
    fifteenDays: 'देय',
    thirtyDays: 'नियमित',
    visited: 'भेट पूर्ण',
    noData: 'नोंद नाही',
    viewMembers: 'सदस्य पहा',
    lastVisited: 'शेवटची भेट',
    nextVisit: 'पुढील भेट',

    // Home & Priority Navigation
    allHouses: 'सर्व',
    suchi: 'यादी',
    childHealth: 'बाल आरोग्य',
    otherServices: 'इतर सेवा',
    houseList: 'घर यादी',
    registerList: 'नोंदवही यादी',
    villageHousesTitle: 'नोंदवलेली घरे',
    villageHousesSubtitle: 'प्राधान्य रंग पहा · घरावर टॅप करा',
    legend7Days: 'तातडीचे',
    legend15Days: 'देय',
    legend30Days: 'नियमित',
    legendVisited: 'भेट पूर्ण',
    legendNoData: 'नोंद नाही',
    anmDataSender: 'एएनएमला नोंदी पाठवा',
    anmDataSub: 'तुमचे काम फोनमध्ये सुरक्षित जतन करून पाठवा',
    pendingLabel: 'बाकी',
    vaccination: 'लसीकरण',
    ncdDisease: 'आरोग्य तपासणी',
    sendToAnmBtn: 'एएनएमला पाठवा',
    online: 'ऑनलाइन',
    syncing: 'पाठवत आहे...',
    saved: 'जतन केले',
    allPregnant: 'सर्व गरोदर महिला',
    ancDue: 'तपासणी देय',
    highRiskHrp: 'उच्च जोखीम (HRP)',
    vaxDue: 'लस देय',
    fillForm: 'फॉर्म भरा',
    vaxGiven: 'लस दिली',
    allChildren: 'सर्व मुले',
    growthWeight: 'वजन व वाढ',
    familyPlanning: 'कुटुंब नियोजन',
    lactatingMother: 'स्तनदा माता काळजी',
    adolescentHealth: 'किशोरी आरोग्य',
    register18b: 'नोंदवही १८ ब',
    register18a: 'नोंदवही १८ अ',
    register18c: 'नोंदवही १८ क',
    expectedList: 'गरोदर महिला यादी',
    childDueList: 'बाल लसीकरण यादी',
    otherBeneficiaries: 'इतर सेवा यादी',

    // Families Screen
    searchPlaceholder: 'नाव किंवा घर क्रमांकाने शोधा',
    searchListening: 'ऐकत आहे... कृपया बोला',
    allFilter: 'सर्व',
    dueFilter: 'देय',
    visitedFilter: 'भेट दिली',
    notVisitedFilter: 'भेट बाकी',
    addHousehold: 'कुटुंब जोडा',
    addHouseholdTitle: 'नवीन कुटुंब जोडा',
    familyNameLabel: 'कुटुंबप्रमुखाचे नाव',
    houseNumberLabel: 'घर क्रमांक',
    phoneLabel: 'फोन नंबर',
    dobLabel: 'जन्मतारीख (DD/MM/YYYY)',
    villageLabel: 'परिसर / गाव',
    membersCount: 'सदस्य',

    // Family Details
    familyFolder: 'कुटुंब माहिती',
    familyMembers: 'कुटुंबातील सदस्य',
    addMemberBtn: '+ सदस्य जोडा',
    addMemberTitle: 'नवीन सदस्य जोडा',
    fullNameLabel: 'पूर्ण नाव',
    ageLabel: 'वय',
    relationshipLabel: 'नाते',
    genderLabel: 'लिंग',
    female: 'महिला',
    male: 'पुरुष',
    other: 'इतर',
    pregnant: 'गरोदर',
    chronicIssue: 'दीर्घकालीन आजार',
    lastSurvey: 'शेवटची भेट',

    // Survey
    pregnancyCare: 'माता व बाल काळजी',
    speak: 'बोला',
    tapToSpeakObservation: 'आवाजात नोंद करण्यासाठी टॅप करा',
    listening: 'ऐकत आहे...',
    spokenNotesLabel: 'नोंदवलेल्या नोंदी:',
    firstPregnancyQuestion: 'ही पहिली गर्भधारणा आहे का? (होय किंवा नाही)',
    lmpLabel: 'शेवटच्या पाळीची तारीख (LMP)',
    highRiskSymptomsLabel: 'धोक्याची काही लक्षणे आहेत का?',

    pending: 'बाकी',
    completed: 'पूर्ण',
    noPendingTasks: 'पाठपुरावा बाकी नाही. सर्व कामे पूर्ण आहेत.',
    noCompletedTasks: 'अद्याप कोणतेही पूर्ण काम नाही.',
    missedReferrals: 'रुग्णालय संदर्भ',
    urgentReferralAlert: 'रुग्णालय संदर्भ चुकला आहे: तातडीने गृहभेट आवश्यक आहे.',
    referral15Alert: 'रुग्णालय संदर्भ पाठपुरावा लवकरच देय आहे.',
    memberHealthProfile: 'सदस्य आरोग्य माहिती',
    clinicalSummary: 'आरोग्य सारांश',
    tapToListenSummary: 'ऐकण्यासाठी टॅप करा',
    speakingSummary: 'सारांश वाचत आहे...',
    stopSpeaking: 'आवाज थांबवा',
    viewDetailedResponses: 'सर्व उत्तरे पहा',
    hideDetailedResponses: 'तपशील लपवा',
    startNewSurvey: '+ नवीन तपासणी',
    keyFindings: 'महत्त्वाच्या आरोग्य सूचना',

    // Send Data & Uploads
    sendDataTitle: 'एएनएमला नोंदी पाठवा',
    selectCareSection: 'पाठवण्यासाठी विभाग निवडा:',
    localDataReady: 'नोंदी पाठवण्यासाठी तयार आहेत',
    scanAnmQr: 'एएनएम QR कोड स्कॅन करा',
    scanQrSubtitle: 'एएनएमच्या फोनवरील QR कोडवर कॅमेरा धरा',
    privacyNote: 'फक्त निवडलेल्या विभागाच्या नोंदी पाठवल्या जातील.',
    enterCodeManually: 'एएनएम नाव किंवा कोड लिहा',
    hideManualInput: 'कोड लिहिणे लपवा',
    autoSyncServer: 'बाकी नोंदी आता पाठवा',
    connecting: 'जोडत आहे...',
    dataSentSuccess: 'नोंदी पाठवल्या!',
    dataSentSubtitle: 'तुमच्या नोंदी एएनएमकडे पाठवल्या आहेत.',
    sendAnotherForm: 'दुसरा विभाग पाठवा',
    backToHome: 'मुख्य स्क्रीनवर जा',

    // Profile Screen
    profileTitle: 'आशा कार्यकर्ती प्रोफाइल',
    workerDetails: 'कार्यकर्ती माहिती',
    workerName: 'कार्यकर्तीचे नाव',
    roleLabel: 'पद',
    villageSubCenter: 'परिसर / उपकेंद्र',
    workerPhone: 'फोन नंबर',
    ashaId: 'कार्यकर्ता आयडी',
    assignedAnm: 'पर्यवेक्षक / एएनएम',
    appLanguage: 'अ‍ॅप भाषा',
    profileSaved: 'प्रोफाइल माहिती जतन झाली.',
  },
};

const LanguageContext = createContext<LanguageContextType>({
  language: 'en',
  setLanguage: () => {},
  ttsEnabled: true,
  setTtsEnabled: () => {},
  localeCode: 'en-IN',
  t: (key: string) => key,
});

export const LANGUAGE_STORAGE_KEY = '@asha_selected_language';
export const TTS_STORAGE_KEY = '@asha_tts_enabled';

export const LanguageProvider = ({ children }: { children: ReactNode }) => {
  const [language, setLanguageState] = useState<LanguageCode>('en');
  const [ttsEnabled, setTtsEnabledState] = useState<boolean>(true);

  useEffect(() => {
    AsyncStorage.getItem(LANGUAGE_STORAGE_KEY)
      .then((savedLang) => {
        if (savedLang === 'en' || savedLang === 'mr') {
          setLanguageState(savedLang);
        } else if (savedLang === 'hi') {
          setLanguageState('en');
          AsyncStorage.setItem(LANGUAGE_STORAGE_KEY, 'en').catch(() => {});
        }
      })
      .catch(() => {});

    AsyncStorage.getItem(TTS_STORAGE_KEY)
      .then((savedTts) => {
        if (savedTts === 'false') setTtsEnabledState(false);
        else if (savedTts === 'true') setTtsEnabledState(true);
      })
      .catch(() => {});
  }, []);

  const setLanguage = (lang: LanguageCode) => {
    const safeLang: LanguageCode = lang === 'mr' ? 'mr' : 'en';
    setLanguageState(safeLang);
    AsyncStorage.setItem(LANGUAGE_STORAGE_KEY, safeLang).catch(() => {});
    refreshVoiceCache();
    refreshUsableOsVoices(safeLang).catch(() => {});
    refreshDeviceSpeechRecognition(safeLang).catch(() => {});
  };

  const setTtsEnabled = (enabled: boolean) => {
    setTtsEnabledState(enabled);
    AsyncStorage.setItem(TTS_STORAGE_KEY, String(enabled)).catch(() => {});
    if (!enabled) {
      SpeechEngine.stop();
    }
  };

  const localeMap: Record<LanguageCode, string> = {
    en: 'en-IN',
    mr: 'mr-IN',
  };

  const t = (key: string): string => {
    return translations[language]?.[key] || translations.en[key] || key;
  };

  return (
    <LanguageContext.Provider
      value={{
        language,
        setLanguage,
        ttsEnabled,
        setTtsEnabled,
        localeCode: localeMap[language],
        t,
      }}
    >
      {children}
    </LanguageContext.Provider>
  );
};

export const useLanguage = () => useContext(LanguageContext);
