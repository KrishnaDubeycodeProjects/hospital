import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
const SRC_ROOT = path.join(ROOT, 'src');
const require = createRequire(path.join(ROOT, 'package.json'));

function createAsyncStorageMock(backingStore, options = {}) {
  return {
    async getItem(k) {
      return backingStore.has(k) ? backingStore.get(k) : null;
    },
    async setItem(k, v) {
      if (options.failOnSetItem) {
        await options.failOnSetItem(k, v);
      }
      backingStore.set(k, String(v));
    },
    async removeItem(k) {
      backingStore.delete(k);
    },
    async multiRemove(keys) {
      for (const k of keys) backingStore.delete(k);
    },
    async getAllKeys() {
      return Array.from(backingStore.keys());
    },
  };
}

function loadRuntime(opts = {}) {
  const asyncDisk = opts.asyncDisk || new Map();
  const asyncStorage = createAsyncStorageMock(asyncDisk, { failOnSetItem: opts.failOnSetItem });
  const cache = new Map();
  const cryptoGlobal = 'cryptoGlobal' in opts ? opts.cryptoGlobal : globalThis.crypto;

  function loadMod(relPath) {
    if (cache.has(relPath)) return cache.get(relPath);
    const fullPath = path.join(SRC_ROOT, relPath);
    const src = fs.readFileSync(fullPath, 'utf8');
    const compiled = ts.transpileModule(src, {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2020,
        esModuleInterop: true,
        jsx: ts.JsxEmit.React,
      },
      fileName: fullPath,
    }).outputText;

    const mod = { exports: {} };
    cache.set(relPath, mod.exports);
    const dir = path.dirname(fullPath);

    const localRequire = (spec) => {
      if (opts.mocks && spec in opts.mocks) return opts.mocks[spec];
      if (spec === '@react-native-async-storage/async-storage') {
        return { default: asyncStorage, __esModule: true };
      }
      if (spec === 'react-native') {
        return {
          Platform: { OS: opts.platformOS || 'android', Version: 33 },
          Linking: { openSettings: async () => {}, openURL: async () => {} },
        };
      }
      if (spec === '@react-native-community/netinfo') {
        return {
          __esModule: true,
          default: {
            fetch: async () => ({ isConnected: true, isInternetReachable: true }),
            addEventListener: () => () => {},
          },
        };
      }
      if (spec === 'react') {
        return {
          createContext: () => ({ Provider: () => null }),
          useContext: () => ({}),
          useState: (v) => [v, () => {}],
          useEffect: () => {},
          useCallback: (fn) => fn,
        };
      }
      if (spec === 'expo-crypto') {
        return opts.expoCrypto ?? {};
      }
      if (spec.startsWith('@noble/')) {
        return require(spec);
      }
      if (spec.startsWith('.')) {
        const base = path.resolve(dir, spec);
        for (const ext of ['.ts', '.tsx', '.js']) {
          if (fs.existsSync(base + ext)) {
            return loadMod(path.relative(SRC_ROOT, base + ext).replace(/\\/g, '/'));
          }
        }
      }
      return {};
    };

    const sandbox = {
      module: mod,
      exports: mod.exports,
      require: localRequire,
      __dirname: dir,
      __filename: fullPath,
      console,
      process,
      Date,
      Math,
      TextEncoder,
      TextDecoder,
      Uint8Array,
      Uint32Array,
      DataView,
      AbortController,
      setTimeout,
      clearTimeout,
      fetch: (...args) => globalThis.fetch(...args),
    };
    if (cryptoGlobal !== undefined) {
      sandbox.crypto = cryptoGlobal;
    }

    vm.runInNewContext(compiled, sandbox);
    cache.set(relPath, mod.exports);
    return mod.exports;
  }

  return { loadMod, asyncDisk, asyncStorage };
}

test('No Math.random remains in secureDataStore.ts or locationService.ts and missing CSPRNG fails closed', async () => {
  const secureSrc = fs.readFileSync(path.join(SRC_ROOT, 'storage/secureDataStore.ts'), 'utf8');
  const locSrc = fs.readFileSync(path.join(SRC_ROOT, 'services/locationService.ts'), 'utf8');
  assert.ok(!secureSrc.includes('Math.random'), 'secureDataStore.ts must not reference Math.random');
  assert.ok(!locSrc.includes('Math.random'), 'locationService.ts must not reference Math.random');

  const rtNoCrypto = loadRuntime({
    cryptoGlobal: undefined,
    expoCrypto: {},
    mocks: {
      'expo-secure-store': {
        WHEN_UNLOCKED_THIS_DEVICE_ONLY: 1,
        getItemAsync: async () => null,
        setItemAsync: async () => {},
      },
    },
  });
  const sds = rtNoCrypto.loadMod('storage/secureDataStore.ts');
  await assert.rejects(
    () => sds.getOrCreateDataKeyRing(),
    (err) => err?.name === 'SecureStorageError' && err?.code === 'CSPRNG_UNAVAILABLE'
  );
});

