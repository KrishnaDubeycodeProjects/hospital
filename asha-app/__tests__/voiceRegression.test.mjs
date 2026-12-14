import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
const require = createRequire(path.join(ROOT, 'package.json'));
const ts = require('typescript');

function loadTsModule(relPath, customMocks = {}) {
  const fullPath = path.join(ROOT, relPath);
  const src = fs.readFileSync(fullPath, 'utf8');
  const transpiled = ts.transpileModule(src, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
      jsx: ts.JsxEmit.React,
    },
    fileName: fullPath,
  }).outputText;

  const mod = { exports: {} };
  const dir = path.dirname(fullPath);

  const localRequire = (spec) => {
    if (customMocks[spec]) return customMocks[spec];
    if (spec.startsWith('.')) {
      const base = path.resolve(dir, spec);
      for (const ext of ['.ts', '.tsx', '.js', '/index.ts', '/index.tsx']) {
        if (fs.existsSync(base + ext)) {
          const nextRel = path.relative(ROOT, base + ext).replace(/\\/g, '/');
          return loadTsModule(nextRel, customMocks);
        }
      }
      if (fs.existsSync(base)) {
        const nextRel = path.relative(ROOT, base).replace(/\\/g, '/');
        return loadTsModule(nextRel, customMocks);
      }
    }
    return require(spec);
  };

  const fn = new vm.Script(`(function(exports, require, module, __filename, __dirname) {\n${transpiled}\n})`, {
    filename: fullPath,
  });
  const compiled = fn.runInThisContext();
  compiled(mod.exports, localRequire, mod, fullPath, dir);
  return mod.exports;
}

function createMocks(overrides = {}) {
  const alerts = [];
  const speechCalls = [];
  const rnMock = {
    Platform: { OS: overrides.platformOS || 'web', Version: 33 },
    Alert: { alert: (t, m) => alerts.push({ t, m }) },
    Linking: { openURL: async () => {}, sendIntent: async () => {} },
  };
  const speechMock = {
    getAvailableVoicesAsync: overrides.getAvailableVoicesAsync || (async () => []),
    speak: (text, opts) => speechCalls.push({ text, opts }),
    stop: async () => {},
  };
  const expoSpeechRecognitionMock = {
    ExpoSpeechRecognitionModule: {
      isRecognitionAvailable: overrides.isRecognitionAvailable || (() => true),
      supportsOnDeviceRecognition: overrides.supportsOnDeviceRecognition || (() => true),
      getSupportedLocales: overrides.getSupportedLocales || (async () => ({ locales: ['en-IN', 'mr-IN'], installedLocales: ['en-IN', 'mr-IN'] })),
      getSpeechRecognitionServices: () => ['com.google.android.as'],
      requestPermissionsAsync: overrides.requestPermissionsAsync || (async () => ({ granted: true })),
      start: overrides.recStart || (() => {}),
      stop: overrides.recStop || (() => {}),
      abort: overrides.recAbort || (() => {}),
    },
    useSpeechRecognitionEvent: () => {},
  };
  return {
    alerts,
    speechCalls,
    mocks: {
      'react-native': rnMock,
      'expo-speech': speechMock,
      'expo-speech-recognition': expoSpeechRecognitionMock,
      '@react-native-async-storage/async-storage': { getItem: async () => null, setItem: async () => {} },
      '@react-native-community/netinfo': {
        default: { fetch: async () => ({ isConnected: true, isInternetReachable: true }) },
      },
      'expo-constants': { default: {} },
    },
  };
}

// ---------------------------------------------------------------------------
// 1. Voice Data Extraction & Spoken Numbers (smartExtract.ts)
// ---------------------------------------------------------------------------

const { mocks: baseMocks } = createMocks();
const smartExtract = loadTsModule('src/voice/smartExtract.ts', baseMocks);
const voiceFeedback = loadTsModule('src/voice/voiceFeedback.ts', baseMocks);
const voicePackPrompt = loadTsModule('src/voice/voicePackPrompt.ts', baseMocks);
const fuzzySearch = loadTsModule('src/services/fuzzySearch.ts', baseMocks);
const clinicalSummary = loadTsModule('src/services/clinicalSummary.ts', baseMocks);
const voiceTransliterate = loadTsModule('src/voice/voiceTransliterate.ts', baseMocks);

