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
  const keystoreBacking = backingStore.__testKeystore || (backingStore.__testKeystore = new Map());
  const testKeystore = {
    async getItemAsync(k) {
      return keystoreBacking.has(k) ? keystoreBacking.get(k) : null;
    },
    async setItemAsync(k, v) {
      keystoreBacking.set(k, String(v));
    },
    async deleteItemAsync(k) {
      keystoreBacking.delete(k);
    },
  };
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
      if (spec.startsWith('@noble/')) {
        return require(spec);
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
    if (relPath === 'src/storage/secureDataStore.ts' && typeof mod.exports.configureTestKeystore === 'function') {
      mod.exports.configureTestKeystore(testKeystore);
    }
    cache.set(relPath, mod.exports);
    return mod.exports;
  }

  return { loadTsModule, asyncStorage, testKeystore };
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

test('Sync coalescing, dependency-ordered chunking, and outcome propagation', () => {
  const disk = new Map();
  const rt = loadAppRuntime(disk);
  const { buildUploadPayload, buildUploadChunks, planOutcomes } = rt.loadTsModule('src/api/syncContract.ts');

  const pending = [
    { id: 'ob-f1-create', action: 'CREATE_FAMILY', status: 'PENDING', createdAt: '2026-12-07T08:00:00Z', retryCount: 0, payload: { id: 'fam-1', headName: 'Old Name', houseNumber: '1' } },
    { id: 'ob-s1', action: 'SUBMIT_SURVEY', status: 'PENDING', createdAt: '2026-12-07T08:01:00Z', retryCount: 0, payload: { id: 'srv-1', familyUnitId: 'fam-1', familyMemberId: 'mem-1', categoryCode: 'GENERAL', answers: { q: 1 } } },
    { id: 'ob-f1-update', action: 'UPDATE_FAMILY', status: 'PENDING', createdAt: '2026-12-07T08:02:00Z', retryCount: 0, payload: { id: 'fam-1', headName: 'Latest Name', houseNumber: '1' } },
    { id: 'ob-s2', action: 'SUBMIT_SURVEY', status: 'PENDING', createdAt: '2026-12-07T08:03:00Z', retryCount: 0, payload: { id: 'srv-2', familyUnitId: 'fam-1', familyMemberId: 'mem-1', categoryCode: 'GENERAL', answers: { q: 2 } } },
    { id: 'ob-m1-add', action: 'ADD_MEMBER', status: 'PENDING', createdAt: '2026-12-07T08:04:00Z', retryCount: 0, payload: { id: 'mem-del', familyUnitId: 'fam-1', name: 'Temp', relationship: 'Son' } },
    { id: 'ob-m1-upd', action: 'ADD_MEMBER', status: 'PENDING', createdAt: '2026-12-07T08:04:30Z', retryCount: 0, payload: { id: 'mem-del', familyUnitId: 'fam-1', name: 'Temp Updated', relationship: 'Son' } },
    { id: 'ob-m1-del', action: 'DELETE_MEMBER', status: 'PENDING', createdAt: '2026-12-07T08:05:00Z', retryCount: 0, payload: { id: 'mem-del', serverId: 77 } },
    { id: 'ob-vax-1', action: 'UPDATE_CHILD_VACCINE', status: 'PENDING', createdAt: '2026-12-07T08:06:00Z', retryCount: 0, payload: { childMemberId: 'c1', vaccineName: 'BCG', status: 'Due' } },
    { id: 'ob-vax-2', action: 'UPDATE_CHILD_VACCINE', status: 'PENDING', createdAt: '2026-12-07T08:07:00Z', retryCount: 0, payload: { childMemberId: 'c1', vaccineName: 'BCG', status: 'Given' } },
    { id: 'ob-mtg-1', action: 'SAVE_MEETING', status: 'PENDING', createdAt: '2026-12-07T08:08:00Z', retryCount: 0, payload: { id: 'mtg-1', meetingDate: '2026-12-07', venue: 'Old' } },
    { id: 'ob-mtg-2', action: 'SAVE_MEETING', status: 'PENDING', createdAt: '2026-12-07T08:09:00Z', retryCount: 0, payload: { id: 'mtg-1', meetingDate: '2026-12-07', venue: 'New' } },
    { id: 'ob-flw-1', action: 'COMPLETE_FOLLOWUP', status: 'PENDING', createdAt: '2026-12-07T08:10:00Z', retryCount: 0, payload: { taskId: 't1', isCompleted: true } },
    { id: 'ob-flw-2', action: 'COMPLETE_FOLLOWUP', status: 'PENDING', createdAt: '2026-12-07T08:11:00Z', retryCount: 0, payload: { taskId: 't1', isCompleted: false } },
    { id: 'ob-v1', action: 'LOG_VISIT', status: 'PENDING', createdAt: '2026-12-07T08:12:00Z', retryCount: 0, payload: { id: 'vl-1', visitStatus: 'House Locked' } },
    { id: 'ob-v2', action: 'LOG_VISIT', status: 'PENDING', createdAt: '2026-12-07T08:13:00Z', retryCount: 0, payload: { id: 'vl-2', visitStatus: 'Completed' } },
  ];

  const ledger = { families: [], members: [], followUps: [], vaccinations: [] };
  const built = buildUploadPayload(pending, ledger);

  assert.equal(built.body.families.length, 1);
  assert.equal(built.body.families[0].headName, 'Latest Name');
  assert.equal(built.body.members.length, 1, 'Latest ADD_MEMBER is kept so dependent surveys/visits succeed before DELETE_MEMBER');
  assert.equal(built.body.members[0].name, 'Temp Updated');
  assert.equal(built.body.deletedMembers.length, 1);
  assert.equal(built.body.surveys.length, 3, '2 distinct surveys + 1 coalesced vaccine update');
  assert.equal(built.body.meetings.length, 1);
  assert.equal(built.body.meetings[0].payload.venue, 'New');
  assert.equal(built.body.followUps.length, 1);
  assert.equal(built.body.followUps[0].status, 'PENDING');
  assert.equal(built.body.visitLogs.length, 2, 'Distinct LOG_VISIT items are never coalesced');
  assert.deepEqual(built.coalescedIds['ob-f1-update'], ['ob-f1-create']);
  assert.deepEqual(built.coalescedIds['ob-m1-upd'], ['ob-m1-add']);

  // Verify outcomes propagate from representative to superseded items
  const outcomes = planOutcomes(
    pending,
    built.uploadedIds,
    {
      results: built.uploadedIds.map((id) => ({
        outboxId: id,
        clientUuid: id,
        entity: 'ANY',
        serverId: 100,
        status: id === 'ob-flw-2' ? 'REJECTED' : 'ACCEPTED',
        reason: id === 'ob-flw-2' ? 'SERVER_BUSY' : null,
        retryable: id === 'ob-flw-2',
      })),
    },
    built.coalescedIds
  );
  const byId = new Map(outcomes.map((o) => [o.id, o]));
  assert.equal(byId.get('ob-f1-create').outcome, 'SYNCED');
  assert.equal(byId.get('ob-f1-update').outcome, 'SYNCED');
  assert.equal(byId.get('ob-m1-add').outcome, 'SYNCED');
  assert.equal(byId.get('ob-m1-upd').outcome, 'SYNCED');
  assert.equal(byId.get('ob-m1-del').outcome, 'SYNCED');
  assert.equal(byId.get('ob-flw-1').outcome, 'RETRY');
  assert.equal(byId.get('ob-flw-2').outcome, 'RETRY');

  // Verify dependency-ordered chunking
  const chunked = buildUploadChunks(pending, ledger, 3);
  assert.ok(chunked.chunks.length >= 3);
  assert.equal(chunked.chunks[0].body.families.length, 1, 'Families placed in first chunk');
  assert.equal(chunked.chunks[chunked.chunks.length - 1].body.deletedMembers.length, 1, 'Deletes placed in last chunk');
});