test('Audited @noble/ciphers ChaCha20-Poly1305 AEAD roundtrip, tamper/wrong-key/AAD swap rejection & legacy v1 upgrade', async () => {
  const asyncDisk = new Map();
  const secureDisk = new Map();
  const rt = loadRuntime({
    asyncDisk,
    mocks: {
      'expo-secure-store': {
        WHEN_UNLOCKED_THIS_DEVICE_ONLY: 1,
        getItemAsync: async (k) => (secureDisk.has(k) ? secureDisk.get(k) : null),
        setItemAsync: async (k, v) => {
          secureDisk.set(k, String(v));
        },
      },
    },
  });
  const sds = rt.loadMod('storage/secureDataStore.ts');

  const payload = [{ id: 'f1', headName: 'Lakshmi Pawar', phone: '9820011223' }];
  await sds.setEncryptedJson('@asha_9876543210_families_v6', payload);

  const rawStored = JSON.parse(asyncDisk.get('@asha_9876543210_families_v6'));
  assert.equal(rawStored.__ashaEnc, 1);
  assert.equal(rawStored.alg, 'CHACHA20-POLY1305');
  assert.equal(sds.base64ToBytes(rawStored.nonce).length, 12);

  // Valid roundtrip
  const decrypted = await sds.getEncryptedJson('@asha_9876543210_families_v6');
  assert.deepEqual(JSON.parse(JSON.stringify(decrypted)), payload);

  // Tamper ciphertext -> INTEGRITY_FAILED
  const tampered = { ...rawStored, ct: 'AAAA' + rawStored.ct.slice(4) };
  asyncDisk.set('@asha_9876543210_families_v6', JSON.stringify(tampered));
  await assert.rejects(
    () => sds.getEncryptedJson('@asha_9876543210_families_v6'),
    (err) => err?.name === 'SecureDataDecryptionError' && err?.code === 'INTEGRITY_FAILED'
  );

  // Cross-key AAD swap attack (valid ciphertext copied to another storageKey) -> INTEGRITY_FAILED
  asyncDisk.set('@asha_9876543210_families_v6', JSON.stringify(rawStored));
  asyncDisk.set('@asha_9876543210_members_v6', JSON.stringify(rawStored));
  await assert.rejects(
    () => sds.getEncryptedJson('@asha_9876543210_members_v6'),
    (err) => err?.name === 'SecureDataDecryptionError' && err?.code === 'INTEGRITY_FAILED'
  );

  // Wrong key rejection
  const wrongRing = {
    schema: 1,
    activeVersion: 'k1',
    keys: { k1: sds.bytesToBase64(new Uint8Array(32).fill(9)) },
    createdAt: new Date().toISOString(),
  };
  assert.throws(
    () => sds.decryptEnvelopeWithKey(rawStored, '@asha_9876543210_families_v6', wrongRing),
    (err) => err?.name === 'SecureDataDecryptionError' && err?.code === 'INTEGRITY_FAILED'
  );

  // Legacy v1 CHACHA20-HMAC-SHA256 envelope decryption + migration to CHACHA20-POLY1305
  const { chacha20 } = require('@noble/ciphers/chacha.js');
  const { hmac } = require('@noble/hashes/hmac.js');
  const { sha256 } = require('@noble/hashes/sha2.js');
  const ring = await sds.getOrCreateDataKeyRing();
  const masterKey = sds.base64ToBytes(ring.keys[ring.activeVersion]);
  const v1Key = '@asha_9876543210_outbox_v6';
  const iv = new Uint8Array(16).fill(7);
  const enc = new TextEncoder();
  const encKey = hmac(sha256, masterKey, new Uint8Array([...enc.encode(`enc|k1|${v1Key}|`), ...iv]));
  const macKey = hmac(sha256, masterKey, enc.encode(`mac|k1|${v1Key}`));
  const v1Ct = chacha20(encKey, iv.slice(0, 12), enc.encode(JSON.stringify([{ id: 'ob-legacy' }])));
  const header = enc.encode(`k1|CHACHA20-HMAC-SHA256|${v1Key}|`);
  const v1Tag = hmac(sha256, macKey, new Uint8Array([...header, ...iv, ...v1Ct]));
  asyncDisk.set(
    v1Key,
    JSON.stringify({
      __ashaEnc: 1,
      v: 'k1',
      alg: 'CHACHA20-HMAC-SHA256',
      iv: sds.bytesToBase64(iv),
      ct: sds.bytesToBase64(v1Ct),
      tag: sds.bytesToBase64(v1Tag),
    })
  );
  const migRes = await sds.migratePlaintextKeys([v1Key]);
  assert.equal(migRes.migratedCount, 1);
  assert.equal(JSON.parse(asyncDisk.get(v1Key)).alg, 'CHACHA20-POLY1305');
  // Tamper, wrong-key, AAD assertions already checked above; also verify legacy v1 migration roundtrip
  assert.deepEqual(JSON.parse(JSON.stringify(await sds.getEncryptedJson(v1Key))), [{ id: 'ob-legacy' }]);
});

