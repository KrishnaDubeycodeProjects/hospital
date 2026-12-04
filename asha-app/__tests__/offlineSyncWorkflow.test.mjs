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

/** Persistent in-memory backing store that survives simulated JS runtime / app restarts. */
function createAsyncStorageMock(backingStore) {
  return {
    async getItem(k) {
      return backingStore.has(k) ? backingStore.get(k) : null;
    },
    async setItem(k, v) {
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

function loadAppRuntime(backingStore, extraMocks = {}) {
  const asyncStorage = createAsyncStorageMock(backingStore);
  const cache = new Map();

  function loadTsModule(relPath) {
    if (cache.has(relPath)) return cache.get(relPath);
    const fullPath = path.join(ROOT, relPath);
    const src = fs.readFileSync(fullPath, 'utf8');
    const transpiled = ts.transpileModule(src, {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2020,
        esModuleInterop: true,
      },
      fileName: fullPath,
    }).outputText;

    const mod = { exports: {} };
    cache.set(relPath, mod.exports);
    const dir = path.dirname(fullPath);
    const localRequire = (spec) => {
      if (spec === '@react-native-async-storage/async-storage') {
        return { default: asyncStorage, __esModule: true };
      }
      if (spec === 'react-native') {
        return extraMocks.reactNative || { Platform: { OS: 'android' } };
      }
      if (spec === 'expo-av') {
        return extraMocks.expoAv || {};
      }
      if (spec === 'expo-file-system') {
        return extraMocks.expoFs || {};
      }
      if (spec.startsWith('.')) {
        const base = path.resolve(dir, spec);
        for (const ext of ['.ts', '.tsx', '.js']) {
          if (fs.existsSync(base + ext)) {
            return loadTsModule(path.relative(ROOT, base + ext).replace(/\\/g, '/'));
          }
        }
      }
      return {};
    };

    const fn = new vm.Script(`(function(exports, require, module) {\n${transpiled}\n})`, { filename: fullPath });
    fn.runInThisContext()(mod.exports, localRequire, mod);
    cache.set(relPath, mod.exports);
    return mod.exports;
  }

  return { loadTsModule, asyncStorage };
}

test('Scenarios 1, 2 & 5: Offline family/visit creation persists across simulated app restart and counts only Completed flats', async () => {
  const disk = new Map();
  const rt1 = loadAppRuntime(disk);
  const storage1 = rt1.loadTsModule('src/storage/OfflineStorageService.ts');
  const dedup1 = rt1.loadTsModule('src/services/taskDeduplication.ts');

  storage1.setStorageWorkerPhone('9876543210');
  const fam = await storage1.OfflineStorageService.saveFamily({
    houseNumber: '402',
    headName: 'Sudha Household',
    villageName: 'Sector 1',
    buildingName: 'Kesar',
    wing: 'A',
    floor: '4',
    flatUnitNumber: '402',
    sequentialNumber: 402,
    visitIntervalDays: 30,
    nextVisitDate: '2026-12-30',
    ashaWorkerPhone: '9876543210',
    status: 'noData',
    totalMembers: 0,
    hasPregnancy: false,
    hasDisease: false,
    hasChild: false,
  });

  await storage1.OfflineStorageService.saveMember({
    familyUnitId: fam.id,
    name: 'Meera Kulkarni',
    initials: 'MK',
    relationship: 'Wife',
    age: 26,
    gender: 'Female',
    isAbhaLinked: false,
    isPregnant: true,
    hasChronicCondition: false,
    isChild: false,
  });

  // Log House Locked visit offline
  const lockedLog = await storage1.OfflineStorageService.saveVisitLog({
    familyUnitId: fam.id,
    buildingName: 'Kesar',
    wing: 'A',
    floor: '4',
    flatUnitNumber: '402',
    startTime: new Date().toISOString(),
    durationMins: 4,
    visitStatus: 'House Locked',
    outcome: 'House Locked',
  });
  assert.equal(lockedLog.visitStatus, 'House Locked');

  // Fresh runtime simulating full app kill & relaunch
  const rt2 = loadAppRuntime(disk);
  const storage2 = rt2.loadTsModule('src/storage/OfflineStorageService.ts');
  storage2.setStorageWorkerPhone('9876543210');

  const famsAfterRestart = await storage2.OfflineStorageService.getFamilies();
  const memsAfterRestart = await storage2.OfflineStorageService.getMembers();
  const logsAfterRestart = await storage2.OfflineStorageService.getVisitLogs();
  const pendingAfterRestart = await storage2.OfflineStorageService.getPendingOutbox();

  const savedFam = famsAfterRestart.find((f) => f.id === fam.id);
  assert.ok(savedFam, 'Offline family survives restart');
  assert.equal(savedFam.buildingName, 'Kesar');
  assert.equal(savedFam.wing, 'A');
  assert.equal(savedFam.floor, '4');
  assert.equal(savedFam.flatUnitNumber, '402');
  assert.notEqual(savedFam.status, 'visited', 'House Locked must NOT mark family visited');
  assert.ok(memsAfterRestart.some((m) => m.name === 'Meera Kulkarni' && m.familyUnitId === fam.id));
  assert.ok(logsAfterRestart.some((v) => v.id === lockedLog.id));
  assert.ok(pendingAfterRestart.some((o) => o.action === 'LOG_VISIT' && o.payload.id === lockedLog.id));

  // Verify Kesar flat 402 is NOT counted as completed after House Locked
  const b1 = dedup1.buildAllottedBuildings(
    famsAfterRestart,
    memsAfterRestart,
    logsAfterRestart,
    [{ id: 1, title: 'Polio', message: 'Cover Kesar', priority: 'URGENT', audience: 'ASHA', targetBuildings: ['Kesar'], createdAt: new Date().toISOString(), senderRole: 'CHO' }],
    lockedLog.visitDate
  );
  assert.equal(b1[0].completedTodayFlats, 0);
  assert.equal(b1[0].totalFlats, 1);

  // Now log Completed visit offline -> counts toward completion
  const doneLog = await storage2.OfflineStorageService.saveVisitLog({
    familyUnitId: fam.id,
    buildingName: 'Kesar',
    wing: 'A',
    floor: '4',
    flatUnitNumber: '402',
    startTime: new Date().toISOString(),
    durationMins: 10,
    visitStatus: 'Completed',
    outcome: 'Drive Completed',
  });
  const logs2 = await storage2.OfflineStorageService.getVisitLogs();
  const fams2 = await storage2.OfflineStorageService.getFamilies();
  const b2 = dedup1.buildAllottedBuildings(fams2, memsAfterRestart, logs2, [], doneLog.visitDate);
  assert.equal(b2[0].completedTodayFlats, 1);
  assert.equal(b2[0].completionPct, 100);
});

test('Scenarios 3, 4 & 6: Partial sync, duplicate retry backoff, FAILED recovery & cross-device rehydrate preservation', async () => {
  const disk = new Map();
  const rt = loadAppRuntime(disk);
  const { OfflineStorageService, setStorageWorkerPhone } = rt.loadTsModule('src/storage/OfflineStorageService.ts');
  const { buildUploadPayload, planOutcomes } = rt.loadTsModule('src/api/syncContract.ts');

  setStorageWorkerPhone('9876543210');
  const f1 = await OfflineStorageService.saveFamily({
    houseNumber: '402',
    headName: 'Local Unsynced Head',
    villageName: 'Sector 1',
    buildingName: 'Kesar',
    wing: 'A',
    floor: '4',
    flatUnitNumber: '402',
    sequentialNumber: 402,
    visitIntervalDays: 30,
    nextVisitDate: '2026-12-30',
    ashaWorkerPhone: '9876543210',
    status: 'noData',
    totalMembers: 0,
    hasPregnancy: false,
    hasDisease: false,
    hasChild: false,
  });
  const v1 = await OfflineStorageService.saveVisitLog({
    familyUnitId: f1.id,
    buildingName: 'Kesar',
    flatUnitNumber: '402',
    startTime: new Date().toISOString(),
    durationMins: 6,
    visitStatus: 'House Locked',
  });
  const v2 = await OfflineStorageService.saveVisitLog({
    familyUnitId: f1.id,
    buildingName: 'Kesar',
    flatUnitNumber: '402',
    startTime: new Date().toISOString(),
    durationMins: 9,
    visitStatus: 'Completed',
  });

  const pending = await OfflineStorageService.getPendingOutbox();
  const built = buildUploadPayload(pending, { families: [f1], members: [], followUps: [], vaccinations: [] });
  assert.equal(built.body.contractVersion, 2);
  assert.equal(built.body.visitLogs.length, 2);

  // Scenario 4: Partial sync response — f1 ACCEPTED, v1 retryable REJECTED, v2 permanent REJECTED
  const obFam = pending.find((o) => o.action === 'CREATE_FAMILY');
  const obV1 = pending.find((o) => o.payload.id === v1.id);
  const obV2 = pending.find((o) => o.payload.id === v2.id);

  const outcomes = planOutcomes(pending, built.uploadedIds, {
    results: [
      { outboxId: obFam.id, clientUuid: f1.id, entity: 'FAMILY', serverId: 501, status: 'ACCEPTED', reason: null, retryable: false },
      { outboxId: obV1.id, clientUuid: v1.id, entity: 'VISIT_LOG', serverId: null, status: 'REJECTED', reason: 'TEMP_TIMEOUT', retryable: true },
      { outboxId: obV2.id, clientUuid: v2.id, entity: 'VISIT_LOG', serverId: null, status: 'REJECTED', reason: 'INVALID_VISIT_STATUS', retryable: false },
    ],
  });
  await OfflineStorageService.applyOutboxOutcomes(outcomes);
  await OfflineStorageService.applyServerIds({ families: { [f1.id]: 501 }, members: {} });

  const afterPartial = await OfflineStorageService.getOutbox();
  assert.equal(afterPartial.find((o) => o.id === obFam.id).status, 'SYNCED');
  assert.equal(afterPartial.find((o) => o.id === obV1.id).status, 'PENDING');
  assert.equal(afterPartial.find((o) => o.id === obV1.id).retryCount, 1);
  assert.equal(afterPartial.find((o) => o.id === obV2.id).status, 'FAILED');

  // Requeue failed outbox items restores PENDING
  const requeued = await OfflineStorageService.requeueFailedOutbox();
  assert.equal(requeued, 1);
  assert.equal((await OfflineStorageService.getOutbox()).find((o) => o.id === obV2.id).status, 'PENDING');

  // Scenario 6: Cross-device refresh must NOT drop local pending edit or unsynced visit logs
  const fLocalDirty = await OfflineStorageService.saveFamily({
    ...f1,
    serverId: 501,
    buildingName: 'Kesar-Local-Edit',
  });
  await OfflineStorageService.mergeRemoteLedger(
    [{ id: 501, clientUuid: fLocalDirty.id, headName: 'Sudha Server', buildingName: 'OldServerBldg', houseNumber: '402' }],
    [],
    [],
    [],
    [{ id: 901, offlineId: 'remote-log-1', familyUnitId: 501, buildingName: 'Amrut', flatUnitNumber: '101', visitStatus: 'Completed', durationMins: 8 }]
  );

  const mergedFams = await OfflineStorageService.getFamilies();
  const mergedLogs = await OfflineStorageService.getVisitLogs();
  const kept = mergedFams.find((f) => f.id === f1.id);
  assert.equal(kept.buildingName, 'Kesar-Local-Edit', 'Unresolved local edit must not be overwritten by server download');
  assert.ok(mergedLogs.some((v) => v.id === v1.id), 'Local unsynced visitLog preserved');
  assert.ok(mergedLogs.some((v) => v.id === 'remote-log-1'), 'Remote visitLog merged cleanly');
});

test('Phase 8: Native Android audioRecorder supports permission check, record, FileSystem base64 upload & playback', async () => {
  let lastWrittenPath = null;
  let playedUri = null;
  const disk = new Map();
  const rt = loadAppRuntime(disk, {
    reactNative: { Platform: { OS: 'android' } },
    expoAv: {
      Audio: {
        RecordingOptionsPresets: { HIGH_QUALITY: { android: { extension: '.m4a' } } },
        async requestPermissionsAsync() { return { granted: true }; },
        async setAudioModeAsync() {},
        Recording: {
          async createAsync() {
            return {
              recording: {
                async stopAndUnloadAsync() {},
                getURI() { return 'file:///data/user/0/com.jansamvaad.aarogyaflow/cache/rec_1.m4a'; },
              },
            };
          },
        },
        Sound: {
          async createAsync(src) {
            playedUri = src.uri;
            return { sound: { async stopAsync() {}, async unloadAsync() {} } };
          },
        },
      },
    },
    expoFs: {
      EncodingType: { Base64: 'base64' },
      cacheDirectory: 'file:///data/user/0/cache/',
      async readAsStringAsync() { return 'AAAAIGZ0eXBtcDQy'; },
      async writeAsStringAsync(p) { lastWrittenPath = p; },
    },
  });

  const recMod = rt.loadTsModule('src/voice/audioRecorder.ts');
  assert.equal(recMod.isAudioRecordingSupported(), true);

  const started = await recMod.startAudioRecording();
  assert.equal(started.ok, true);

  const stopped = await recMod.stopAudioRecording();
  assert.equal(stopped.contentType, 'audio/mp4');
  assert.equal(stopped.base64Audio, 'AAAAIGZ0eXBtcDQy');
  assert.ok(stopped.previewUri.startsWith('file://'));

  // Cached offline broadcast audio playback writes local .m4a file via FileSystem & plays via Audio.Sound
  await rt.asyncStorage.setItem('@nhm_broadcast_audio_v1_77', 'data:audio/mp4;base64,AAAAIGZ0eXBtcDQy');
  const playRes = await recMod.playBroadcastVoiceNote(77);
  assert.equal(playRes.played, true);
  assert.equal(lastWrittenPath, 'file:///data/user/0/cache/nhm_broadcast_77.m4a');
  assert.equal(playedUri, 'file:///data/user/0/cache/nhm_broadcast_77.m4a');
});