test('Delta timestamp persistence, zombie-delete protection, member merge & outbox compaction', async () => {
  const disk = new Map();
  const rt = loadAppRuntime(disk);
  const { OfflineStorageService, setStorageWorkerPhone } = rt.loadTsModule('src/storage/OfflineStorageService.ts');

  setStorageWorkerPhone('9876543210');
  assert.equal(await OfflineStorageService.getLastSyncTimestamp(), null);
  await OfflineStorageService.setLastSyncTimestamp('2026-12-07T09:00:00Z');
  assert.equal(await OfflineStorageService.getLastSyncTimestamp(), '2026-12-07T09:00:00Z');

  // Create family & 2 members, then delete one member locally (PENDING DELETE_MEMBER in outbox)
  const fam = await OfflineStorageService.saveFamily({
    serverId: 800,
    houseNumber: '10',
    headName: 'Old Head',
    primaryPhone: '9000000001',
    villageName: 'V1',
    sequentialNumber: 10,
    visitIntervalDays: 30,
    nextVisitDate: '2026-12-30',
    ashaWorkerPhone: '9876543210',
    status: '30days',
    totalMembers: 0,
    hasPregnancy: false,
    hasDisease: false,
    hasChild: false,
  });
  const mKeep = await OfflineStorageService.saveMember({
    serverId: 801,
    familyUnitId: fam.id,
    name: 'Asha',
    initials: 'AS',
    relationship: 'Wife',
    age: 25,
    gender: 'Female',
    isAbhaLinked: false,
    isPregnant: false,
    hasChronicCondition: false,
  });
  const mLocalDirty = await OfflineStorageService.saveMember({
    serverId: 802,
    familyUnitId: fam.id,
    name: 'LocalDirtyMember',
    initials: 'LD',
    relationship: 'Son',
    age: 4,
    gender: 'Male',
    isAbhaLinked: false,
    isPregnant: false,
    hasChronicCondition: false,
  });
  const mDeleted = await OfflineStorageService.saveMember({
    serverId: 803,
    familyUnitId: fam.id,
    name: 'DeletedLocally',
    initials: 'DL',
    relationship: 'Daughter',
    age: 8,
    gender: 'Female',
    isAbhaLinked: false,
    isPregnant: false,
    hasChronicCondition: false,
  });
  await OfflineStorageService.deleteMember(mDeleted.id);

  // Mark fam & mKeep's outbox items as SYNCED so only mLocalDirty & mDeleted remain unresolved
  const preOutbox = await OfflineStorageService.getOutbox();
  await OfflineStorageService.applyOutboxOutcomes(
    preOutbox
      .filter((o) => o.payload?.id === fam.id || o.payload?.id === mKeep.id)
      .map((o) => ({ id: o.id, outcome: 'SYNCED' }))
  );

  // Server sends updates for fam (clean), mKeep (clean), mLocalDirty (dirty locally), mDeleted (zombie), plus a visitLog
  await OfflineStorageService.mergeRemoteLedger(
    [{ id: 800, clientUuid: fam.id, headName: 'Server Updated Head', primaryPhone: '9000000099', villageName: 'V2', houseNumber: '10', visitIntervalDays: 7, nextVisitDate: '2026-12-14' }],
    [
      { id: 801, clientUuid: mKeep.id, familyUnitId: 800, familyClientUuid: fam.id, name: 'Asha', relationship: 'Wife', age: 26, isPregnant: true, expectedDeliveryDate: '2027-06-01', hasChronicCondition: true, chronicConditionType: 'BP', abhaNumber: '12-3456-7890-1234', isAbhaLinked: true, followUpReason: 'ANC' },
      { id: 802, clientUuid: mLocalDirty.id, familyUnitId: 800, familyClientUuid: fam.id, name: 'ServerOverwriteAttempt', relationship: 'Son', age: 9 },
      { id: 803, clientUuid: mDeleted.id, familyUnitId: 800, familyClientUuid: fam.id, name: 'DeletedLocally', relationship: 'Daughter', age: 8 },
    ],
    [],
    [],
    [{ id: 950, offlineId: 'vl-remote-950', familyUnitId: 800, familyMemberId: 801, visitStatus: 'Completed', durationMins: 12 }]
  );

  const mergedFam = (await OfflineStorageService.getFamilies()).find((f) => f.id === fam.id);
  assert.equal(mergedFam.headName, 'Server Updated Head');
  assert.equal(mergedFam.primaryPhone, '9000000099');
  assert.equal(mergedFam.nextVisitDate, '2026-12-14');

  const mergedMembers = await OfflineStorageService.getMembers();
  const keptClean = mergedMembers.find((m) => m.id === mKeep.id);
  assert.equal(keptClean.isPregnant, true);
  assert.equal(keptClean.expectedDeliveryDate, '2027-06-01');
  assert.equal(keptClean.hasChronicCondition, true);
  assert.equal(keptClean.chronicConditionType, 'BP');
  assert.equal(keptClean.abhaNumber, '12-3456-7890-1234');
  assert.equal(keptClean.isAbhaLinked, true);

  const keptDirty = mergedMembers.find((m) => m.id === mLocalDirty.id);
  assert.equal(keptDirty.name, 'LocalDirtyMember', 'Unresolved ADD_MEMBER must not be overwritten');
  assert.equal(mergedMembers.some((m) => m.id === mDeleted.id), false, 'Pending DELETE_MEMBER must prevent zombie resurrection');

  const mergedLogs = await OfflineStorageService.getVisitLogs();
  const remoteVl = mergedLogs.find((v) => v.id === 'vl-remote-950');
  assert.equal(remoteVl.familyUnitId, fam.id);
  assert.equal(remoteVl.familyMemberId, mKeep.id, 'Remote visitLog familyMemberId resolves to local member UUID');

  // Outbox compaction: >30 SYNCED items capped at 30 while PENDING/FAILED are preserved
  for (let i = 0; i < 35; i++) {
    const item = await OfflineStorageService.addToOutbox('LOG_VISIT', { id: `vl-bulk-${i}`, visitStatus: 'Completed' });
    await OfflineStorageService.markOutboxSynced([item.id]);
  }
  const compacted = await OfflineStorageService.getOutbox();
  assert.equal(compacted.filter((o) => o.status === 'SYNCED').length, 30);
  assert.ok(compacted.some((o) => o.status === 'PENDING'));

  await OfflineStorageService.clearAllData();
  assert.equal(await OfflineStorageService.getLastSyncTimestamp(), null);
});