test('phone extraction handles English, Marathi digits/words, double/triple, +91/0 and rejects invalid lengths/ambiguity', () => {
  assert.equal(smartExtract.extractPhone('my number is 9 8 double 6 543210'), '9866543210');
  assert.equal(smartExtract.extractPhone('फोन नंबर ९८२३४५६७८९'), '9823456789');
  assert.equal(smartExtract.extractPhone('नऊ आठ दोन तीन चार पाच सहा सात शून्य एक'), '9823456701');
  assert.equal(smartExtract.extractPhone('९ डबल ८ ७६५४३२१'), '9887654321');
  assert.equal(smartExtract.extractPhone('+91 9823456789'), '9823456789');
  assert.equal(smartExtract.extractPhone('09823456789'), '9823456789');
  // Boundary & ambiguous rejections
  assert.equal(smartExtract.extractPhone('98234'), '');
  assert.equal(smartExtract.extractPhone('98234567890'), '');
  assert.equal(smartExtract.extractPhone('0000000000'), '');
  assert.equal(smartExtract.extractPhone('9823456789 or 9823456780'), '');
});

test('age extraction supports multi-digit English/Marathi numbers and rejects out-of-range/ambiguous/decimals', () => {
  assert.equal(smartExtract.extractAge('age is twenty eight years'), '28');
  assert.equal(smartExtract.extractAge('वय वीस वर्षे'), '20');
  assert.equal(smartExtract.extractAge('वय अठ्ठावीस वर्षे'), '28');
  assert.equal(smartExtract.extractAge('वय ३२ वर्षे'), '32');
  assert.equal(smartExtract.extractAge('one hundred ten'), '110');
  assert.equal(smartExtract.extractAge('एकशे दहा'), '110');
  // Reject out-of-range, decimals, negatives, conflicting numbers
  assert.equal(smartExtract.extractAge('121'), '');
  assert.equal(smartExtract.extractAge('-5'), '');
  assert.equal(smartExtract.extractAge('25.5'), '');
  assert.equal(smartExtract.extractAge('25 or 30'), '');
  assert.equal(smartExtract.extractAge('२५ किंवा ३०'), '');
});

test('decimal measurements support English/Marathi multi-digit words, Marathi fractions, and reject ambiguous decimals', () => {
  assert.equal(smartExtract.extractDecimal('haemoglobin ten point five'), '10.5');
  assert.equal(smartExtract.extractDecimal('दहा पॉईंट पाच'), '10.5');
  assert.equal(smartExtract.extractDecimal('९ पॉईंट ५'), '9.5');
  assert.equal(smartExtract.extractDecimal('साडे नऊ'), '9.5');
  assert.equal(smartExtract.extractDecimal('साडे दहा'), '10.5');
  assert.equal(smartExtract.extractDecimal('दीड'), '1.5');
  assert.equal(smartExtract.extractDecimal('अडीच'), '2.5');
  assert.equal(smartExtract.extractDecimal('weight fifty five point two'), '55.2');
  // Reject orphan dot words, negative values, ambiguity
  assert.equal(smartExtract.extractDecimal('haemoglobin point five'), '');
  assert.equal(smartExtract.extractDecimal('bleh point 5'), '');
  assert.equal(smartExtract.extractDecimal('-6.5'), '');
  assert.equal(smartExtract.extractDecimal('9.5 or 10.2'), '');
});

test('number (integer) extraction supports spoken multi-digit numbers and rejects decimals or ambiguity', () => {
  assert.equal(smartExtract.extractForKind('number', 'thirty tablets'), '30');
  assert.equal(smartExtract.extractForKind('number', 'तीस गोळ्या'), '30');
  assert.equal(smartExtract.extractForKind('number', 'तीनशे साठ'), '360');
  assert.equal(smartExtract.extractForKind('number', '10.5'), '');
  assert.equal(smartExtract.extractForKind('number', '10 or 20'), '');
  assert.equal(smartExtract.extractForKind('number', '-4'), '');
});

test('BP extraction supports multi-digit English/Marathi and enforces physiological & ambiguity bounds', () => {
  assert.equal(smartExtract.extractBp('BP 120 by 80'), '120/80');
  assert.equal(smartExtract.extractBp('one twenty by eighty'), '120/80');
  assert.equal(smartExtract.extractBp('one hundred and thirty over eighty five'), '130/85');
  assert.equal(smartExtract.extractBp('बीपी १२० बाय ८०'), '120/80');
  assert.equal(smartExtract.extractBp('एकशे वीस बाय ऐंशी'), '120/80');
  assert.equal(smartExtract.extractBp('एकशे चाळीस भागिले नव्वद'), '140/90');
  // Reject inverted, out-of-range, decimals, or 3+ conflicting numbers
  assert.equal(smartExtract.extractBp('80 by 120'), '');
  assert.equal(smartExtract.extractBp('300 by 80'), '');
  assert.equal(smartExtract.extractBp('40 by 20'), '');
  assert.equal(smartExtract.extractBp('12.5 by 80'), '');
  assert.equal(smartExtract.extractBp('120 or 130 by 80'), '');
});