test('Fail-closed keystore: missing expo-secure-store, read error, and missing key with existing encrypted data', async () => {
  // 1. Missing expo-secure-store on Android -> KEYSTORE_UNAVAILABLE, zero AsyncStorage key fallback
  const asyncDisk1 = new Map();
  const rtMissingStore = loadRuntime({
    asyncDisk: asyncDisk1,
    platformOS: 'android',
    mocks: { 'expo-secure-store': {} },
  });
  const sds1 = rtMissingStore.loadMod('storage/secureDataStore.ts');
  await assert.rejects(
    () => sds1.setEncryptedJson('@asha_9876543210_families_v6', [{ id: 'x' }]),
    (err) => err?.name === 'SecureStorageError' && err?.code === 'KEYSTORE_UNAVAILABLE'
  );
  assert.equal(asyncDisk1.size, 0, 'Must never leak encryption key into AsyncStorage');

  // 2. SecureStore.getItemAsync throws -> KEYSTORE_READ_FAILED (NEVER generates a new key)
  let setCalled = false;
  const rtReadErr = loadRuntime({
    asyncDisk: new Map(),
    platformOS: 'android',
    mocks: {
      'expo-secure-store': {
        WHEN_UNLOCKED_THIS_DEVICE_ONLY: 1,
        getItemAsync: async () => {
          throw new Error('Keystore locked');
        },
        setItemAsync: async () => {
          setCalled = true;
        },
      },
    },
  });
  const sds2 = rtReadErr.loadMod('storage/secureDataStore.ts');
  await assert.rejects(
    () => sds2.getOrCreateDataKeyRing(),
    (err) => err?.name === 'SecureStorageError' && err?.code === 'KEYSTORE_READ_FAILED'
  );
  assert.equal(setCalled, false, 'Must NEVER generate or write a new key when SecureStore read fails');

  // 3. SecureStore returns null while encrypted @asha_* records already exist -> KEY_MISSING (never overwrites)
  const asyncDisk3 = new Map([
    [
      '@asha_9876543210_families_v6',
      JSON.stringify({ __ashaEnc: 1, v: 'k1', alg: 'CHACHA20-POLY1305', nonce: 'AAAA', ct: 'BBBB' }),
    ],
  ]);
  let createdNewKey = false;
  const rtLostKey = loadRuntime({
    asyncDisk: asyncDisk3,
    platformOS: 'android',
    mocks: {
      'expo-secure-store': {
        WHEN_UNLOCKED_THIS_DEVICE_ONLY: 1,
        getItemAsync: async () => null,
        setItemAsync: async () => {
          createdNewKey = true;
        },
      },
    },
  });
  const sds3 = rtLostKey.loadMod('storage/secureDataStore.ts');
  await assert.rejects(
    () => sds3.getOrCreateDataKeyRing(),
    (err) => err?.name === 'SecureDataDecryptionError' && err?.code === 'KEY_MISSING'
  );
  assert.equal(createdNewKey, false, 'Must NOT overwrite install when encrypted records exist without key');
});

test('OfflineStorageService migration integrity retries cleanly when a key fails to migrate', async () => {
  const asyncDisk = new Map([
    ['@asha_9876543210_initialized_v6', 'true'],
    ['@asha_9876543210_families_v6', JSON.stringify([{ id: 'fam-1', headName: 'Sunita' }])],
    ['@asha_9876543210_outbox_v6', JSON.stringify([{ id: 'ob-1', action: 'CREATE_FAMILY', status: 'PENDING' }])],
  ]);
  const secureDisk = new Map();
  let failOutboxWrite = true;

  const rt = loadRuntime({
    asyncDisk,
    failOnSetItem: async (k) => {
      if (failOutboxWrite && k === '@asha_9876543210_outbox_v6') {
        throw new Error('Disk write transient failure');
      }
    },
    mocks: {
      'expo-secure-store': {
        WHEN_UNLOCKED_THIS_DEVICE_ONLY: 1,
        getItemAsync: async (k) => (secureDisk.has(k) ? secureDisk.get(k) : null),
        setItemAsync: async (k, v) => {
          secureDisk.set(k, String(v));
        },
      },
    },
  });
  const { OfflineStorageService, setStorageWorkerPhone } = rt.loadMod('storage/OfflineStorageService.ts');
  setStorageWorkerPhone('9876543210');

  // First boot attempt: outbox migration fails -> ENC_MIGRATED stays unset, families is encrypted, outbox remains intact
  await OfflineStorageService.initialize();
  assert.equal(asyncDisk.get('@asha_9876543210_enc_migrated_v1'), undefined);
  assert.equal(JSON.parse(asyncDisk.get('@asha_9876543210_families_v6')).__ashaEnc, 1);
  assert.ok(asyncDisk.get('@asha_9876543210_outbox_v6').includes('ob-1'));

  // Next boot retry after transient error clears -> completes migration & marks ENC_MIGRATED
  failOutboxWrite = false;
  await OfflineStorageService.initialize();
  assert.equal(asyncDisk.get('@asha_9876543210_enc_migrated_v1'), 'true');
  assert.equal(JSON.parse(asyncDisk.get('@asha_9876543210_outbox_v6')).__ashaEnc, 1);
  const pending = await OfflineStorageService.getPendingOutbox();
  assert.equal(pending.length, 1);
  assert.equal(pending[0].id, 'ob-1');
});