test('SyncApi sends stored ?since=, skips ping when skipPing=true, and chunks uploads', async () => {
  const disk = new Map();
  const rt = loadAppRuntime(disk);
  const { OfflineStorageService, setStorageWorkerPhone } = rt.loadTsModule('src/storage/OfflineStorageService.ts');
  const { SyncApi } = rt.loadTsModule('src/api/syncApi.ts');

  setStorageWorkerPhone('9876543210');
  await OfflineStorageService.setLastSyncTimestamp('2026-12-07T08:00:00Z');
  await OfflineStorageService.saveFamily({
    houseNumber: '55',
    headName: 'Chunk Family',
    primaryPhone: '9111122222',
    villageName: 'V5',
    sequentialNumber: 55,
    visitIntervalDays: 30,
    nextVisitDate: '2026-12-30',
    ashaWorkerPhone: '9876543210',
    status: '30days',
    totalMembers: 0,
    hasPregnancy: false,
    hasDisease: false,
    hasChild: false,
  });

  const calls = [];
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), method: init?.method || 'GET', body: init?.body ? JSON.parse(init.body) : null });
    if (String(url).includes('/api/sync/upload')) {
      const f = calls[calls.length - 1].body.families[0];
      return {
        ok: true,
        status: 200,
        async json() {
          return {
            results: [{ outboxId: f.outboxId, clientUuid: f.clientUuid, entity: 'FAMILY', serverId: 601, status: 'ACCEPTED', reason: null, retryable: false }],
          };
        },
      };
    }
    if (String(url).includes('/api/sync/download')) {
      return {
        ok: true,
        status: 200,
        async json() {
          return { families: [], members: [], visitLogs: [], followUps: [], serverTimestamp: '2026-12-07T09:30:00Z' };
        },
      };
    }
    throw new Error(`Unexpected URL ${url}`);
  };

  try {
    const res = await SyncApi.syncOutbox('9876543210', 'CHILD_VAX', { skipPing: true, force: true });
    assert.equal(res.success, true);
    assert.equal(calls.some((c) => c.url.includes('/actuator/health')), false, 'skipPing must avoid duplicate health ping');
    const dlCall = calls.find((c) => c.url.includes('/api/sync/download'));
    assert.ok(dlCall.url.includes('since=2026-12-07T08%3A00%3A00Z'));
    assert.equal(await OfflineStorageService.getLastSyncTimestamp(), '2026-12-07T09:30:00Z');
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('Parent auto-queuing for seed records, unseeded child vaccine upsert, and pre-commit syncValidation', async () => {
  const disk = new Map();
  const rt = loadAppRuntime(disk);
  const { OfflineStorageService, setStorageWorkerPhone } = rt.loadTsModule('src/storage/OfflineStorageService.ts');
  const { buildUploadChunks } = rt.loadTsModule('src/api/syncContract.ts');
  const val = rt.loadTsModule('src/services/syncValidation.ts');

  // Empty clean worker starts with [] (no hardcoded seed auto-population)
  setStorageWorkerPhone('9876543210');
  assert.deepEqual(await OfflineStorageService.getFamilies(), [], 'Clean install starts empty and hydrates from DB');

  // Seed test fixtures directly in AsyncStorage (simulating imported legacy/pre-seeded rows without serverId)
  const { SEED_FAMILIES, SEED_MEMBERS } = rt.loadTsModule('src/storage/seedData.ts');
  await rt.asyncStorage.setItem('@asha_9876543210_families_v6', JSON.stringify(SEED_FAMILIES));
  await rt.asyncStorage.setItem('@asha_9876543210_members_v6', JSON.stringify(SEED_MEMBERS));

  const fams = await OfflineStorageService.getFamilies();
  const seedFam = fams.find((f) => f.id === 'f007-0000-0000-0007') || fams[0];
  const seedMem = (await OfflineStorageService.getMembers(seedFam.id))[0];
  assert.equal(seedFam.serverId, undefined);

  // Submitting a survey on a seed family+member auto-queues parent CREATE_FAMILY and ADD_MEMBER first
  await OfflineStorageService.saveSurveyResponse({
    familyUnitId: seedFam.id,
    familyMemberId: seedMem.id,
    categoryCode: 'GENERAL',
    ashaWorkerPhone: '9876543210',
    answers: { otherCategory: 'NCD screening' },
  });

  const pendingAfterSurvey = await OfflineStorageService.getPendingOutbox();
  assert.ok(pendingAfterSurvey.some((o) => o.action === 'CREATE_FAMILY' && o.payload.id === seedFam.id));
  assert.ok(pendingAfterSurvey.some((o) => o.action === 'ADD_MEMBER' && o.payload.id === seedMem.id));
  assert.ok(pendingAfterSurvey.some((o) => o.action === 'SUBMIT_SURVEY'));

  const chunks = buildUploadChunks(pendingAfterSurvey, {
    families: fams,
    members: await OfflineStorageService.getMembers(),
    followUps: [],
    vaccinations: [],
  });
  assert.equal(chunks.chunks[0].body.families.length, 1);
  assert.equal(chunks.chunks[0].body.members.length, 1);
  assert.equal(chunks.chunks[0].body.surveys.length, 1);

  // Unseeded child member vaccine update creates vaccination record & queues UPDATE_CHILD_VACCINE
  const newChild = await OfflineStorageService.saveMember({
    familyUnitId: seedFam.id,
    name: 'Baby Aarav',
    initials: 'BA',
    relationship: 'Child',
    age: 1,
    gender: 'Male',
    isAbhaLinked: false,
    isPregnant: false,
    hasChronicCondition: false,
    isChild: true,
  });
  const vaxRec = await OfflineStorageService.updateVaccineStatus(newChild.id, 'BCG', 'Given');
  assert.ok(vaxRec);
  assert.equal(vaxRec.vaccines.BCG, 'Given');

  // Pre-commit validation rejects synthetic head-* ids, empty surveys, duplicate members, invalid meetings & ANM codes
  await assert.rejects(
    () =>
      OfflineStorageService.saveSurveyResponse({
        familyUnitId: seedFam.id,
        familyMemberId: `head-${seedFam.id}`,
        categoryCode: 'PREGNANCY',
        ashaWorkerPhone: '9876543210',
        answers: { isPregnant: 'Yes' },
      }),
    /family member/i
  );
  await assert.rejects(
    () =>
      OfflineStorageService.saveSurveyResponse({
        familyUnitId: seedFam.id,
        familyMemberId: seedMem.id,
        categoryCode: 'PREGNANCY',
        ashaWorkerPhone: '9876543210',
        answers: { recordedAt: new Date().toISOString(), memberName: seedMem.name },
      }),
    /answer at least one question/i
  );
  await assert.rejects(
    () =>
      OfflineStorageService.saveMember({
        familyUnitId: seedFam.id,
        name: 'Baby Aarav',
        initials: 'BA',
        relationship: 'Child',
        age: 1,
        gender: 'Male',
        isAbhaLinked: false,
        isPregnant: false,
        hasChronicCondition: false,
      }),
    /already exists/i
  );
  await assert.rejects(
    () =>
      OfflineStorageService.saveMember({
        familyUnitId: seedFam.id,
        name: 'Rekha Devi',
        initials: 'RD',
        relationship: '',
        gender: 'Female',
        isAbhaLinked: false,
        isPregnant: false,
        hasChronicCondition: false,
      }),
    /relationship/i
  );
  assert.ok(val.validateAnmIdentifier('invalid-code'));
  assert.equal(val.validateAnmIdentifier('9876543211'), null);
  assert.equal(val.validateAnmIdentifier('ANM-QR-VAX-1234'), null);
});

test('SyncApi marks SEND_TO_ANM 422 as FAILED (no retry loop) and 401 as requiresLogin', async () => {
  const disk = new Map();
  const rt = loadAppRuntime(disk);
  const { OfflineStorageService, setStorageWorkerPhone } = rt.loadTsModule('src/storage/OfflineStorageService.ts');
  const { SyncApi } = rt.loadTsModule('src/api/syncApi.ts');

  setStorageWorkerPhone('9876543209');
  await OfflineStorageService.addToOutbox('SEND_TO_ANM', { sectionFilter: 'ALL', anmPhoneOrCode: 'ANM-QR-BAD' });

  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    if (String(url).includes('/api/sync/send-to-anm')) {
      return { ok: false, status: 422, async json() { return { error: 'ANM_NOT_FOUND' }; } };
    }
    if (String(url).includes('/api/sync/download')) {
      return { ok: true, status: 200, async json() { return { families: [], members: [], visitLogs: [], followUps: [] }; } };
    }
    throw new Error(`Unexpected URL ${url}`);
  };
  try {
    const res422 = await SyncApi.syncOutbox('9876543209', 'CHILD_VAX', { skipPing: true, force: true });
    assert.equal(res422.success, false);
    const ob = await OfflineStorageService.getOutbox();
    assert.equal(ob[0].status, 'FAILED');
    assert.equal(ob[0].lastError, 'ANM_NOT_FOUND');
  } finally {
    globalThis.fetch = origFetch;
  }

  // 401 triggers requiresLogin=true
  await OfflineStorageService.addToOutbox('SEND_TO_ANM', { sectionFilter: 'ALL', anmPhoneOrCode: '9876543211' });
  globalThis.fetch = async (url) => {
    if (String(url).includes('/api/sync/send-to-anm')) {
      return { ok: false, status: 401, async json() { return {}; } };
    }
    throw new Error(`Unexpected URL ${url}`);
  };
  try {
    const res401 = await SyncApi.syncOutbox('9876543209', 'CHILD_VAX', { skipPing: true, force: true });
    assert.equal(res401.success, false);
    assert.equal(res401.requiresLogin, true);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('Log Visit sync preserves visited status, reconciles remoteVisitLogs, guards cho: followUpId, and sends familyServerId', async () => {
  const disk = new Map();
  const rt = loadAppRuntime(disk);
  const { OfflineStorageService, setStorageWorkerPhone } = rt.loadTsModule('src/storage/OfflineStorageService.ts');
  const { buildUploadPayload } = rt.loadTsModule('src/api/syncContract.ts');

  setStorageWorkerPhone('9876543211');
  const fam = await OfflineStorageService.saveFamily({
    serverId: 777,
    houseNumber: '205',
    headName: 'Kadam Family',
    primaryPhone: '9876500111',
    villageName: 'Ward 2',
    sequentialNumber: 205,
    visitIntervalDays: 7,
    nextVisitDate: '2026-12-01',
    ashaWorkerPhone: '9876543211',
    status: '7days',
    totalMembers: 0,
    hasPregnancy: false,
    hasDisease: false,
    hasChild: false,
  });

  // Retiring initial UPDATE/CREATE_FAMILY as SYNCED
  const initOutbox = await OfflineStorageService.getOutbox();
  await OfflineStorageService.markOutboxSynced(initOutbox.map((o) => o.id));

  // Save a CHO sector referral task and log Completed visit against it -> must NOT enqueue COMPLETE_FOLLOWUP
  await OfflineStorageService.mergeChoSectorReferrals([
    { id: 99, patientName: 'Kadam Patient', title: 'BP Check', status: 'PENDING_CHO' },
  ]);

  const now = new Date();
  const todayIso = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const doneLog = await OfflineStorageService.saveVisitLog({
    familyUnitId: fam.id,
    followUpId: 'cho:99',
    buildingName: 'Gokuldham',
    wing: 'B',
    floor: '2',
    flatUnitNumber: '205',
    startTime: now.toISOString(),
    durationMins: 8,
    visitStatus: 'Completed',
    outcome: 'Routine Visit',
  });

  const pendingAfterLog = await OfflineStorageService.getPendingOutbox();
  assert.equal(pendingAfterLog.some((o) => o.action === 'COMPLETE_FOLLOWUP'), false, 'cho: sector task must not queue COMPLETE_FOLLOWUP');
  const built = buildUploadPayload(pendingAfterLog, { families: [fam], members: [], followUps: [], vaccinations: [] });
  assert.equal(built.body.visitLogs[0].familyServerId, 777);

  // Mark LOG_VISIT SYNCED, then simulate server download returning fam (still interval=7) + same visitLog with serverId
  await OfflineStorageService.markOutboxSynced(pendingAfterLog.map((o) => o.id));
  await OfflineStorageService.mergeRemoteLedger(
    [{
      id: 777,
      clientUuid: fam.id,
      headName: 'Kadam Family',
      houseNumber: '205',
      visitIntervalDays: 7,
      nextVisitDate: '2026-12-14',
      lastVisitedAt: now.toISOString(),
    }],
    [],
    [],
    [],
    [{
      id: 888,
      offlineId: doneLog.id,
      familyUnitId: 777,
      visitStatus: 'Completed',
      outcome: 'Routine Visit',
      visitDate: todayIso,
      durationMins: 8,
    }]
  );

  const syncedFam = (await OfflineStorageService.getFamilies()).find((f) => f.id === fam.id);
  assert.equal(syncedFam.status, 'visited', 'visited status must survive mergeRemoteLedger even when visitIntervalDays is 7');
  assert.equal(syncedFam.visitIntervalDays, 7);

  const syncedLogs = await OfflineStorageService.getVisitLogs();
  const reconciled = syncedLogs.find((v) => v.id === doneLog.id);
  assert.equal(reconciled.serverId, 888, 'Existing local VisitLog must be reconciled with remote serverId');
  assert.equal(reconciled.visitStatus, 'Completed');

  // Fresh second device: only remote family + today Completed visitLog -> status must be 'visited'
  const disk2 = new Map();
  const rt2 = loadAppRuntime(disk2);
  const s2 = rt2.loadTsModule('src/storage/OfflineStorageService.ts');
  s2.setStorageWorkerPhone('9876543211');
  await s2.OfflineStorageService.mergeRemoteLedger(
    [{ id: 778, clientUuid: 'fam-fresh-1', headName: 'Patel', houseNumber: '12', visitIntervalDays: 15 }],
    [],
    [],
    [],
    [{ id: 889, offlineId: 'vl-fresh-1', familyUnitId: 778, visitStatus: 'Completed', visitDate: todayIso, durationMins: 5 }]
  );
  const freshFam = (await s2.OfflineStorageService.getFamilies()).find((f) => f.id === 'fam-fresh-1');
  assert.equal(freshFam.status, 'visited', 'Cross-device download with today Completed visitLog must show visited');
});

test('Sanitation/Ration card sync, PregnancyCare tags + calculatePregnancyMetrics, and CHO referral completion sync cleanly', async () => {
  const disk = new Map();
  const rt = loadAppRuntime(disk);
  const { OfflineStorageService, setStorageWorkerPhone } = rt.loadTsModule('src/storage/OfflineStorageService.ts');
  const { buildUploadPayload } = rt.loadTsModule('src/api/syncContract.ts');
  const { calculatePregnancyMetrics } = rt.loadTsModule('src/services/maternalMath.ts');

  setStorageWorkerPhone('9876543212');
  const fam = await OfflineStorageService.saveFamily({
    houseNumber: '301',
    headName: 'Shinde Family',
    villageName: 'Sector 4',
    sequentialNumber: 301,
    visitIntervalDays: 15,
    nextVisitDate: '2026-12-22',
    ashaWorkerPhone: '9876543212',
    status: '15days',
    toiletType: 'Septic Tank',
    waterSource: 'Tap Water',
    rationCardType: 'AAY',
    rationCardNumber: 'MH-AAY-9021',
    bplCard: true,
    totalMembers: 0,
    hasPregnancy: true,
    hasDisease: false,
    hasChild: false,
  });

  const preg = await OfflineStorageService.saveMember({
    familyUnitId: fam.id,
    name: 'Pooja Shinde',
    initials: 'PS',
    relationship: 'Wife',
    age: 24,
    gender: 'Female',
    isAbhaLinked: false,
    isPregnant: true,
    lmpDate: '2026-03-10',
    expectedDeliveryDate: '2026-12-17',
    hasChronicCondition: false,
  });

  // Dynamic Delivery Near + High Risk evaluation from recorded dates/vitals (no hardcoding)
  const nearMetrics = calculatePregnancyMetrics(
    { lmpDate: '2026-03-10', expectedDeliveryDate: '2026-12-17', hb: 8.5, bp: '145/95', age: 24 },
    new Date(2026, 11, 7)
  );
  assert.equal(nearMetrics.isDeliveryNear, true);
  assert.equal(nearMetrics.isHighRisk, true);
  assert.ok(nearMetrics.riskReasons.includes('anemia'));
  assert.ok(nearMetrics.riskReasons.includes('hypertension'));

  const earlyMetrics = calculatePregnancyMetrics(
    { expectedDeliveryDate: '2027-06-01', hb: 12.1, bp: '115/75', age: 24 },
    new Date(2026, 11, 7)
  );
  assert.equal(earlyMetrics.isDeliveryNear, false);
  assert.equal(earlyMetrics.isHighRisk, false);

  await OfflineStorageService.updatePregnancyCare(preg.id, {
    lmpDate: '2026-03-10',
    expectedDeliveryDate: '2026-12-17',
    isHrp: true,
    pregnancyCare: { tags: { 'ANC-4': 'Given', IFA: 'Given', Calcium: 'Due' }, hb: 8.5, bp: '145/95' },
  });

  const pending = await OfflineStorageService.getPendingOutbox();
  const built = buildUploadPayload(pending, {
    families: await OfflineStorageService.getFamilies(),
    members: await OfflineStorageService.getMembers(),
    followUps: [],
    vaccinations: [],
  });
  assert.equal(built.body.families[0].toiletType, 'Septic Tank');
  assert.equal(built.body.families[0].waterSource, 'Tap Water');
  assert.equal(built.body.families[0].rationCardType, 'AAY');
  assert.equal(built.body.families[0].rationCardNumber, 'MH-AAY-9021');
  assert.equal(built.body.families[0].bplCard, true);
  assert.equal(built.body.members[0].lmpDate, '2026-03-10');
  assert.equal(built.body.members[0].isHrp, true);
  assert.equal(built.body.members[0].pregnancyCare.tags['ANC-4'], 'Given');

  // Verify mergeRemoteLedger persists remote sanitation/ration & pregnancyCare fields cleanly
  await OfflineStorageService.markOutboxSynced(pending.map((o) => o.id));
  await OfflineStorageService.mergeRemoteLedger(
    [{
      id: 9001,
      clientUuid: fam.id,
      headName: 'Shinde Family',
      houseNumber: '301',
      toiletType: 'Soak Pit',
      waterSource: 'India Mark-II',
      rationCardType: 'BPL',
      rationCardNumber: 'MH-BPL-11',
      bplCard: true,
    }],
    [{
      id: 9002,
      clientUuid: preg.id,
      familyUnitId: 9001,
      familyClientUuid: fam.id,
      name: 'Pooja Shinde',
      relationship: 'Wife',
      isPregnant: true,
      lmpDate: '2026-03-10',
      isHrp: true,
      pregnancyCare: { tags: { 'Td-2': 'Given' }, hb: 9.2 },
    }],
    [],
    [],
    []
  );
  const syncedFam = (await OfflineStorageService.getFamilies()).find((f) => f.id === fam.id);
  const syncedMem = (await OfflineStorageService.getMembers()).find((m) => m.id === preg.id);
  assert.equal(syncedFam.toiletType, 'Soak Pit');
  assert.equal(syncedFam.waterSource, 'India Mark-II');
  assert.equal(syncedFam.rationCardType, 'BPL');
  assert.equal(syncedFam.rationCardNumber, 'MH-BPL-11');
  assert.equal(syncedMem.pregnancyCare.tags['Td-2'], 'Given');
  assert.equal(syncedMem.isHrp, true);

  // Delete member and family cleanly, and ensure stale download cannot resurrect them
  await OfflineStorageService.saveSurveyResponse({
    familyUnitId: fam.id,
    familyMemberId: preg.id,
    categoryCode: 'PREGNANCY',
    answers: { memberName: 'Pooja Shinde', ancVisit: 'ANC-1' },
  });
  await OfflineStorageService.deleteMember(preg.id);
  const afterMemDelPending = await OfflineStorageService.getPendingOutbox();
  const delMemPayload = buildUploadPayload(afterMemDelPending, {
    families: await OfflineStorageService.getFamilies(),
    members: await OfflineStorageService.getMembers(),
    followUps: [],
    vaccinations: [],
  });
  assert.equal(delMemPayload.body.deletedMembers.length, 1);
  assert.equal(delMemPayload.body.deletedMembers[0].serverId, 9002);
  assert.equal(delMemPayload.body.deletedMembers[0].familyServerId, 9001);
  assert.equal((await OfflineStorageService.getFamilies()).find((f) => f.id === fam.id).hasPregnancy, false);

  await OfflineStorageService.deleteFamily(fam.id);
  assert.equal((await OfflineStorageService.getFamilies()).some((f) => f.id === fam.id), false);
  assert.equal((await OfflineStorageService.getSurveys()).some((s) => s.familyUnitId === fam.id), false);

  // Even after SYNCED, local tombstone blocks immediate stale re-download within TTL
  await OfflineStorageService.markOutboxSynced((await OfflineStorageService.getPendingOutbox()).map((o) => o.id));
  await OfflineStorageService.mergeRemoteLedger(
    [{ id: 9001, clientUuid: fam.id, headName: 'Shinde Family', houseNumber: '301' }],
    [{ id: 9002, clientUuid: preg.id, familyUnitId: 9001, familyClientUuid: fam.id, name: 'Pooja Shinde' }],
    [],
    [],
    []
  );
  assert.equal((await OfflineStorageService.getFamilies()).some((f) => f.id === fam.id), false);
  assert.equal((await OfflineStorageService.getMembers()).some((m) => m.id === preg.id), false);
});

test('MHO-to-ASHA task delivery, local completion preservation, and upload contract', async () => {
  const disk = new Map();
  const rt = loadAppRuntime(disk);
  const { OfflineStorageService, setStorageWorkerPhone } = rt.loadTsModule('src/storage/OfflineStorageService.ts');
  const { buildUploadPayload } = rt.loadTsModule('src/api/syncContract.ts');
  const { computeMyPriorities } = rt.loadTsModule('src/services/clinicalPriority.ts');

  setStorageWorkerPhone('9876543210');
  const fam = await OfflineStorageService.saveFamily({
    houseNumber: '505',
    headName: 'Patil Family',
    villageName: 'Sector 2',
    sequentialNumber: 505,
    visitIntervalDays: 30,
    nextVisitDate: '2026-12-30',
    ashaWorkerPhone: '9876543210',
    status: 'noData',
    totalMembers: 0,
    hasPregnancy: false,
    hasDisease: false,
    hasChild: false,
  });
  await OfflineStorageService.applyServerIds({ families: { [fam.id]: 777 }, members: {} });

  // Download MHO-assigned tasks (linked by server familyUnitId + general task with no family)
  const added = await OfflineStorageService.applyRemoteFollowUpStatus([
    {
      id: 41,
      offlineId: 'mbmc-assign-123',
      familyUnitId: 777,
      taskType: 'HRP',
      title: '[MBMC-20261210-AAA111] Visit HRP Mother',
      description: 'Check BP and IFA tablets',
      dueDate: '2026-12-15',
      status: 'PENDING',
      familyHeadName: 'Patil Family',
      houseNumber: '505',
    },
    {
      id: 42,
      offlineId: 'mbmc-assign-124',
      familyUnitId: null,
      taskType: 'IMMUNISATION',
      title: '[MBMC-20261210-BBB222] Polio Booth Mobilisation',
      description: 'Visit cluster 2',
      dueDate: '2026-12-16',
      status: 'PENDING',
    },
  ]);
  assert.equal(added, 2);

  const tasks = await OfflineStorageService.getFollowUps();
  const t1 = tasks.find((t) => t.id === 'mbmc-assign-123');
  const t2 = tasks.find((t) => t.id === 'mbmc-assign-124');
  assert.ok(t1, 'MHO task mbmc-assign-123 synced locally');
  assert.equal(t1.familyUnitId, fam.id);
  assert.equal(t1.isSupervisorTask, true);
  assert.equal(t1.description, 'Check BP and IFA tablets');
  assert.ok(t2, 'General MHO task mbmc-assign-124 synced locally even without family match');

  const prios = computeMyPriorities({
    families: [fam],
    members: [],
    followUps: tasks,
    childVaccinations: [],
  });
  assert.ok(prios.some((p) => p.followUpId === 'mbmc-assign-123' && p.isSupervisorTask === true));

  // Complete t1 locally -> queues COMPLETE_FOLLOWUP with offlineId + serverId + COMPLETED
  await OfflineStorageService.toggleFollowUp('mbmc-assign-123');
  const pending = await OfflineStorageService.getPendingOutbox();
  const built = buildUploadPayload(pending, {
    families: [fam],
    members: [],
    followUps: await OfflineStorageService.getFollowUps(),
    vaccinations: [],
  });
  const uploaded = built.body.followUps.find((f) => f.offlineId === 'mbmc-assign-123');
  assert.ok(uploaded, 'Completed MHO task is included in upload payload');
  assert.equal(uploaded.serverId, 41);
  assert.equal(uploaded.status, 'COMPLETED');

  // Re-downloading PENDING from server while COMPLETE_FOLLOWUP is still pending upload must NOT overwrite local completion
  await OfflineStorageService.applyRemoteFollowUpStatus([
    {
      id: 41,
      offlineId: 'mbmc-assign-123',
      familyUnitId: 777,
      taskType: 'HRP',
      title: '[MBMC-20261210-AAA111] Visit HRP Mother',
      status: 'PENDING',
    },
  ]);
  const t1AfterDl = (await OfflineStorageService.getFollowUps()).find((t) => t.id === 'mbmc-assign-123');
  assert.equal(t1AfterDl.isCompleted, true, 'Local completion preserved while awaiting upload');
});