test('house number extraction preserves English and Marathi suffixes without dropping Devanagari wing letters', () => {
  assert.equal(smartExtract.extractHouse('house number 42B'), '42B');
  assert.equal(smartExtract.extractHouse('house number forty two b'), '42B');
  assert.equal(smartExtract.extractHouse('घर क्रमांक १२ अ'), '12 अ');
  assert.equal(smartExtract.extractHouse('घर क्रमांक चाळीस ब'), '40 ब');
  assert.equal(smartExtract.extractHouse('12/A'), '12/A');
  assert.equal(smartExtract.extractHouse('12/अ'), '12/अ');
  assert.equal(smartExtract.extractHouse('घर क्रमांक ०'), '');
  assert.equal(smartExtract.extractHouse('12 or 14'), '');
});

test('names, addresses, notes preservation & cross-script voice search work for English and Marathi', () => {
  assert.equal(smartExtract.extractName('My name is Sunita Patil'), 'Sunita Patil');
  assert.equal(smartExtract.extractName('माझे नाव सुनीता पाटील आहे'), 'सुनीता पाटील');
  assert.equal(smartExtract.extractName('राधा देशमुख'), 'राधा देशमुख');
  assert.equal(smartExtract.applySpokenValue('text', '', 'मु. पो. शिरूर, जि. पुणे'), 'मु. पो. शिरूर, जि. पुणे');
  assert.equal(smartExtract.applySpokenValue('long', 'जुनी नोंद.', 'ताप आणि अंगदुखी'), 'जुनी नोंद. ताप आणि अंगदुखी');
  // Ambiguous clinical value does not overwrite valid prior value
  assert.equal(smartExtract.applySpokenValue('bp', '120/80', '80 by 120'), null);

  assert.equal(smartExtract.extractSearchQuery('राधाचे कुटुंब शोधा'), 'राधा');
  assert.equal(smartExtract.extractSearchQuery('घर क्रमांक १२ अ'), '12 अ');
  const hits = fuzzySearch.fuzzySearchFamilies(
    'सुनीता',
    [{ id: 'f1', headName: 'Sunita Patil', houseNumber: '12' }],
    [{ id: 'm1', familyUnitId: 'f1', name: 'Sunita Patil' }]
  );
  assert.equal(hits.length, 1);
  assert.equal(hits[0].family.id, 'f1');
});

// ---------------------------------------------------------------------------
// 2. Voice Engine Selection, Async voiceschanged & Fallback Blocking
// ---------------------------------------------------------------------------

test('selectWebVoice prioritizes exact en-IN / mr-IN before base matches and never falls back to Hindi', () => {
  const { mocks } = createMocks({ platformOS: 'web' });
  const engine = loadTsModule('src/voice/speechEngine.ts', mocks);

  const voices = [
    { lang: 'hi-IN', name: 'Google Hindi', localService: true },
    { lang: 'en-US', name: 'Google US English', localService: true },
    { lang: 'en-IN', name: 'Microsoft Ravi', localService: false },
    { lang: 'mr-IN', name: 'Google Marathi', localService: true },
  ];

  assert.equal(engine.selectWebVoice(voices, 'en-IN')?.name, 'Microsoft Ravi');
  assert.equal(engine.selectWebVoice(voices, 'mr-IN')?.name, 'Google Marathi');

  // Without Marathi voice, Marathi must return null rather than picking Hindi or English
  const noMarathi = voices.filter((v) => !v.lang.startsWith('mr'));
  assert.equal(engine.selectWebVoice(noMarathi, 'mr-IN'), null);
});