test('Client GPS enforcement: 35m accuracy limit, missing/0 accuracy rejection, mock GPS rejection, baseline requirement & unique nonces', async () => {
  let currentPos = {
    coords: { latitude: 19.2952, longitude: 72.8544, accuracy: 12 },
    timestamp: Date.now(),
    mocked: false,
  };
  const rt = loadRuntime({
    mocks: {
      'expo-location': {
        Accuracy: { High: 4 },
        hasServicesEnabledAsync: async () => true,
        getForegroundPermissionsAsync: async () => ({ status: 'granted', canAskAgain: true }),
        requestForegroundPermissionsAsync: async () => ({ status: 'granted', canAskAgain: true }),
        getCurrentPositionAsync: async () => currentPos,
      },
    },
  });
  const loc = rt.loadMod('services/locationService.ts');
  assert.equal(loc.MAX_ACCEPTABLE_ACCURACY_METERS, 35);

  const savedHouse = { latitude: 19.2952, longitude: 72.8544, capturedAt: '2026-12-09T10:00:00Z' };

  // 1. Rejects accuracy > 35m (e.g. 36m)
  currentPos = { coords: { latitude: 19.2952, longitude: 72.8544, accuracy: 36 }, timestamp: Date.now(), mocked: false };
  const poorRes = await loc.validateProximityToFamily(savedHouse);
  assert.equal(poorRes.valid, false);
  assert.equal(poorRes.errorCode, 'accuracy_poor');

  // 2. Rejects missing/null/0 accuracy
  currentPos = { coords: { latitude: 19.2952, longitude: 72.8544, accuracy: null }, timestamp: Date.now(), mocked: false };
  const nullAccRes = await loc.validateProximityToFamily(savedHouse);
  assert.equal(nullAccRes.valid, false);
  assert.equal(nullAccRes.errorCode, 'accuracy_poor');

  currentPos = { coords: { latitude: 19.2952, longitude: 72.8544, accuracy: 0 }, timestamp: Date.now(), mocked: false };
  const zeroAccRes = await loc.validateProximityToFamily(savedHouse);
  assert.equal(zeroAccRes.valid, false);
  assert.equal(zeroAccRes.errorCode, 'accuracy_poor');

  // 3. Rejects mocked GPS
  currentPos = { coords: { latitude: 19.2952, longitude: 72.8544, accuracy: 8 }, timestamp: Date.now(), mocked: true };
  const mockRes = await loc.validateProximityToFamily(savedHouse);
  assert.equal(mockRes.valid, false);
  assert.equal(mockRes.mockDetected, true);
  assert.equal(mockRes.errorCode, 'mock_location');

  // 4. Legacy family without saved location requires baseline capture (never valid:true / distanceMeters:0)
  currentPos = { coords: { latitude: 19.2952, longitude: 72.8544, accuracy: 10 }, timestamp: Date.now(), mocked: false };
  const legacyRes = await loc.validateProximityToFamily(null);
  assert.equal(legacyRes.valid, false);
  assert.equal(legacyRes.requiresBaselineCapture, true);
  assert.equal(legacyRes.errorCode, 'baseline_required');

  // Explicit baseline capture produces BASELINE_CAPTURE + nonce + operationTimestamp
  const baseRes = await loc.captureFamilyBaselineLocation();
  assert.equal(baseRes.valid, true);
  assert.equal(baseRes.evidence.captureType, 'BASELINE_CAPTURE');
  assert.ok(baseRes.evidence.evidenceNonce && baseRes.evidence.evidenceNonce.length >= 16);
  assert.ok(baseRes.evidence.operationTimestamp);

  // 5. Unique CSPRNG nonces on consecutive proximity checks
  const ok1 = await loc.validateProximityToFamily(savedHouse);
  const ok2 = await loc.validateProximityToFamily(savedHouse);
  assert.equal(ok1.valid, true);
  assert.equal(ok2.valid, true);
  assert.ok(ok1.evidence.evidenceNonce);
  assert.ok(ok2.evidence.evidenceNonce);
  assert.notEqual(ok1.evidence.evidenceNonce, ok2.evidence.evidenceNonce);
  assert.ok(ok1.evidence.operationTimestamp);
});

