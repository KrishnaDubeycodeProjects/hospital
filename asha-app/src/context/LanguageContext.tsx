import React, { createContext, useContext, useState, useEffect, ReactNode } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { SpeechEngine } from '../voice/speechEngine';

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
      appTitle: 'Aarogya Flow',
      appSubtitle: 'Care close to home, a healthier tomorrow.',
      grid: 'Grid',
      families: 'Families',
      followups: 'Follow-ups',
      meetings: 'Meetings',
      profile: 'Profile',
      more: 'Profile',

      // Common Buttons
      saveLocally: 'Save Locally',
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
      disease: 'NCD Screening',
      child: 'Child Health',
      selectFilter: 'Select Care Filter',
      sendDataToAnm: 'Send Data to ANM',
      sevenDays: 'Urgent (High Priority)',
      fifteenDays: 'Moderate (Review / ANC)',
      thirtyDays: 'Routine (Check-up Due)',
      visited: 'Visit Done',
      noData: 'Info Pending',
      viewMembers: 'View Members',
      lastVisited: 'Last Visited',
      nextVisit: 'Next Visit',

      // Rural Heatmap & Home Navigation
      allHouses: 'All (24 Houses)',
      suchi: 'List View',
      childHealth: 'Child Health',
      otherServices: 'Other Services',
      houseList: 'House List',
      registerList: 'Register List',
      villageHousesTitle: 'Village Houses (24)',
      villageHousesSubtitle: 'Check priority colour • Tap a house',
      legend7Days: 'Urgent (High Priority)',
      legend15Days: 'Moderate (Review / ANC)',
      legend30Days: 'Routine (Check-up Due)',
      legendVisited: 'Visit Done (All Clear)',
      legendNoData: 'New / Data Pending',
      anmDataSender: 'Send Records to ANM',
      anmDataSub: 'Securely sync offline recorded work',
      pendingLabel: 'Pending',
      vaccination: 'Vaccination',
      ncdDisease: 'NCD Check-up',
      sendToAnmBtn: 'Send to ANM',
      online: 'Online',
      syncing: 'Syncing...',
      saved: 'Saved',
      allPregnant: 'All Pregnant Women',
      ancDue: 'ANC Check-up Due',
      highRiskHrp: 'High Risk (HRP)',
      vaxDue: 'Vaccination Due',
      fillForm: 'Fill Form',
      vaxGiven: 'Vaccine Given',
      allChildren: 'All Children',
      growthWeight: 'Growth & Weight',
      familyPlanning: 'Family Planning',
      lactatingMother: 'Lactating Mother (PNC)',
      adolescentHealth: 'Adolescent Health',
      register18b: 'Register 18 B',
      register18a: 'Register 18 A',
      register18c: 'Register 18 C',
      expectedList: 'Expected Pregnancies List',
      childDueList: 'Child Vaccination Due List',
      otherBeneficiaries: 'Other Beneficiaries',

      // Families Screen
      searchPlaceholder: 'Search by name or house number',
      searchListening: 'Listening... please speak',
      allFilter: 'All',
      dueFilter: 'Due',
      visitedFilter: 'Visited',
      notVisitedFilter: 'Not Visited',
      addHousehold: 'Add Family',
      addHouseholdTitle: 'Register New Household',
      familyNameLabel: 'Family / Head Name',
      houseNumberLabel: 'House Number',
      phoneLabel: 'Primary Phone Number',
      dobLabel: 'Head Date of Birth (DD/MM/YYYY)',
      villageLabel: 'Village Name',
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
      chronicIssue: 'Chronic Illness',
      lastSurvey: 'Last Survey',

      // Survey
      pregnancyCare: 'Maternal & Child Care',
      speak: 'Speak',
      tapToSpeakObservation: 'Tap to record clinical voice note',
      listening: 'Listening...',
      spokenNotesLabel: 'Recorded Spoken Notes:',
      firstPregnancyQuestion: "Is this the beneficiary's first pregnancy? (Answer: Yes or No)",
      lmpLabel: 'Last Menstrual Period (LMP) Date',
      highRiskSymptomsLabel: 'Any severe danger signs or symptoms?',

      pending: 'Pending',
      completed: 'Completed',
      noPendingTasks: 'No pending follow-ups! All tasks are complete.',
      noCompletedTasks: 'No completed tasks recorded yet.',
      missedReferrals: 'Hospital Referrals',
      urgentReferralAlert: 'Hospital Referral Missed: Urgent home visit required!',
      referral15Alert: 'Hospital Referral Review: Follow-up visit due soon.',
      memberHealthProfile: 'Member Health Profile',
      clinicalSummary: 'Smart Clinical Summary',
      tapToListenSummary: 'Tap to listen (Offline Voice)',
      speakingSummary: 'Reading clinical summary...',
      stopSpeaking: 'Stop Audio',
      viewDetailedResponses: 'View Detailed Questionnaire',
      hideDetailedResponses: 'Hide Details',
      startNewSurvey: '+ Record New Survey',
      keyFindings: 'Key Findings & Clinical Alerts',

      // Send Data & Sync
      sendDataTitle: 'Send Data to ANM',
      selectCareSection: 'Select care section to transfer:',
      localDataReady: 'Local records ready to sync',
      scanAnmQr: 'Scan ANM QR Code',
      scanQrSubtitle: 'Point camera at the open form QR code on the ANM phone',
      privacyNote: 'Only data in the selected section will be transferred.',
      enterCodeManually: 'Enter ANM Name or Code',
      hideManualInput: 'Hide Manual Input',
      autoSyncServer: 'Auto-Sync with Central Server',
      connecting: 'Connecting...',
      dataSentSuccess: 'Data Sent Successfully!',
      dataSentSubtitle: 'Your field records are now synced with the ANM.',
      sendAnotherForm: 'Send Another Section',
      backToHome: 'Return to Home Screen',

      // Profile Screen
      profileTitle: 'ASHA Worker Profile',
      workerDetails: 'Worker Details',
      workerName: 'Worker Name',
      roleLabel: 'Role / Designation',
      villageSubCenter: 'Village / Sub-Centre',
      workerPhone: 'Phone Number',
      ashaId: 'NHM Registration ID',
      assignedAnm: 'Assigned ANM / Supervisor',
      appLanguage: 'App Language',
      profileSaved: 'Profile details saved successfully!',
    },
    mr: {
      // Branding & Navigation
      appTitle: 'आरोग्य फ्लो',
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
      edit: 'संपादित करा',
      add: 'जोडा',
      send: 'पाठवा',
      yes: 'होय',
      no: 'नाही',

      // Grid Screen
      all: 'सर्व',
      pregnancy: 'गरोदरपण',
      disease: 'आजारी तपासणी',
      child: 'बाल आरोग्य',
      selectFilter: 'विभाग फिल्टर निवडा',
      sendDataToAnm: 'एएनएमला डेटा पाठवा',
      sevenDays: 'गंभीर (उच्च प्राधान्य)',
      fifteenDays: 'मध्यम (तपासणी / ANC)',
      thirtyDays: 'सामान्य (नियमित तपासणी)',
      visited: 'भेट पूर्ण',
      noData: 'माहिती बाकी',
      viewMembers: 'सदस्य पहा',
      lastVisited: 'शेवटची भेट',
      nextVisit: 'पुढील भेट',

      // Rural Heatmap & Home Navigation
      allHouses: 'सर्व (२४ घरे)',
      suchi: 'सूची',
      childHealth: 'बाल आरोग्य',
      otherServices: 'इतर सेवा',
      houseList: 'घर यादी',
      registerList: 'नोंदवही यादी',
      villageHousesTitle: 'गावातील २४ घरे',
      villageHousesSubtitle: 'प्राधान्य रंग पहा • घरावर टॅप करा',
      legend7Days: 'गंभीर (उच्च प्राधान्य)',
      legend15Days: 'मध्यम (तपासणी / ANC)',
      legend30Days: 'सामान्य (नियमित तपासणी)',
      legendVisited: 'भेट पूर्ण (सर्व ठीक)',
      legendNoData: 'नवीन / माहिती बाकी',
      anmDataSender: 'एएनएम ताईंना माहिती पाठवा',
      anmDataSub: 'ऑफलाइन नोंदवलेले काम सुरक्षित पाठवा',
      pendingLabel: 'प्रलंबित',
      vaccination: 'लसीकरण',
      ncdDisease: 'रोग तपासणी',
      sendToAnmBtn: 'एएनएमला पाठवा',
      online: 'ऑनलाइन',
      syncing: 'सिंक होत आहे...',
      saved: 'जतन केले',
      allPregnant: 'सर्व गरोदर महिला',
      ancDue: 'तपासणी देय (ANC)',
      highRiskHrp: 'उच्च जोखीम (HRP)',
      vaxDue: 'लसीकरण देय',
      fillForm: 'फॉर्म भरा',
      vaxGiven: 'लस दिली',
      allChildren: 'सर्व मुले',
      growthWeight: 'वजन व वाढ',
      familyPlanning: 'कुटुंब नियोजन',
      lactatingMother: 'स्तनदा माता (PNC)',
      adolescentHealth: 'किशोरी आरोग्य',
      register18b: 'नोंदवही १८ ब',
      register18a: 'नोंदवही १८ अ',
      register18c: 'नोंदवही १८ क',
      expectedList: 'गरोदर अपेक्षित यादी',
      childDueList: 'बाल लसीकरण देय यादी',
      otherBeneficiaries: 'इतर सेवा लाभार्थी',

      // Families Screen
      searchPlaceholder: 'नाव किंवा घर क्रमांकाने शोधा',
      searchListening: 'ऐकत आहे... बोला',
      allFilter: 'सर्व',
      dueFilter: 'देय',
      visitedFilter: 'भेट दिली',
      notVisitedFilter: 'तपासणी बाकी',
      addHousehold: 'कुटुंब जोडा',
      addHouseholdTitle: 'नवीन कुटुंबाची नोंदणी करा',
      familyNameLabel: 'कुटुंबप्रमुखाचे नाव',
      houseNumberLabel: 'घर क्रमांक',
      phoneLabel: 'प्राथमिक फोन नंबर',
      dobLabel: 'प्रमुखाची जन्मतारीख (DD/MM/YYYY)',
      villageLabel: 'गावाचे नाव',
      membersCount: 'सदस्य',

      // Family Details
      familyFolder: 'कौटुंबिक फोल्डर',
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
      lastSurvey: 'शेवटचे सर्वेक्षण',

      // Survey
      pregnancyCare: 'मातृ व बाल संगोपन',
      speak: 'बोला',
      tapToSpeakObservation: 'तोंडी निरीक्षण नोंदवण्यासाठी टॅप करा',
      listening: 'ऐकत आहे...',
      spokenNotesLabel: 'नोंदवलेल्या तोंडी नोंदी:',
      firstPregnancyQuestion: 'ही लाभार्थीची पहिली गर्भधारणा आहे का? (उत्तर: होय किंवा नाही)',
      lmpLabel: 'शेवटच्या मासिक पाळीची तारीख (LMP)',
      highRiskSymptomsLabel: 'काही गंभीर धोक्याची लक्षणे आहेत का?',

      pending: 'प्रलंबित',
      completed: 'पूर्ण',
      noPendingTasks: 'कोणतेही प्रलंबित काम नाही! सर्व कामे पूर्ण आहेत.',
      noCompletedTasks: 'अद्याप कोणतेही पूर्ण काम नोंदवलेले नाही.',
      missedReferrals: 'रुग्णालय संदर्भ',
      urgentReferralAlert: 'रुग्णालय संदर्भ चुकला: तातडीने गृहभेट आवश्यक आहे!',
      referral15Alert: 'रुग्णालय संदर्भ आढावा: लवकरच पाठपुरावा भेट द्या.',
      memberHealthProfile: 'सदस्य आरोग्य प्रोफाइल',
      clinicalSummary: 'स्मार्ट वैद्यकीय सारांश',
      tapToListenSummary: 'ऐकण्यासाठी टॅप करा (ऑफलाइन आवाज)',
      speakingSummary: 'सारांश वाचत आहे...',
      stopSpeaking: 'आवाज थांबवा',
      viewDetailedResponses: 'तपशीलवार प्रश्नावली पहा',
      hideDetailedResponses: 'तपशील लपवा',
      startNewSurvey: '+ नवीन सर्वेक्षण नोंदवा',
      keyFindings: 'महत्त्वाचे निष्कर्ष व इशारे',

      // Send Data & Sync
      sendDataTitle: 'एएनएमला डेटा पाठवा',
      selectCareSection: 'पाठवण्यासाठी विभाग निवडा:',
      localDataReady: 'फोनमधील डेटा पाठवण्यासाठी तयार आहे',
      scanAnmQr: 'एएनएम क्यूआर कोड स्कॅन करा',
      scanQrSubtitle: 'एएनएमच्या फोनवरील उघड्या फॉर्मच्या क्यूआर कोडवर कॅमेरा धरा',
      privacyNote: 'फक्त निवडलेल्या विभागाचा डेटा पाठवला जाईल.',
      enterCodeManually: 'एएनएम नाव किंवा कोड लिहा',
      hideManualInput: 'मॅन्युअल इनपुट लपवा',
      autoSyncServer: 'सर्व्हरशी स्वयंचलित सिंक करा',
      connecting: 'कनेक्ट होत आहे...',
      dataSentSuccess: 'डेटा यशस्वीरित्या पाठवला!',
      dataSentSubtitle: 'तुमचे भरलेले फॉर्म एएनएमसोबत सिंक झाले आहेत.',
      sendAnotherForm: 'दुसरा विभाग पाठवा',
      backToHome: 'मुख्य पृष्ठावर परत जा',

      // Profile Screen
      profileTitle: 'आशा कार्यकर्ती प्रोफाइल',
      workerDetails: 'कार्यकर्ती तपशील',
      workerName: 'कार्यकर्तीचे नाव',
      roleLabel: 'पद / भूमिका',
      villageSubCenter: 'गाव / उपकेंद्र',
      workerPhone: 'फोन नंबर',
      ashaId: 'एनएचएम नोंदणी आयडी',
      assignedAnm: 'संबंधित एएनएम / पर्यवेक्षक',
      appLanguage: 'अ‍ॅप भाषा',
      profileSaved: 'प्रोफाइल तपशील यशस्वीरित्या जतन केले!',
    },
  };

  const LanguageContext = createContext<LanguageContextType>({
    language: 'en',
    setLanguage: () => { },
    ttsEnabled: true,
    setTtsEnabled: () => { },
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
              // Safely migrate legacy Hindi preference to English default
              setLanguageState('en');
              AsyncStorage.setItem(LANGUAGE_STORAGE_KEY, 'en').catch(() => { });
            }
          })
        .catch(() => { });

      AsyncStorage.getItem(TTS_STORAGE_KEY)
        .then((savedTts) => {
          if (savedTts === 'false') setTtsEnabledState(false);
          else if (savedTts === 'true') setTtsEnabledState(true);
        })
        .catch(() => { });
    }, []);

    const setLanguage = (lang: LanguageCode) => {
      const safeLang: LanguageCode = lang === 'mr' ? 'mr' : 'en';
      setLanguageState(safeLang);
      AsyncStorage.setItem(LANGUAGE_STORAGE_KEY, safeLang).catch(() => { });
    };

    const setTtsEnabled = (enabled: boolean) => {
      setTtsEnabledState(enabled);
      AsyncStorage.setItem(TTS_STORAGE_KEY, String(enabled)).catch(() => { });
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