test('Web SpeechEngine handles async voiceschanged and blocks unrelated fallback when Marathi voice missing', async () => {
  /** @type {any[]} */
  const spokenUtterances = [];
  /** @type {(() => void) | null} */
  let changedHandler = null;
  /** @type {Array<{ lang: string; name: string; localService: boolean }>} */
  let voicesList = [];
  const g = /** @type {any} */ (globalThis);

  class MockSpeechSynthesisUtterance {
    /** @param {string} [text] */
    constructor(text = '') {
      this.text = text;
      this.lang = '';
      /** @type {any} */
      this.voice = null;
      this.rate = 1;
      /** @type {(() => void) | undefined} */
      this.onstart = undefined;
      /** @type {(() => void) | undefined} */
      this.onend = undefined;
    }
  }

  g.SpeechSynthesisUtterance = MockSpeechSynthesisUtterance;
  g.window = {
    SpeechSynthesisUtterance: MockSpeechSynthesisUtterance,
    speechSynthesis: {
      cancel: () => {},
      getVoices: () => voicesList,
      /** @param {string} ev @param {() => void} fn */
      addEventListener: (ev, fn) => {
        if (ev === 'voiceschanged') changedHandler = fn;
      },
      /** @param {string} _ev @param {() => void} _fn */
      removeEventListener: (_ev, _fn) => {
        changedHandler = null;
      },
      /** @param {MockSpeechSynthesisUtterance} u */
      speak: (u) => {
        spokenUtterances.push(u);
        u.onstart?.();
        u.onend?.();
      },
    },
  };

  try {
    const { mocks } = createMocks({ platformOS: 'web' });
    const fb = loadTsModule('src/voice/voiceFeedback.ts', mocks);
    const engine = loadTsModule('src/voice/speechEngine.ts', { ...mocks, './voiceFeedback': fb });

    // Case A: voices load asynchronously via voiceschanged with mr-IN voice
    let endedA = false;
    const speakPromise = engine.SpeechEngine.speak('नमस्कार आशा', 'mr-IN', 0.9, undefined, () => {
      endedA = true;
    });
    voicesList = [{ lang: 'mr-IN', name: 'Marathi Voice', localService: true }];
    if (changedHandler) changedHandler();
    await speakPromise;
    assert.equal(spokenUtterances.length, 1);
    assert.equal(spokenUtterances[0].voice.lang, 'mr-IN');
    assert.equal(endedA, true);

    // Case B: only hi-IN + en-IN voices exist when mr-IN requested -> must NOT speak Hindi/English, must emit Marathi notice
    spokenUtterances.length = 0;
    voicesList = [
      { lang: 'hi-IN', name: 'Hindi Voice', localService: true },
      { lang: 'en-IN', name: 'English Voice', localService: true },
    ];
    let endedB = false;
    await engine.SpeechEngine.speak('नमस्कार', 'mr-IN', 0.9, undefined, () => {
      endedB = true;
    });
    assert.equal(spokenUtterances.length, 0);
    assert.equal(endedB, true);
    assert.ok(fb.getActiveVoiceNotice()?.message.includes('मराठी आवाज उपलब्ध नाही'));
  } finally {
    delete g.window;
    delete g.SpeechSynthesisUtterance;
  }
});

test('Native SpeechEngine prioritizes exact locale and refuses silent fallback when voice availability is missing or unknown', async () => {
  // Missing / unknown case (voices list returns empty)
  const unknownSetup = createMocks({
    platformOS: 'android',
    getAvailableVoicesAsync: async () => [],
  });
  const engineUnknown = loadTsModule('src/voice/speechEngine.ts', unknownSetup.mocks);
  let ended = false;
  await engineUnknown.SpeechEngine.speak('बाळाचे लसीकरण', 'mr-IN', 0.9, undefined, () => {
    ended = true;
  });
  assert.equal(unknownSetup.speechCalls.length, 0);
  assert.equal(ended, true);
  assert.equal(unknownSetup.alerts.length, 1);
  assert.ok(unknownSetup.alerts[0].t.includes('मराठी आवाज'));

  // Ready case with exact en-IN and mr-IN prioritized over base voices
  const readySetup = createMocks({
    platformOS: 'android',
    getAvailableVoicesAsync: async () => [
      { language: 'en-US', identifier: 'en-us-x-sfg-local' },
      { language: 'en-IN', identifier: 'en-in-x-ene-local' },
      { language: 'mr-IN', identifier: 'mr-in-x-mrb-local' },
    ],
  });
  const engineReady = loadTsModule('src/voice/speechEngine.ts', readySetup.mocks);
  await engineReady.SpeechEngine.speak('चाचणी', 'mr-IN');
  assert.equal(readySetup.speechCalls.length, 1);
  assert.equal(readySetup.speechCalls[0].opts.voice, 'mr-in-x-mrb-local');
});

// ---------------------------------------------------------------------------
// 3. Dictation Locale, Permissions, Start/Stop & Localized Errors
// ---------------------------------------------------------------------------