test('50m GPS uses NativeGps exclusively on Android without calling expo-location and fails closed on mock/coarse/timeout', async () => {
  let nativeBehavior = 'throw';
  let fineGranted = true;
  let expoCalled = 0;
  const rt = loadRuntime({
    mocks: {
      'react-native': {
        Platform: { OS: 'android' },
        Linking: { openSettings: async () => {} },
        PermissionsAndroid: {
          PERMISSIONS: {
            ACCESS_FINE_LOCATION: 'android.permission.ACCESS_FINE_LOCATION',
            ACCESS_COARSE_LOCATION: 'android.permission.ACCESS_COARSE_LOCATION',
          },
          RESULTS: { GRANTED: 'granted', DENIED: 'denied', NEVER_ASK_AGAIN: 'never_ask_again' },
          check: async (perm) => (perm === 'android.permission.ACCESS_FINE_LOCATION' ? fineGranted : true),
          requestMultiple: async () => ({
            'android.permission.ACCESS_FINE_LOCATION': fineGranted ? 'granted' : 'denied',
            'android.permission.ACCESS_COARSE_LOCATION': 'granted',
          }),
        },
        NativeModules: {
          NativeGps: {
            hasServicesEnabled: async () => true,
            getCurrentPosition: async () => {
              if (nativeBehavior === 'throw') throw new Error('LOCATION_TIMEOUT');
              if (nativeBehavior === 'coarse') return { coords: { latitude: 19.2952, longitude: 72.8544, accuracy: 65 }, timestamp: Date.now(), mocked: false };
              if (nativeBehavior === 'mock') return { coords: { latitude: 19.2952, longitude: 72.8544, accuracy: 5 }, timestamp: Date.now(), mocked: true };
              return { coords: { latitude: 19.2952, longitude: 72.8544, accuracy: 9 }, timestamp: Date.now(), mocked: false };
            },
          },
        },
      },
      'expo-location': {
        Accuracy: { BestForNavigation: 6, High: 4, Balanced: 3 },
        hasServicesEnabledAsync: async () => true,
        getForegroundPermissionsAsync: async () => ({ status: 'granted', canAskAgain: true }),
        requestForegroundPermissionsAsync: async () => ({ status: 'granted', canAskAgain: true }),
        getCurrentPositionAsync: async () => {
          expoCalled += 1;
          return { coords: { latitude: 19.2952, longitude: 72.8544, accuracy: 12 }, timestamp: Date.now(), mocked: false };
        },
      },
    },
  });
  const loc = rt.loadMod('services/locationService.ts');
  const savedHouse = { latitude: 19.2952, longitude: 72.8544, capturedAt: '2026-12-09T10:00:00Z' };

  // 1. NativeGps timeout -> fails closed cleanly with unavailable (never loads crash-prone expo-location on Android)
  nativeBehavior = 'throw';
  const r1 = await loc.validateProximityToFamily(savedHouse);
  assert.equal(r1.valid, false);
  assert.equal(r1.errorCode, 'unavailable');
  assert.equal(expoCalled, 0);

  // 2. NativeGps coarse (65m) -> rejects with accuracy_poor (never loads expo-location on Android)
  nativeBehavior = 'coarse';
  const r2 = await loc.validateProximityToFamily(savedHouse);
  assert.equal(r2.valid, false);
  assert.equal(r2.errorCode, 'accuracy_poor');
  assert.equal(expoCalled, 0);

  // 3. NativeGps detects mock GPS -> fails closed immediately without invoking expo fallback
  nativeBehavior = 'mock';
  const r3 = await loc.validateProximityToFamily(savedHouse);
  assert.equal(r3.valid, false);
  assert.equal(r3.errorCode, 'mock_location');
  assert.equal(expoCalled, 0);

  // 4. Android coarse-only ("Approximate") permission cannot pass 50m high-accuracy check
  nativeBehavior = 'ok';
  fineGranted = false;
  const r4 = await loc.validateProximityToFamily(savedHouse);
  assert.equal(r4.valid, false);
  assert.equal(r4.errorCode, 'permission_denied');

  // 5. Fine permission + <=35m NativeGps passes 50m check with zero expo-location calls
  fineGranted = true;
  const r5 = await loc.validateProximityToFamily(savedHouse);
  assert.equal(r5.valid, true);
  assert.equal(expoCalled, 0);
});

