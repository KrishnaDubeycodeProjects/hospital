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
      supportsOnDeviceRecognition: () => true,
      getSupportedLocales: async () => ({ locales: ['hi-IN', 'en-IN', 'mr-IN'], installedLocales: ['hi-IN', 'en-IN', 'mr-IN'] }),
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
      'expo-constants': { default: {} },
    },
  };
}

const { mocks: baseMocks } = createMocks();
const smartExtract = loadTsModule('src/voice/smartExtract.ts', baseMocks);
const voiceFeedback = loadTsModule('src/voice/voiceFeedback.ts', baseMocks);
const voicePackPrompt = loadTsModule('src/voice/voicePackPrompt.ts', baseMocks);

test('phone extraction handles Hindi, Marathi, English digits/words & rejects ambiguous', () => {
  assert.equal(smartExtract.extractPhone('my number is 9 8 double 6 543210'), '9866543210');
  assert.equal(smartExtract.extractPhone('मेरा नंबर है 88509 34544'), '8850934544');
  assert.equal(smartExtract.extractPhone('फोन नंबर ९८२३४५६७८९'), '9823456789');
  assert.equal(smartExtract.extractPhone('नऊ आठ दोन तीन चार पाच सहा सात शून्य एक'), '9823456701');
  assert.equal(smartExtract.extractPhone('+91 9823456789'), '9823456789');
  assert.equal(smartExtract.extractPhone('09823456789'), '9823456789');
  assert.equal(smartExtract.extractPhone('9823456789 or 9823456780'), '');
  assert.equal(smartExtract.extractPhone('9999999999'), '');
});

test('name & search extraction preserves Hindi, Marathi & English patterns', () => {
  assert.equal(smartExtract.extractName('मेरा नाम सुनीता देवी है'), 'सुनीता देवी');
  assert.equal(smartExtract.extractName('माझे नाव सुनीता पाटील आहे'), 'सुनीता पाटील');
  assert.equal(smartExtract.extractName('my name is Radha Sharma'), 'Radha Sharma');
  assert.equal(smartExtract.extractSearchQuery('सुनीता का घर ढूंढो'), 'सुनीता');
  assert.equal(smartExtract.extractSearchQuery('राधाचे कुटुंब शोधा'), 'राधा');
  assert.equal(smartExtract.extractSearchQuery('house number 12A'), '12A');
  assert.equal(smartExtract.extractSearchQuery('घर क्रमांक १२ अ'), '12 अ');
});

test('numbers, BP, decimals, age extract across Hindi, Marathi, English and enforce clinical bounds', () => {
  assert.equal(smartExtract.extractAge('उम्र बत्तीस साल'), '32');
  assert.equal(smartExtract.extractAge('वय अठ्ठावीस वर्षे'), '28');
  assert.equal(smartExtract.extractAge('age 145'), '');
  assert.equal(smartExtract.extractBp('एकशे वीस बाय ऐंशी'), '120/80');
  assert.equal(smartExtract.extractBp('BP 110 / 70'), '110/70');
  assert.equal(smartExtract.extractBp('80 / 120'), '');
  assert.equal(smartExtract.extractDecimal('हीमोग्लोबिन 6 पॉइंट 8'), '6.8');
  assert.equal(smartExtract.extractDecimal('दहा पॉईंट पाच'), '10.5');
});

test('Dictation preserves hi-IN, mr-IN, en-IN and handles unsupported / idle-stop cleanly', async () => {
  const unsup = createMocks({ isRecognitionAvailable: () => false });
  const dicUnsup = loadTsModule('src/voice/dictation.ts', unsup.mocks);
  assert.equal(dicUnsup.speechLocale('hi'), 'hi-IN');
  assert.equal(dicUnsup.speechLocale('mr'), 'mr-IN');
  assert.equal(dicUnsup.speechLocale('en'), 'en-IN');

  let errCode = null;
  await new Promise((resolve) => {
    dicUnsup.Dictation.start('hi-IN', {
      onFinal: () => {},
      onError: (c) => { errCode = c; },
      onEnd: () => resolve(),
    });
  });
  assert.equal(errCode, 'speech-unsupported');

  const denied = createMocks({ requestPermissionsAsync: async () => ({ granted: false }) });
  const dicDenied = loadTsModule('src/voice/dictation.ts', denied.mocks);
  let endedViaStop = false;
  dicDenied.Dictation.start('mr-IN', {
    onFinal: () => {},
    onEnd: () => { endedViaStop = true; },
  });
  dicDenied.Dictation.stop();
  assert.equal(endedViaStop, true);
  assert.equal(dicDenied.Dictation.activeId(), null);
});

test('SpeechEngine selects hi-IN, mr-IN, en-IN voices and emits localized notices cleanly', async () => {
  const ready = createMocks({
    platformOS: 'android',
    getAvailableVoicesAsync: async () => [
      { identifier: 'hi-in-x-hia-local', language: 'hi-IN' },
      { identifier: 'mr-in-x-mrb-local', language: 'mr-IN' },
      { identifier: 'en-in-x-ena-local', language: 'en-IN' },
    ],
  });
  const engine = loadTsModule('src/voice/speechEngine.ts', ready.mocks);
  await engine.SpeechEngine.speak('नमस्ते', 'hi-IN');
  await engine.SpeechEngine.speak('चाचणी', 'mr-IN');
  assert.equal(ready.speechCalls.length, 2);
  assert.equal(ready.speechCalls[0].opts.voice, 'hi-in-x-hia-local');
  assert.equal(ready.speechCalls[1].opts.voice, 'mr-in-x-mrb-local');

  for (const code of ['not-allowed', 'audio-capture', 'network', 'no-speech']) {
    assert.ok(voiceFeedback.getVoiceErrorMessage(code, 'hi-IN').length > 10);
    assert.ok(voiceFeedback.getVoiceErrorMessage(code, 'mr-IN').length > 10);
    assert.ok(voiceFeedback.getVoiceErrorMessage(code, 'en-IN').length > 10);
  }
  assert.equal(voicePackPrompt.voiceLanguageName('hi-IN'), 'हिंदी');
  assert.equal(voicePackPrompt.voiceLanguageName('mr-IN'), 'मराठी');
  assert.equal(voicePackPrompt.voiceLanguageName('en-IN'), 'English');
});