test('Dictation emits speech-unsupported / not-allowed cleanly and stops idle pending session safely', async () => {
  // Unsupported recognition engine
  const unsup = createMocks({ isRecognitionAvailable: () => false });
  const dicUnsup = loadTsModule('src/voice/dictation.ts', unsup.mocks);
  assert.equal(dicUnsup.speechLocale('en'), 'en-IN');
  assert.equal(dicUnsup.speechLocale('mr'), 'mr-IN');
  assert.equal(dicUnsup.speechLocale('hi'), 'en-IN');

  let errCode = null;
  let endHeard = null;
  await new Promise((resolve) => {
    dicUnsup.Dictation.start('mr-IN', {
      onFinal: () => {},
      onError: (c) => { errCode = c; },
      onEnd: (h) => { endHeard = h; resolve(); },
    });
  });
  assert.equal(errCode, 'speech-unsupported');
  assert.equal(endHeard, false);

  // Stop called immediately before async permission resolves cleanly terminates session
  const denied = createMocks({
    requestPermissionsAsync: async () => ({ granted: false }),
  });
  const dicDenied = loadTsModule('src/voice/dictation.ts', denied.mocks);
  let deniedErr = null;
  await new Promise((resolve) => {
    dicDenied.Dictation.start('mr-IN', {
      onFinal: () => {},
      onError: (c) => { deniedErr = c; },
      onEnd: () => resolve(),
    });
  });
  assert.equal(deniedErr, 'not-allowed');

  let endedViaStop = false;
  dicDenied.Dictation.start('en-IN', {
    onFinal: () => {},
    onEnd: () => { endedViaStop = true; },
  });
  dicDenied.Dictation.stop();
  assert.equal(endedViaStop, true);
  assert.equal(dicDenied.Dictation.activeId(), null);
});

test('All voice error messages and ClinicalSummary spoken text use English or Marathi only (never Hindi)', () => {
  const codes = [
    'not-allowed', 'audio-capture', 'network', 'service-not-allowed',
    'speech-unsupported', 'language-not-supported', 'language-pack-missing',
    'language-pack-downloading', 'busy', 'no-speech', 'tts-unavailable', 'start-failed',
  ];
  for (const code of codes) {
    const en = voiceFeedback.getVoiceErrorMessage(code, 'en-IN');
    const mr = voiceFeedback.getVoiceErrorMessage(code, 'mr-IN');
    assert.ok(en.length > 10, `EN missing for ${code}`);
    assert.ok(mr.length > 10, `MR missing for ${code}`);
    assert.ok(!/माइक्रोफोन|नहीं|हैं/.test(mr), `Hindi leaked into MR error for ${code}: ${mr}`);
  }
  assert.equal(voicePackPrompt.voiceLanguageName('en-IN'), 'English');
  assert.equal(voicePackPrompt.voiceLanguageName('mr-IN'), 'मराठी');

  const member = { id: 'm1', name: 'Kavita Jadhav', gender: 'Female', isPregnant: true, expectedDeliveryDate: '2026-08-15', isHrp: true };
  const enSum = clinicalSummary.generateClinicalSummary(member, undefined, 'en');
  const mrSum = clinicalSummary.generateClinicalSummary(member, undefined, 'mr');
  assert.ok(enSum.spokenText.includes('High-risk pregnancy'));
  assert.ok(mrSum.spokenText.includes('सारांश') && !mrSum.spokenText.includes('नहीं'));
});

test('LanguageContext maintains strict EN/MR key parity and excludes Hindi selectors in UI', () => {
  const langSrc = fs.readFileSync(path.join(ROOT, 'src/context/LanguageContext.tsx'), 'utf8');
  assert.ok(langSrc.includes("export type LanguageCode = 'en' | 'mr';"));
  assert.ok(langSrc.includes("export const TTS_STORAGE_KEY = '@asha_tts_enabled';"));

  const enBlock = langSrc.match(/en:\s*\{([\s\S]*?)\n\s*\},\s*\n\s*mr:/)?.[1] || '';
  const mrBlock = langSrc.match(/mr:\s*\{([\s\S]*?)\n\s*\},\s*\n\s*\};/)?.[1] || '';
  const extractKeys = (block) => [...block.matchAll(/^\s*([a-zA-Z0-9_]+)\s*:/gm)].map((m) => m[1]);
  const enKeys = new Set(extractKeys(enBlock));
  const mrKeys = new Set(extractKeys(mrBlock));
  assert.ok(enKeys.size > 100);
  const missingInMr = [...enKeys].filter((k) => !mrKeys.has(k));
  const missingInEn = [...mrKeys].filter((k) => !enKeys.has(k));
  assert.deepEqual(missingInMr, []);
  assert.deepEqual(missingInEn, []);

  const loginSrc = fs.readFileSync(path.join(ROOT, 'src/screens/LoginScreen.tsx'), 'utf8');
  const profileSrc = fs.readFileSync(path.join(ROOT, 'src/screens/ProfileScreen.tsx'), 'utf8');
  assert.ok(!loginSrc.includes('हिन्दी') && !loginSrc.includes('हिंदी'));
  assert.ok(!profileSrc.includes('हिन्दी') && !profileSrc.includes('हिंदी'));
  assert.ok(loginSrc.includes("(['en', 'mr'] as const)"));
  assert.ok(profileSrc.includes("label: 'मराठी'") && profileSrc.includes("label: 'English'"));
});