test('syncContract carries evidenceNonce, operationTimestamp, captureType across mutations and deletions', async () => {
  const asyncDisk = new Map();
  const secureDisk = new Map();
  const rt = loadRuntime({
    asyncDisk,
    mocks: {
      'expo-secure-store': {
        WHEN_UNLOCKED_THIS_DEVICE_ONLY: 1,
        getItemAsync: async (k) => (secureDisk.has(k) ? secureDisk.get(k) : null),
        setItemAsync: async (k, v) => {
          secureDisk.set(k, String(v));
        },
      },
    },
  });
  const contract = rt.loadMod('api/syncContract.ts');
  const { OfflineStorageService, setStorageWorkerPhone } = rt.loadMod('storage/OfflineStorageService.ts');
  setStorageWorkerPhone('9876543210');

  const evCreate = {
    latitude: 19.2952,
    longitude: 72.8544,
    accuracy: 9,
    capturedAt: '2026-12-10T01:00:00Z',
    evidenceNonce: 'nonce-create-1',
    operationTimestamp: '2026-12-10T01:00:01Z',
  };
  const evBaseline = { ...evCreate, evidenceNonce: 'nonce-base-2', captureType: 'BASELINE_CAPTURE' };
  const evVax = { ...evCreate, evidenceNonce: 'nonce-vax-3' };
  const evPreg = { ...evCreate, evidenceNonce: 'nonce-preg-4' };
  const evDelMem = { ...evCreate, evidenceNonce: 'nonce-del-mem-5' };
  const evDelFam = { ...evCreate, evidenceNonce: 'nonce-del-fam-6' };

  const fam = await OfflineStorageService.saveFamily(
    {
      houseNumber: '77',
      headName: 'Patel Family',
      villageName: 'Mira Road',
      sequentialNumber: 77,
      visitIntervalDays: 30,
      nextVisitDate: '2026-12-30',
      ashaWorkerPhone: '9876543210',
      status: '30days',
      totalMembers: 0,
      hasPregnancy: false,
      hasDisease: false,
      hasChild: false,
    },
    evCreate
  );
  const child = await OfflineStorageService.saveMember(
    {
      familyUnitId: fam.id,
      name: 'Rohan Patel',
      initials: 'RP',
      relationship: 'Son',
      age: 1,
      gender: 'Male',
      isAbhaLinked: false,
      isPregnant: false,
      hasChronicCondition: false,
      isChild: true,
    },
    evBaseline
  );
  const mother = await OfflineStorageService.saveMember({
    familyUnitId: fam.id,
    name: 'Meena Patel',
    initials: 'MP',
    relationship: 'Wife',
    age: 26,
    gender: 'Female',
    isAbhaLinked: false,
    isPregnant: true,
    hasChronicCondition: false,
  });
  await OfflineStorageService.updateVaccineStatus(child.id, 'BCG', 'Given', {
    familyUnitId: fam.id,
    locationEvidence: evVax,
  });
  await OfflineStorageService.updatePregnancyCare(
    mother.id,
    { pregnancyCare: { tags: { IFA: 'Given' } } },
    evPreg
  );
  await OfflineStorageService.deleteMember(child.id, evDelMem);
  await OfflineStorageService.deleteFamily(fam.id, evDelFam);

  const pending = await OfflineStorageService.getPendingOutbox();
  // Also ensure direct UPDATE_PREGNANCY_CARE outbox item maps cleanly
  const built = contract.buildUploadPayload(
    [
      ...pending,
      {
        id: 'ob-preg-direct',
        action: 'UPDATE_PREGNANCY_CARE',
        status: 'PENDING',
        createdAt: '2026-12-10T01:00:00Z',
        retryCount: 0,
        payload: { id: 'mem-preg-direct', familyUnitId: fam.id, name: 'Seema Patel', relationship: 'Daughter', locationEvidence: evPreg },
      },
    ],
    { families: [fam], members: [child, mother], followUps: [], vaccinations: [] }
  );

  assert.equal(built.body.families[0].locationEvidence.evidenceNonce, 'nonce-create-1');
  assert.equal(built.body.families[0].locationEvidence.operationTimestamp, '2026-12-10T01:00:01Z');
  assert.ok(built.body.members.some((m) => m.locationEvidence?.captureType === 'BASELINE_CAPTURE'));
  assert.ok(built.body.members.some((m) => m.locationEvidence?.evidenceNonce === 'nonce-preg-4'));
  assert.equal(built.body.surveys[0].locationEvidence.evidenceNonce, 'nonce-vax-3');
  assert.equal(built.body.deletedMembers[0].locationEvidence.evidenceNonce, 'nonce-del-mem-5');
  assert.equal(built.body.deletedFamilies[0].locationEvidence.evidenceNonce, 'nonce-del-fam-6');
  assert.equal(built.body.deletionEvidences.length, 2);
});