test('Hindi, Marathi, and English voice input detection, phone digits, numbers, and bilingual name popup work cleanly', () => {
  // Language detection across EN, MR, HI
  assert.equal(voiceTransliterate.detectSpokenLanguage('my name is Krishna'), 'en');
  assert.equal(voiceTransliterate.detectSpokenLanguage('माझे नाव कृष्णा आहे'), 'mr');
  assert.equal(voiceTransliterate.detectSpokenLanguage('मेरा नाम कृष्णा है'), 'hi');

  // Phone digits across Hindi Devanagari words, Romanized HI/MR, and repeat/or markers
  assert.equal(smartExtract.extractPhone('नौ आठ दो तीन चार पांच छह सात जीरो एक'), '9823456701');
  assert.equal(smartExtract.extractPhone('ek do teen char paanch chhah saat aath nau shunya'), '1234567890');
  assert.equal(smartExtract.extractPhone('दोहरा 9 आठ सात छह पांच चार तीन दो एक'), '9987654321');
  assert.equal(smartExtract.extractPhone('9823456789 या 9823456780'), '');

  // Hindi numbers, decimals, BP, house number, and search fillers
  assert.equal(smartExtract.extractAge('मेरी उम्र अट्ठाईस साल है'), '28');
  assert.equal(smartExtract.extractDecimal('साढ़े नौ'), '9.5');
  assert.equal(smartExtract.extractDecimal('डेढ़'), '1.5');
  assert.equal(smartExtract.extractDecimal('ढाई'), '2.5');
  assert.equal(smartExtract.extractDecimal('दस दशमलव पांच'), '10.5');
  assert.equal(smartExtract.extractBp('एक सौ बीस बाय अस्सी'), '120/80');
  assert.equal(smartExtract.extractHouse('मकान नंबर ४२ ब'), '42 ब');
  assert.equal(smartExtract.extractSearchQuery('कृष्णा का परिवार खोजो', 'en'), 'Krishna');
  assert.equal(smartExtract.extractSearchQuery('कृष्णा का परिवार खोजो', 'mr'), 'कृष्णा');

  // Dual English <-> Marathi name output (e.g. EN UI shows Krishna + Marathi popup कृष्णा)
  const krishnaEnMode = smartExtract.applySpokenValueWithMeta('name', '', 'my name is Krishna', 'en');
  assert.ok(krishnaEnMode);
  assert.equal(krishnaEnMode.value, 'Krishna');
  assert.equal(krishnaEnMode.englishText, 'Krishna');
  assert.equal(krishnaEnMode.marathiText, 'कृष्णा');

  const krishnaDevaInEnMode = smartExtract.applySpokenValueWithMeta('name', '', 'मेरा नाम कृष्णा है', 'en');
  assert.ok(krishnaDevaInEnMode);
  assert.equal(krishnaDevaInEnMode.value, 'Krishna');
  assert.equal(krishnaDevaInEnMode.marathiText, 'कृष्णा');

  const krishnaInMrMode = smartExtract.applySpokenValueWithMeta('name', '', 'Krishna', 'mr');
  assert.ok(krishnaInMrMode);
  assert.equal(krishnaInMrMode.value, 'कृष्णा');
  assert.equal(krishnaInMrMode.englishText, 'Krishna');

  const sunitaMrMode = smartExtract.applySpokenValueWithMeta('name', '', 'Sunita Patil', 'mr');
  assert.ok(sunitaMrMode);
  assert.equal(sunitaMrMode.value, 'सुनीता पाटील');
  assert.equal(sunitaMrMode.englishText, 'Sunita Patil');

  // Domain term translation across EN/MR/HI while keeping unknown proper nouns/addresses intact
  assert.equal(voiceTransliterate.translateVoiceText('बुखार और खांसी', 'mr'), 'ताप आणि खोकला');
  assert.equal(voiceTransliterate.translateVoiceText('बुखार और खांसी', 'en'), 'Fever and cough');
  assert.equal(voiceTransliterate.translateVoiceText('मकान बंद', 'mr'), 'घर बंद');
  assert.equal(voiceTransliterate.translateVoiceText('घर बंद', 'en'), 'House locked');
  assert.equal(smartExtract.applySpokenValue('text', '', 'मु. पो. शिरूर, जि. पुणे', 'mr'), 'मु. पो. शिरूर, जि. पुणे');
});