test('Auth session hardening: 401 silent refresh with deviceId, 401/403 revocation preserves encrypted outbox, and 403 PASSWORD_CHANGE_REQUIRED', async () => {
  const asyncDisk = new Map();
  const secureDisk = new Map();
  const rt = loadRuntime({
    asyncDisk,
    mocks: {
      'expo-secure-store': {
        WHEN_UNLOCKED_THIS_DEVICE_ONLY: 1,
        getItemAsync: async (k) => (secureDisk.has(k) ? secureDisk.get(k) : null),
        setItemAsync: async (k, v) => {
          secureDisk.set(k, String(v));
        },
        deleteItemAsync: async (k) => {
          secureDisk.delete(k);
        },
      },
    },
  });

  const { OfflineStorageService, setStorageWorkerPhone } = rt.loadMod('storage/OfflineStorageService.ts');
  const { SyncApi, registerAuthSessionHandlers } = rt.loadMod('api/syncApi.ts');
  const { setAuthToken, getAuthToken } = rt.loadMod('api/authSession.ts');
  const authMod = rt.loadMod('context/AuthContext.tsx');
  const sds = rt.loadMod('storage/secureDataStore.ts');

  setStorageWorkerPhone('9876543210');
  await OfflineStorageService.saveFamily({
    houseNumber: '88',
    headName: 'Offline Protected Family',
    villageName: 'Mira Road',
    sequentialNumber: 88,
    visitIntervalDays: 30,
    nextVisitDate: '2026-12-30',
    ashaWorkerPhone: '9876543210',
    status: '30days',
    totalMembers: 0,
    hasPregnancy: false,
    hasDisease: false,
    hasChild: false,
  });

  // Valid JWT structure (header.payload.sig)
  const makeJwt = (sub) =>
    `eyJhbGciOiJIUzI1NiJ9.${Buffer.from(JSON.stringify({ sub, exp: Math.floor(Date.now() / 1000) + 1800 })).toString('base64url')}.sig`;

  setAuthToken(makeJwt('old'));
  let refreshPayloadSeen = null;
  let uploadAttempts = 0;

  registerAuthSessionHandlers({
    refreshAccessToken: async () =>
      authMod.performSilentWorkerRefresh({
        refreshToken: 'rt-1',
        deviceId: 'android-device-42',
        fallbackWorkerId: 'ASHA-3210',
        baseUrl: 'http://test.local',
        onSessionUpdated: async (session) => {
          setAuthToken(session.token);
        },
        onSessionRevoked: async () => {
          setAuthToken(null);
        },
      }),
  });

  const origFetch = globalThis.fetch;
  try {
    // 1. 401 on upload -> silent refresh with deviceId -> retry upload succeeds
    globalThis.fetch = async (url, init) => {
      const u = String(url);
      if (u.includes('/api/auth/worker/refresh')) {
        refreshPayloadSeen = JSON.parse(init.body);
        return {
          ok: true,
          status: 200,
          async json() {
            return {
              token: makeJwt('refreshed'),
              refreshToken: 'rt-2',
              mustChangePassword: false,
              role: 'ASHA',
              profile: { workerId: 'ASHA-3210', phone: '9876543210', name: 'Sunita' },
            };
          },
        };
      }
      if (u.includes('/api/sync/upload')) {
        uploadAttempts++;
        if (uploadAttempts === 1) {
          return { ok: false, status: 401, async json() { return { error: 'TOKEN_EXPIRED' }; } };
        }
        const body = JSON.parse(init.body);
        const f = body.families[0];
        return {
          ok: true,
          status: 200,
          async json() {
            return {
              results: [{ outboxId: f.outboxId, clientUuid: f.clientUuid, entity: 'FAMILY', serverId: 701, status: 'ACCEPTED', reason: null, retryable: false }],
            };
          },
        };
      }
      if (u.includes('/api/sync/download')) {
        return { ok: true, status: 200, async json() { return { families: [], members: [], visitLogs: [], followUps: [] }; } };
      }
      throw new Error(`Unexpected URL ${u}`);
    };

    const syncOk = await SyncApi.syncOutbox('9876543210', 'CHILD_VAX', { skipPing: true, force: true });
    assert.equal(syncOk.success, true);
    assert.equal(uploadAttempts, 2);
    assert.equal(refreshPayloadSeen.deviceId, 'android-device-42');
    assert.equal(refreshPayloadSeen.refreshToken, 'rt-1');
    assert.ok(getAuthToken());

    // 2. 403 PASSWORD_CHANGE_REQUIRED locks password-change gate & keeps new outbox item PENDING
    await OfflineStorageService.saveFamily({
      houseNumber: '89',
      headName: 'Locked Password Family',
      villageName: 'Mira Road',
      sequentialNumber: 89,
      visitIntervalDays: 30,
      nextVisitDate: '2026-12-30',
      ashaWorkerPhone: '9876543210',
      status: '30days',
      totalMembers: 0,
      hasPregnancy: false,
      hasDisease: false,
      hasChild: false,
    });
    let pwGateTriggered = false;
    registerAuthSessionHandlers({
      refreshAccessToken: async () => false,
      onPasswordChangeRequired: () => {
        pwGateTriggered = true;
      },
    });
    globalThis.fetch = async (url) => {
      if (String(url).includes('/api/sync/upload')) {
        return {
          ok: false,
          status: 403,
          async json() {
            return { success: false, error: 'PASSWORD_CHANGE_REQUIRED' };
          },
        };
      }
      throw new Error(`Unexpected URL ${url}`);
    };

    const pwRes = await SyncApi.syncOutbox('9876543210', 'CHILD_VAX', { skipPing: true, force: true });
    assert.equal(pwRes.success, false);
    assert.equal(pwRes.passwordChangeRequired, true);
    assert.equal(pwRes.requiresLogin, false);
    assert.equal(pwGateTriggered, true);
    assert.equal((await OfflineStorageService.getPendingOutbox()).length, 1, 'Pending outbox must remain intact');

    // 3. Refresh rejection (401 revoked) clears auth session while preserving encrypted offline data & keyring
    let sessionCleared = false;
    await authMod.performSilentWorkerRefresh({
      refreshToken: 'revoked-rt',
      deviceId: 'android-device-42',
      baseUrl: 'http://test.local',
      onSessionUpdated: async () => {},
      onSessionRevoked: async () => {
        sessionCleared = true;
        setAuthToken(null);
      },
    });
    // Actually mock 401 on refresh for step 3
    globalThis.fetch = async (url) => {
      if (String(url).includes('/api/auth/worker/refresh')) {
        return { ok: false, status: 401, async json() { return { error: 'REVOKED' }; } };
      }
      throw new Error(`Unexpected URL ${url}`);
    };
    sessionCleared = false;
    const revokedRes = await authMod.performSilentWorkerRefresh({
      refreshToken: 'revoked-rt',
      deviceId: 'android-device-42',
      baseUrl: 'http://test.local',
      onSessionUpdated: async () => {},
      onSessionRevoked: async () => {
        sessionCleared = true;
        setAuthToken(null);
      },
    });
    assert.equal(revokedRes, false);
    assert.equal(sessionCleared, true);
    assert.equal(getAuthToken(), null);
    assert.ok(secureDisk.has(sds.DATA_KEYRING_SECURE_KEY), 'Offline data keyring must survive session revocation');
    assert.equal((await OfflineStorageService.getFamilies()).length, 2, 'Encrypted offline families must survive revocation');
    assert.equal((await OfflineStorageService.getPendingOutbox()).length, 1, 'Encrypted pending outbox must survive revocation');
  } finally {
    registerAuthSessionHandlers(null);
    globalThis.fetch = origFetch;
  }
});