test('Marathi STT runs standard recognizer without blocking when offline ASR pack is missing and Marathi TTS accepts mar-IN voices', async () => {
  const startCalls = [];
  const baseSetup = createMocks({
    platformOS: 'android',
    supportsOnDeviceRecognition: () => true,
    getSupportedLocales: async () => ({ locales: ['en-IN', 'mr-IN'], installedLocales: ['en-IN'] }),
    getAvailableVoicesAsync: async () => [
      { language: 'en-IN', identifier: 'en-in-x-ene-local' },
      { language: 'mar-IN', identifier: 'mar-in-x-mrb-local' },
    ],
  });
  const origStart = baseSetup.mocks['expo-speech-recognition'].ExpoSpeechRecognitionModule.start;
  baseSetup.mocks['expo-speech-recognition'].ExpoSpeechRecognitionModule.start = (opts) => {
    startCalls.push(opts);
    return origStart(opts);
  };

  const dic = loadTsModule('src/voice/dictation.ts', baseSetup.mocks);
  await new Promise((resolve) => {
    dic.Dictation.start('mr-IN', {
      onFinal: () => {},
      onError: () => {},
      onEnd: () => resolve(),
    });
    setTimeout(() => {
      dic.Dictation._result('माझे नाव सुनीता आहे', true);
      dic.Dictation._end();
    }, 30);
  });

  assert.equal(startCalls.length, 1);
  assert.equal(startCalls[0].lang, 'mr-IN');
  assert.equal(startCalls[0].requiresOnDeviceRecognition, false);

  const engine = loadTsModule('src/voice/speechEngine.ts', baseSetup.mocks);
  await engine.SpeechEngine.speak('नमस्कार आशा ताई', 'mr-IN');
  assert.equal(baseSetup.speechCalls.length, 1);
  assert.equal(baseSetup.speechCalls[0].opts.voice, 'mar-in-x-mrb-local');
});

test('Offline Marathi STT discovers mr-IN inside Google TTS service package and phone extraction handles Marathi speech variants', async () => {
  // Marathi ASR phone speech variants
  assert.equal(smartExtract.extractPhone('माझा मोबाईल नंबर नऊ आठ दोन तीन चार पाच सहा सात शून्य नव आहे'), '9823456709');
  assert.equal(smartExtract.extractPhone('घर ४ मोबाईल नंबर ९८२३४५६७८९'), '9823456789');
  assert.equal(smartExtract.extractPhone('९ डबल८ सात सहा ५४३२१'), '9887654321');
  assert.equal(smartExtract.extractPhone('अठ्ठ्याण्णव वीस बेचाळीस पंचावन्न बारा'), '9820425512');

  const startCalls = [];
  const offlineSetup = createMocks({
    platformOS: 'android',
    supportsOnDeviceRecognition: () => true,
    getSupportedLocales: async (arg) => {
      if (arg?.androidRecognitionServicePackage === 'com.google.android.tts') {
        return { locales: ['en-IN', 'mr-IN'], installedLocales: ['en-IN', 'mr-IN'] };
      }
      return { locales: ['en-IN', 'mr-IN'], installedLocales: ['en-IN'] };
    },
  });
  offlineSetup.mocks['@react-native-community/netinfo'] = {
    default: { fetch: async () => ({ isConnected: false, isInternetReachable: false }) },
  };
  offlineSetup.mocks['expo-speech-recognition'].ExpoSpeechRecognitionModule.start = (opts) => {
    startCalls.push(opts);
  };

  const dic = loadTsModule('src/voice/dictation.ts', offlineSetup.mocks);
  await new Promise((resolve) => {
    dic.Dictation.start('mr-IN', {
      onFinal: () => {},
      onError: () => {},
      onEnd: () => resolve(),
    });
    setTimeout(() => {
      dic.Dictation._result('नऊ आठ दोन तीन चार पाच सहा सात शून्य नव', true);
      dic.Dictation._end();
    }, 30);
  });

  assert.equal(startCalls.length, 1);
  assert.equal(startCalls[0].lang, 'mr-IN');
  // Must keep requiresOnDeviceRecognition false when using com.google.android.tts so ExpoSpeechService does not override the package
  assert.equal(startCalls[0].requiresOnDeviceRecognition, false);
  assert.equal(startCalls[0].androidRecognitionServicePackage, 'com.google.android.tts');
  assert.equal(startCalls[0].androidIntentOptions?.EXTRA_PREFER_OFFLINE, true);
});