test('Limitless (exp-less) worker JWT is accepted without expiration and network outage does not revoke session', async () => {
  const asyncDisk = new Map();
  const secureDisk = new Map();
  const rt = loadRuntime({
    asyncDisk,
    mocks: {
      'expo-secure-store': {
        WHEN_UNLOCKED_THIS_DEVICE_ONLY: 1,
        getItemAsync: async (k) => (secureDisk.has(k) ? secureDisk.get(k) : null),
        setItemAsync: async (k, v) => {
          secureDisk.set(k, String(v));
        },
        deleteItemAsync: async (k) => {
          secureDisk.delete(k);
        },
      },
    },
  });
  const authMod = rt.loadMod('context/AuthContext.tsx');
  const limitlessJwt = `eyJhbGciOiJIUzI1NiJ9.${Buffer.from(
    JSON.stringify({ sub: '+919876543210', role: 'ASHA', tv: 1, sid: 501, mcp: false })
  ).toString('base64url')}.sig`;

  assert.equal(authMod.isJwtStructurallyValid(limitlessJwt), true);
  assert.equal(authMod.isJwtExpired(limitlessJwt), false);

  const origFetch = globalThis.fetch;
  try {
    let revoked = false;
    globalThis.fetch = async () => {
      throw new Error('Network unreachable');
    };
    const ok = await authMod.performSilentWorkerRefresh({
      refreshToken: 'rt-offline',
      deviceId: 'android-dev-1',
      baseUrl: 'http://test.local',
      onSessionUpdated: async () => {},
      onSessionRevoked: async () => {
        revoked = true;
      },
    });
    assert.equal(ok, false);
    assert.equal(revoked, false, 'Offline network error must never revoke an authenticated device session');
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('withFreshEvidenceNonce generates a unique sibling nonce and ensureFamilyAndMemberQueued does not inject unsigned CREATE_FAMILY over failed/pending signed family', async () => {
  const asyncDisk = new Map();
  const secureDisk = new Map();
  const rt = loadRuntime({
    asyncDisk,
    mocks: {
      'expo-secure-store': {
        WHEN_UNLOCKED_THIS_DEVICE_ONLY: 1,
        getItemAsync: async (k) => (secureDisk.has(k) ? secureDisk.get(k) : null),
        setItemAsync: async (k, v) => {
          secureDisk.set(k, String(v));
        },
      },
    },
  });
  const loc = rt.loadMod('services/locationService.ts');
  const contract = rt.loadMod('api/syncContract.ts');
  const { OfflineStorageService, setStorageWorkerPhone } = rt.loadMod('storage/OfflineStorageService.ts');
  setStorageWorkerPhone('9876543210');

  const baseEv = {
    latitude: 19.2952,
    longitude: 72.8544,
    accuracy: 10,
    capturedAt: '2026-12-10T01:00:00Z',
    evidenceNonce: 'nonce-base-orig-1',
    operationTimestamp: '2026-12-10T01:00:01Z',
    captureType: 'BASELINE_CAPTURE',
  };
  const siblingEv = loc.withFreshEvidenceNonce(baseEv, 'PROXIMITY_VERIFIED');
  assert.notEqual(siblingEv.evidenceNonce, baseEv.evidenceNonce);
  assert.equal(siblingEv.captureType, 'PROXIMITY_VERIFIED');

  const fam = await OfflineStorageService.saveFamily(
    {
      houseNumber: '88',
      headName: 'सुनीता पाटील',
      villageName: 'भाईंदर पूर्व',
      sequentialNumber: 88,
      visitIntervalDays: 30,
      location: { latitude: 19.2952, longitude: 72.8544, accuracy: 10, capturedAt: baseEv.capturedAt },
      buildingId: 'bldg-marathi-1',
    },
    baseEv
  );
  // Simulate prior sync failure on CREATE_FAMILY outbox item
  const outboxBefore = await OfflineStorageService.getOutbox();
  await OfflineStorageService.applyOutboxOutcomes([{ id: outboxBefore[0].id, outcome: 'FAILED', error: 'TEST_ERR' }]);

  const member = await OfflineStorageService.saveMember(
    {
      familyUnitId: fam.id,
      name: 'आशा पाटील',
      relationship: 'Wife',
      age: 30,
      gender: 'Female',
    },
    siblingEv
  );
  const outboxAfter = await OfflineStorageService.getOutbox();
  const famCreates = outboxAfter.filter((o) => o.action === 'CREATE_FAMILY');
  assert.equal(famCreates.length, 1, 'Must never enqueue duplicate unsigned CREATE_FAMILY without locationEvidence');
  assert.equal(famCreates[0].payload.locationEvidence.evidenceNonce, baseEv.evidenceNonce);
  assert.equal(outboxAfter.filter((o) => o.action === 'ADD_MEMBER')[0].payload.locationEvidence.evidenceNonce, siblingEv.evidenceNonce);
  assert.ok(member.id);
  assert.ok(contract);
});