test('Offline Marathi STT cascades across Google TTS, Google App, and short mr when Android on-device recognizer errors', async () => {
  const startCalls = [];
  const finals = [];
  const offlineSetup = createMocks({
    platformOS: 'android',
    supportsOnDeviceRecognition: () => true,
    getSupportedLocales: async (arg) => {
      if (!arg?.androidRecognitionServicePackage || arg.androidRecognitionServicePackage === 'com.google.android.as') {
        return { locales: ['en-IN', 'mr-IN'], installedLocales: ['en-IN', 'mr-IN'] };
      }
      return { locales: ['en-IN', 'mr-IN'], installedLocales: ['en-IN', 'mr-IN'] };
    },
  });
  offlineSetup.mocks['@react-native-community/netinfo'] = {
    default: { fetch: async () => ({ isConnected: false, isInternetReachable: false }) },
  };
  offlineSetup.mocks['expo-speech-recognition'].ExpoSpeechRecognitionModule.start = (opts) => {
    startCalls.push(opts);
  };

  const dic = loadTsModule('src/voice/dictation.ts', offlineSetup.mocks);
  await new Promise((resolve) => {
    dic.Dictation.start('mr-IN', {
      onFinal: (t) => finals.push(t),
      onError: () => {},
      onEnd: () => resolve(),
    });
    setTimeout(() => {
      // Attempt 1 (com.google.android.as) fails offline -> triggers com.google.android.tts
      dic.Dictation._error('network');
      dic.Dictation._end();
      // Attempt 2 (com.google.android.tts) fails -> triggers com.google.android.googlequicksearchbox
      dic.Dictation._error('language-not-supported');
      dic.Dictation._end();
      // Attempt 3 succeeds with Marathi transcript
      dic.Dictation._result('नवीन घर ४०२', true);
      dic.Dictation._end();
    }, 30);
  });

  assert.equal(startCalls.length, 3);
  assert.equal(startCalls[1].androidRecognitionServicePackage, 'com.google.android.tts');
  assert.equal(startCalls[1].requiresOnDeviceRecognition, false);
  assert.equal(startCalls[1].androidIntentOptions?.EXTRA_PREFER_OFFLINE, true);
  assert.equal(startCalls[2].androidRecognitionServicePackage, 'com.google.android.googlequicksearchbox');
  assert.equal(startCalls[2].requiresOnDeviceRecognition, false);
  assert.equal(finals[0], 'नवीन घर ४०२');
});

test('fuzzySearchFamilies and extractSearchQuery find matches by house, flat, building, area, phone, head, and member across scripts', () => {
  const fams = [
    {
      id: 'f-sunita',
      houseNumber: '12',
      sequentialNumber: 12,
      headName: 'Sunita Patil',
      primaryPhone: '9823456789',
      villageName: 'Navghar',
      areaName: 'Bhayandar East',
      clusterName: 'Navghar Nagar',
      buildingName: 'Sai Residency',
      wing: 'B',
      floor: '2',
      flatUnitNumber: '204',
    },
    {
      id: 'f-radha',
      houseNumber: '45',
      sequentialNumber: 45,
      headName: 'राधा देशमुख',
      primaryPhone: '9820112233',
      villageName: 'Miragaon',
      areaName: 'Mira Road',
      buildingName: 'Shanti Sadan',
    },
  ];
  const mems = [
    { id: 'm1', familyUnitId: 'f-sunita', name: 'Asha Patil', phone: '9876543210' },
    { id: 'm2', familyUnitId: 'f-radha', name: 'रमेश देशमुख' },
  ];

  // House number in English & Marathi numerals
  assert.equal(fuzzySearch.fuzzySearchFamilies('12', fams, mems)[0].family.id, 'f-sunita');
  assert.equal(fuzzySearch.fuzzySearchFamilies('४५', fams, mems)[0].family.id, 'f-radha');
  // Flat, building, area, phone, and member names
  assert.equal(fuzzySearch.fuzzySearchFamilies('204', fams, mems)[0].family.id, 'f-sunita');
  assert.equal(fuzzySearch.fuzzySearchFamilies('Mira Road', fams, mems)[0].family.id, 'f-radha');
  assert.equal(fuzzySearch.fuzzySearchFamilies('9820112233', fams, mems)[0].family.id, 'f-radha');
  assert.equal(fuzzySearch.fuzzySearchFamilies('आशा', fams, mems)[0].family.id, 'f-sunita');
  // Spoken search extraction keeps phone or mixed building+flat or house number
  assert.equal(smartExtract.extractSearchQuery('9820112233', 'en'), '9820112233');
  assert.equal(smartExtract.extractSearchQuery('Shanti Sadan 204', 'en'), 'shanti sadan 204');
});
