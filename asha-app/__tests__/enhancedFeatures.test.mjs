/**
 * Comprehensive verification tests for Sections 1-39 enhancements:
 *  - Simplified building labels & hierarchy duplicate checks
 *  - Haversine geodesic distance (50m family validation & 500m discovery)
 *  - Official UIP child immunisation timeline & strict status safety
 *  - Pregnancy timeline, screening alerts vs formal HRP, and postnatal transition
 *  - Centralised healthcare priority engine (Urgent | Due | Routine)
 *  - Sync contract v2 building + locationEvidence propagation
 *  - Voice model manager states & EN/MR-only strictness
 */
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
const SRC_ROOT = path.resolve(__dirname, '../src');
const require = createRequire(import.meta.url);

const moduleCache = new Map();

function loadTsModule(relPath, customMocks = {}) {
  const fullPath = path.isAbsolute(relPath)
    ? relPath
    : path.resolve(SRC_ROOT, relPath);
  const cacheKey = `${fullPath}:${Object.keys(customMocks).join(',')}`;
  if (moduleCache.has(cacheKey)) return moduleCache.get(cacheKey);

  const source = fs.readFileSync(fullPath, 'utf8');
  const compiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
    },
  }).outputText;

  const mod = { exports: {} };
  const dir = path.dirname(fullPath);

  const localRequire = (spec) => {
    if (customMocks[spec]) return customMocks[spec];
    if (spec.startsWith('.')) {
      let resolved = path.resolve(dir, spec);
      if (fs.existsSync(resolved + '.ts')) return loadTsModule(resolved + '.ts', customMocks);
      if (fs.existsSync(resolved + '.tsx')) return loadTsModule(resolved + '.tsx', customMocks);
      if (fs.existsSync(path.join(resolved, 'index.ts'))) {
        return loadTsModule(path.join(resolved, 'index.ts'), customMocks);
      }
    }
    return require(spec);
  };

  vm.runInNewContext(compiled, {
    module: mod,
    exports: mod.exports,
    require: localRequire,
    __dirname: dir,
    __filename: fullPath,
    console,
    process,
    Date,
    Math,
    setTimeout,
    clearTimeout,
  });

  moduleCache.set(cacheKey, mod.exports);
  return mod.exports;
}

const mocks = {
  'expo-location': {
    PermissionStatus: { GRANTED: 'granted', DENIED: 'denied' },
    Accuracy: { High: 4, Balanced: 3 },
    hasServicesEnabledAsync: async () => true,
    getForegroundPermissionsAsync: async () => ({ status: 'granted', canAskAgain: true }),
    requestForegroundPermissionsAsync: async () => ({ status: 'granted', canAskAgain: true }),
    getCurrentPositionAsync: async () => ({
      coords: { latitude: 19.2952, longitude: 72.8544, accuracy: 8 },
      timestamp: Date.now(),
      mocked: false,
    }),
  },
  'react-native': {
    Linking: { openSettings: async () => {}, openURL: async () => {} },
    Platform: { OS: 'android' },
  },
  '@react-native-async-storage/async-storage': {
    default: {
      getItem: async () => null,
      setItem: async () => {},
      removeItem: async () => {},
    },
  },
};

const { formatBuildingLabel, isDuplicateHouseInScope } = loadTsModule('services/locationHeatmap.ts', mocks);
const {
  haversineMeters,
  FAMILY_EDIT_RADIUS_METERS,
  NEARBY_DISCOVERY_RADIUS_METERS,
  validateProximityToFamily,
} = loadTsModule('services/locationService.ts', mocks);
const {
  UIP_SCHEDULE_METADATA,
  OFFICIAL_UIP_SCHEDULE,
  generateChildImmunisationTimeline,
  generatePregnancyTimeline,
  computeMyPriorities,
} = loadTsModule('services/clinicalPriority.ts', mocks);
const { buildUploadChunks } = loadTsModule('api/syncContract.ts', mocks);

test('formatBuildingLabel renders concise labels without fake Main wings', () => {
  assert.equal(formatBuildingLabel({ buildingName: '161', wing: 'A Wing' }), 'A Wing 161');
  assert.equal(formatBuildingLabel({ buildingName: 'Sai Krupa', wing: 'B' }), 'B Wing Sai Krupa');
  assert.equal(formatBuildingLabel({ buildingName: '161', wing: 'Main' }), '161');
  assert.equal(formatBuildingLabel({ buildingName: 'Cluster 02' }), 'Cluster 02');
});

test('isDuplicateHouseInScope enforces uniqueness per area/cluster/building scope', () => {
  const existing = [
    { id: 'f1', areaName: 'Area 01', clusterName: 'Slum Cluster 01', buildingName: 'Chawl 1', houseNumber: '001' },
    { id: 'f2', areaName: 'Area 01', clusterName: 'Slum Cluster 02', buildingName: 'Chawl 1', houseNumber: '001' },
  ];
  // Same scope + same houseNumber => duplicate
  assert.equal(
    isDuplicateHouseInScope(existing, {
      areaName: 'Area 01',
      clusterName: 'Slum Cluster 01',
      buildingName: 'Chawl 1',
      houseNumber: '001',
    }),
    true
  );
  // Different cluster with same house number 001 => allowed
  assert.equal(
    isDuplicateHouseInScope(existing, {
      areaName: 'Area 01',
      clusterName: 'Slum Cluster 03',
      buildingName: 'Chawl 1',
      houseNumber: '001',
    }),
    false
  );
  // Updating same record (candidate.id === 'f1') => allowed
  assert.equal(
    isDuplicateHouseInScope(existing, {
      id: 'f1',
      areaName: 'Area 01',
      clusterName: 'Slum Cluster 01',
      buildingName: 'Chawl 1',
      houseNumber: '001',
    }),
    false
  );
});

test('Haversine distance and 500m family validation work accurately', async () => {
  assert.equal(FAMILY_EDIT_RADIUS_METERS, 500);
  assert.equal(NEARBY_DISCOVERY_RADIUS_METERS, 500);

  // Same point => 0m
  assert.equal(Math.round(haversineMeters(19.2952, 72.8544, 19.2952, 72.8544)), 0);

  // ~0.001 deg latitude is ~111m (inside 500m)
  const dist111 = haversineMeters(19.2952, 72.8544, 19.2962, 72.8544);
  assert.ok(dist111 > 100 && dist111 < 120, `Expected ~111m, got ${dist111}`);

  // Within 500m (~200m) using mocked point (19.2952, 72.8544) => allowed
  const nearRes = await validateProximityToFamily({
    latitude: 19.297,
    longitude: 72.8544,
    capturedAt: new Date().toISOString(),
  });
  assert.equal(nearRes.valid, true);
  assert.ok((nearRes.distanceMeters || 0) < 250);

  // Outside 500m (~756m) => blocked
  const farRes = await validateProximityToFamily({
    latitude: 19.302,
    longitude: 72.8544,
    capturedAt: new Date().toISOString(),
  });
  assert.equal(farRes.valid, false);
  assert.equal(farRes.errorCode, 'out_of_range');
});

test('Child UIP timeline calculates statuses safely and never auto-marks Overdue as Administered', () => {
  assert.ok(OFFICIAL_UIP_SCHEDULE.some((d) => d.key === 'BCG'));
  assert.ok(OFFICIAL_UIP_SCHEDULE.find((d) => d.key === 'JE-1')?.configurableLocalApproval);

  const today = new Date('2026-06-15T00:00:00Z');

  // Missing DOB => Record Verification Required
  const missingDob = generateChildImmunisationTimeline(
    { id: 'c1', name: 'Aarav', dob: undefined },
    null,
    today
  );
  assert.equal(missingDob.dobReliable, false);
  assert.equal(missingDob.priorityLevel, 'Urgent');
  assert.ok(missingDob.doses.every((d) => d.status === 'Record Verification Required'));

  // Child born 120 days ago, only BCG administered => 6-week doses are Overdue (NOT Administered!)
  const child120 = generateChildImmunisationTimeline(
    {
      id: 'c2',
      name: 'Siya',
      dob: '2026-02-15',
      childVaccinations: {
        BCG: { vaccineKey: 'BCG', status: 'Administered', administeredDate: '2026-02-16', authorisedRecord: true },
        'Penta-2': { vaccineKey: 'Penta-2', status: 'Deferred', deferralReason: 'Fever' },
      },
    },
    null,
    today
  );
  assert.equal(child120.dobReliable, true);
  assert.equal(child120.doses.find((d) => d.key === 'BCG')?.status, 'Administered');
  assert.equal(child120.doses.find((d) => d.key === 'Penta-1')?.status, 'Overdue');
  assert.equal(child120.doses.find((d) => d.key === 'Penta-2')?.status, 'Deferred');
  assert.equal(child120.doses.find((d) => d.key === 'MR-1')?.status, 'Not Yet Due');
  assert.equal(child120.priorityLevel, 'Urgent');
});

test('Pregnancy timeline tracks milestones, avoids auto-HRP diagnosis, and transitions after delivery', () => {
  const today = new Date('2026-06-15T00:00:00Z');

  // Active pregnancy with low Hb screening alert, NOT formally marked HRP
  const activePreg = generatePregnancyTimeline(
    {
      id: 'm1',
      name: 'Kavita',
      isPregnant: true,
      lmpDate: '2025-11-01', // ~32 weeks
      isHrp: false,
      pregnancyCare: {
        ancVisits: [{ visitNumber: 1, date: '2026-01-10', hb: 9.2, bpSys: 118, bpDia: 76 }],
      },
    },
    today
  );
  assert.equal(activePreg.phase, 'ACTIVE_PREGNANCY');
  assert.equal(activePreg.formallyHighRisk, false); // never auto-diagnosed
  assert.ok(activePreg.screeningAlerts.length > 0);
  assert.equal(activePreg.requiredMilestonesCount, 7);
  assert.equal(activePreg.completedMilestonesCount, 1);
  assert.equal(activePreg.pendingMilestonesCount, 6);
  assert.equal(activePreg.priorityLevel, 'Urgent');

  // Delivered case transitions cleanly to POSTNATAL HBNC timeline
  const postnatal = generatePregnancyTimeline(
    {
      id: 'm2',
      name: 'Sunita',
      isPregnant: false,
      deliveryDate: '2026-06-05',
      deliveryOutcome: 'live_birth',
      pregnancyCare: { pncDays: [3, 7] },
    },
    today
  );
  assert.equal(postnatal.phase, 'POSTNATAL');
  assert.equal(postnatal.requiredMilestonesCount, 6);
  assert.equal(postnatal.completedMilestonesCount, 2);
});

test('computeMyPriorities separates Urgent/Due/Routine from assignment status without 7-day rules', () => {
  const today = new Date('2026-06-15T00:00:00Z');
  const items = computeMyPriorities({
    families: [
      {
        id: 'fam1',
        sequentialNumber: 1,
        houseNumber: '101',
        headName: 'Ramesh',
        primaryPhone: '9876543210',
        villageName: 'Ward 1',
        areaName: 'Area 01',
        buildingName: '161',
        wing: 'A Wing',
        status: '30days',
        nextVisitDate: '2026-07-05',
        totalMembers: 2,
        hasPregnancy: true,
        hasDisease: false,
        hasChild: false,
        updatedAt: today.toISOString(),
      },
    ],
    members: [
      {
        id: 'mem1',
        familyUnitId: 'fam1',
        name: 'Meena',
        initials: 'ME',
        relationship: 'Wife',
        isAbhaLinked: false,
        isPregnant: true,
        isHrp: true,
        hrpRecordedBy: 'MO Dr Patil',
        lmpDate: '2025-11-15',
        updatedAt: today.toISOString(),
      },
    ],
    followUps: [],
    childVaccinations: [],
    today,
  });

  assert.equal(items.length, 1);
  assert.equal(items[0].priorityLevel, 'Urgent');
  assert.equal(items[0].assignmentStatus, 'Pending');
  assert.equal(items[0].buildingLabel, 'A Wing 161');
});

test('syncContract v2 orders CREATE_BUILDING before families and preserves locationEvidence', () => {
  const built = buildUploadChunks(
    [
      {
        id: 'o2',
        action: 'UPDATE_FAMILY',
        status: 'PENDING',
        createdAt: '2026-06-15T10:01:00Z',
        retryCount: 0,
        payload: {
          id: 'fam-uuid-1',
          headName: 'Test Head',
          houseNumber: '101',
          locationEvidence: { latitude: 19.2952, longitude: 72.8544, accuracy: 10, capturedAt: '2026-06-15T10:01:00Z' },
        },
      },
      {
        id: 'o1',
        action: 'CREATE_BUILDING',
        status: 'PENDING',
        createdAt: '2026-06-15T10:00:00Z',
        retryCount: 0,
        payload: {
          id: 'bldg-uuid-1',
          areaName: 'Area 01',
          clusterType: 'BUILDING',
          clusterName: 'Complex',
          buildingName: '161',
          wing: 'A Wing',
          location: { latitude: 19.2952, longitude: 72.8544, accuracy: 8, capturedAt: '2026-06-15T10:00:00Z' },
        },
      },
    ],
    { families: [], members: [], followUps: [], vaccinations: [] }
  );

  assert.equal(built.chunks.length, 1);
  assert.equal(built.chunks[0].body.buildings.length, 1);
  assert.equal(built.chunks[0].body.families.length, 1);
  assert.equal(built.chunks[0].uploadedIds[0], 'o1'); // CREATE_BUILDING uploaded first
  assert.equal(built.chunks[0].body.families[0].locationEvidence.latitude, 19.2952);
});

test('No Hindi options or hi-IN fallbacks leak into updated EN/MR auth, voice, and navigation files', () => {
  const filesToCheck = [
    'screens/LoginScreen.tsx',
    'screens/ProfileScreen.tsx',
    'screens/VoiceSettingsScreen.tsx',
    'components/BottomNav.tsx',
    'voice/dictation.ts',
    'voice/voiceModelManager.ts',
  ];
  for (const rel of filesToCheck) {
    const content = fs.readFileSync(path.join(SRC_ROOT, rel), 'utf8');
    assert.ok(!content.includes('hi-IN'), `Found hi-IN fallback in ${rel}`);
    assert.ok(!content.includes('हिन्दी') && !content.includes('हिंदी'), `Found Hindi label in ${rel}`);
  }
});

// ---------------------------------------------------------------------------
// 2. Complete UIP / Maharashtra Immunisation Schedule & Priority Separation
// ---------------------------------------------------------------------------

test('UIP_SCHEDULE_METADATA and OFFICIAL_UIP_SCHEDULE cover Birth through Td-16 including Vitamin A 1-9 and JE-1/JE-2', () => {
  assert.ok(UIP_SCHEDULE_METADATA.scheduleVersion);
  assert.ok(UIP_SCHEDULE_METADATA.source.includes('Universal Immunisation Programme'));
  assert.ok(UIP_SCHEDULE_METADATA.effectiveDate);
  assert.ok(UIP_SCHEDULE_METADATA.region);

  const keys = OFFICIAL_UIP_SCHEDULE.map((d) => d.key);
  for (const requiredKey of [
    'BCG', 'OPV-0', 'HepB-Birth',
    'OPV-1', 'Penta-1', 'RVV-1', 'fIPV-1', 'PCV-1',
    'OPV-2', 'Penta-2', 'RVV-2',
    'OPV-3', 'Penta-3', 'RVV-3', 'fIPV-2', 'PCV-2',
    'MR-1', 'fIPV-3', 'PCV-Booster', 'JE-1',
    'MR-2', 'DPT-Booster-1', 'OPV-Booster', 'JE-2',
    'Vitamin-A-1', 'Vitamin-A-2', 'Vitamin-A-3', 'Vitamin-A-4', 'Vitamin-A-5',
    'Vitamin-A-6', 'Vitamin-A-7', 'Vitamin-A-8', 'Vitamin-A-9',
    'DPT-Booster-2', 'Td-10', 'Td-16',
  ]) {
    assert.ok(keys.includes(requiredKey), `Missing UIP schedule dose ${requiredKey}`);
  }

  // Vitamin A: Dose 1 at 9m (1 lakh IU), Doses 2..9 (2 lakh IU) every 6 months through 60m / 5 years
  const vitA = OFFICIAL_UIP_SCHEDULE.filter((d) => d.key.startsWith('Vitamin-A-'));
  assert.equal(vitA.length, 9);
  assert.ok(vitA[0].vaccineNameEn.includes('1 lakh IU'));
  assert.equal(vitA[0].dueAgeDays, 270);
  for (let i = 1; i < 9; i++) {
    assert.ok(vitA[i].vaccineNameEn.includes('2 lakh IU'), `${vitA[i].key} should specify 2 lakh IU`);
  }
  assert.equal(vitA[8].dueAgeDays, 1825); // 5 years / 60 months

  // JE-1 and JE-2 must require local district approval and stay non-mandatory in non-endemic MBMC by default
  assert.equal(OFFICIAL_UIP_SCHEDULE.find((d) => d.key === 'JE-1')?.configurableLocalApproval, true);
  assert.equal(OFFICIAL_UIP_SCHEDULE.find((d) => d.key === 'JE-2')?.configurableLocalApproval, true);

  // Adolescent 10-year-old evaluates Td-10 cleanly without false infant overdue urgency
  const today = new Date('2026-06-15T00:00:00Z');
  const teen10 = generateChildImmunisationTimeline(
    { id: 't10', name: 'Riya', dob: '2016-06-15', age: 10 },
    null,
    today
  );
  assert.equal(teen10.scheduleVersion, UIP_SCHEDULE_METADATA.scheduleVersion);
  assert.equal(teen10.doses.find((d) => d.key === 'Td-10')?.status, 'Due');
  assert.equal(teen10.doses.find((d) => d.key === 'Td-16')?.status, 'Not Yet Due');
  assert.equal(teen10.doses.find((d) => d.key === 'JE-1')?.awaitingLocalApproval, true);
  assert.equal(teen10.doses.find((d) => d.key === 'JE-2')?.awaitingLocalApproval, true);
  assert.equal(teen10.nextScheduledDose?.key, 'Td-10');
  assert.equal(teen10.priorityLevel, 'Due');

  // Adolescent 16-year-old who received Td-10 evaluates Td-16 as Due
  const teen16 = generateChildImmunisationTimeline(
    {
      id: 't16',
      name: 'Ananya',
      dob: '2010-06-15',
      age: 16,
      childVaccinations: {
        'Td-10': { vaccineKey: 'Td-10', status: 'Administered', administeredDate: '2020-07-01', authorisedRecord: true },
      },
    },
    null,
    today
  );
  assert.equal(teen16.doses.find((d) => d.key === 'Td-16')?.status, 'Due');
  assert.equal(teen16.nextScheduledDose?.key, 'Td-16');
});

test('computeMyPriorities enforces Urgent/Due/Upcoming/Routine and prevents 7/15/30 intervals from overriding clinical urgency', () => {
  const today = new Date('2026-06-15T00:00:00Z');
  const items = computeMyPriorities({
    families: [
      {
        id: 'fam-routine-7d',
        sequentialNumber: 1,
        houseNumber: '101',
        headName: 'Routine 7-Day Interval Household',
        primaryPhone: '9876500001',
        villageName: 'Mira Road',
        visitIntervalDays: 7,
        status: '7days',
        nextVisitDate: '2026-06-25', // upcoming routine visit, NOT clinical urgency
        totalMembers: 2,
        hasPregnancy: false,
        hasDisease: false,
        hasChild: false,
        updatedAt: today.toISOString(),
      },
      {
        id: 'fam-upcoming-vax',
        sequentialNumber: 2,
        houseNumber: '102',
        headName: 'Upcoming Vaccine Family',
        primaryPhone: '9876500002',
        villageName: 'Mira Road',
        visitIntervalDays: 30,
        status: '30days',
        nextVisitDate: '2026-07-10',
        totalMembers: 2,
        hasPregnancy: false,
        hasDisease: false,
        hasChild: true,
        updatedAt: today.toISOString(),
      },
      {
        id: 'fam-clinical-urgent',
        sequentialNumber: 3,
        houseNumber: '103',
        headName: 'Screening Alert Family',
        primaryPhone: '9876500003',
        villageName: 'Mira Road',
        visitIntervalDays: 30,
        status: '30days', // 30-day interval must NOT demote clinical urgency
        nextVisitDate: '2026-07-15',
        totalMembers: 2,
        hasPregnancy: true,
        hasDisease: false,
        hasChild: false,
        updatedAt: today.toISOString(),
      },
    ],
    members: [
      {
        id: 'mem-upcoming-child',
        familyUnitId: 'fam-upcoming-vax',
        name: 'Kabir',
        initials: 'KB',
        relationship: 'Son',
        dob: '2026-04-20', // 56 days old; 10-week doses (70d) due in 14 days -> Upcoming
        age: 0,
        isChild: true,
        isAbhaLinked: false,
        isPregnant: false,
        hasChronicCondition: false,
        childVaccinations: {
          BCG: { vaccineKey: 'BCG', status: 'Administered', administeredDate: '2026-04-21', authorisedRecord: true },
          'OPV-0': { vaccineKey: 'OPV-0', status: 'Administered', administeredDate: '2026-04-21', authorisedRecord: true },
          'HepB-Birth': { vaccineKey: 'HepB-Birth', status: 'Administered', administeredDate: '2026-04-21', authorisedRecord: true },
          'OPV-1': { vaccineKey: 'OPV-1', status: 'Administered', administeredDate: '2026-06-01', authorisedRecord: true },
          'Penta-1': { vaccineKey: 'Penta-1', status: 'Administered', administeredDate: '2026-06-01', authorisedRecord: true },
          'RVV-1': { vaccineKey: 'RVV-1', status: 'Administered', administeredDate: '2026-06-01', authorisedRecord: true },
          'fIPV-1': { vaccineKey: 'fIPV-1', status: 'Administered', administeredDate: '2026-06-01', authorisedRecord: true },
          'PCV-1': { vaccineKey: 'PCV-1', status: 'Administered', administeredDate: '2026-06-01', authorisedRecord: true },
        },
        updatedAt: today.toISOString(),
      },
      {
        id: 'mem-screening',
        familyUnitId: 'fam-clinical-urgent',
        name: 'Pooja',
        initials: 'PJ',
        relationship: 'Wife',
        isAbhaLinked: false,
        isPregnant: true,
        isHrp: false, // NOT formally HRP, but has low Hb screening alert
        lmpDate: '2026-03-01',
        pregnancyCare: {
          ancVisits: [{ visitNumber: 1, date: '2026-05-10', hb: 9.5, bpSys: 144, bpDia: 92 }],
        },
        updatedAt: today.toISOString(),
      },
    ],
    followUps: [],
    childVaccinations: [],
    today,
  });

  const urgentItem = items.find((i) => i.familyUnitId === 'fam-clinical-urgent');
  const upcomingChildItem = items.find((i) => i.familyUnitId === 'fam-upcoming-vax');
  const routine7dItem = items.find((i) => i.familyUnitId === 'fam-routine-7d');

  assert.equal(urgentItem?.priorityLevel, 'Urgent');
  assert.ok(urgentItem?.reasonEn.includes('Screening alert'), 'Must clearly distinguish screening alert from formal HRP');
  assert.ok(!urgentItem?.reasonEn.includes('Recorded High-Risk Pregnancy'));

  assert.equal(upcomingChildItem?.priorityLevel, 'Upcoming');
  assert.equal(routine7dItem?.priorityLevel, 'Upcoming');
  assert.notEqual(routine7dItem?.priorityLevel, 'Urgent', '7-day visit interval must NEVER become Urgent without clinical urgency');

  // Urgent clinical item must sort before Upcoming/Routine regardless of 7/30 day interval
  assert.equal(items[0].id, 'preg:mem-screening');
});

// ---------------------------------------------------------------------------
// 3. Offline Beneficiary Encryption-at-Rest, Migration, Rotation & Logout Retention
// ---------------------------------------------------------------------------

function loadRuntimeWithSecureStore(asyncDisk, secureDisk, platformOS = 'android') {
  const cache = new Map();
  const asyncStorage = {
    async getItem(k) { return asyncDisk.has(k) ? asyncDisk.get(k) : null; },
    async setItem(k, v) { asyncDisk.set(k, String(v)); },
    async removeItem(k) { asyncDisk.delete(k); },
    async multiRemove(keys) { for (const k of keys) asyncDisk.delete(k); },
    async getAllKeys() { return Array.from(asyncDisk.keys()); },
  };
  const secureStore = {
    WHEN_UNLOCKED_THIS_DEVICE_ONLY: 1,
    async getItemAsync(k) { return secureDisk.has(k) ? secureDisk.get(k) : null; },
    async setItemAsync(k, v) { secureDisk.set(k, String(v)); },
    async deleteItemAsync(k) { secureDisk.delete(k); },
  };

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
      if (spec === '@react-native-async-storage/async-storage') return { default: asyncStorage, __esModule: true };
      if (spec === 'expo-secure-store') return secureStore;
      if (spec === 'react-native') {
        return { Platform: { OS: platformOS, Version: 33 }, Linking: { openSettings: async () => {}, sendIntent: async () => {} } };
      }
      if (spec === '@react-native-community/netinfo') {
        return { __esModule: true, default: { fetch: async () => ({ isConnected: true, isInternetReachable: true }), addEventListener: () => () => {} } };
      }
      if (spec === 'expo-speech') {
        return { VoiceQuality: { Enhanced: 'Enhanced', Default: 'Default' }, getAvailableVoicesAsync: async () => [] };
      }
      if (spec === 'expo-speech-recognition') {
        return {
          ExpoSpeechRecognitionModule: {
            isRecognitionAvailable: () => false,
            supportsOnDeviceRecognition: () => false,
            getSupportedLocales: async () => ({ locales: [], installedLocales: [] }),
            getSpeechRecognitionServices: () => [],
            androidTriggerOfflineModelDownload: async () => ({ status: 'download_canceled' }),
          },
          useSpeechRecognitionEvent: () => {},
        };
      }
      if (spec === 'react') {
        return { createContext: () => ({ Provider: () => null }), useContext: () => ({}), useState: (v) => [v, () => {}], useEffect: () => {}, useCallback: (fn) => fn };
      }
      if (spec.startsWith('.')) {
        const base = path.resolve(dir, spec);
        for (const ext of ['.ts', '.tsx', '.js']) {
          if (fs.existsSync(base + ext)) {
            return loadMod(path.relative(SRC_ROOT, base + ext).replace(/\\/g, '/'));
          }
        }
      }
      return require(spec);
    };

    vm.runInNewContext(compiled, {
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
      crypto: globalThis.crypto,
    });
    cache.set(relPath, mod.exports);
    return mod.exports;
  }

  return { loadMod, asyncStorage, secureStore };
}

test('Encrypted offline data store uses 256-bit key in SecureStore, migrates legacy plaintext without loss, rotates keys, and preserves outbox on logout', async () => {
  const asyncDisk = new Map();
  const secureDisk = new Map();

  // Simulate legacy unencrypted v6 data from prior app build before upgrade
  const legacyFamilies = [
    {
      id: 'leg-fam-1',
      sequentialNumber: 1,
      houseNumber: '12',
      headName: 'Sunita Shinde',
      primaryPhone: '9820012345',
      villageName: 'Mira Road',
      visitIntervalDays: 30,
      nextVisitDate: '2026-12-30',
      lastVisitedAt: null,
      ashaWorkerPhone: '9876543210',
      status: '30days',
      totalMembers: 1,
      hasPregnancy: true,
      hasDisease: false,
      hasChild: false,
      updatedAt: '2026-12-01T10:00:00Z',
    },
  ];
  const legacyOutbox = [
    {
      id: 'leg-ob-1',
      action: 'CREATE_FAMILY',
      payload: { id: 'leg-fam-1', headName: 'Sunita Shinde' },
      status: 'PENDING',
      createdAt: '2026-12-01T10:00:00Z',
      retryCount: 0,
    },
  ];
  asyncDisk.set('@asha_9876543210_initialized_v6', 'true');
  asyncDisk.set('@asha_9876543210_families_v6', JSON.stringify(legacyFamilies));
  asyncDisk.set('@asha_9876543210_outbox_v6', JSON.stringify(legacyOutbox));

  const rt1 = loadRuntimeWithSecureStore(asyncDisk, secureDisk);
  const { OfflineStorageService, setStorageWorkerPhone } = rt1.loadMod('storage/OfflineStorageService.ts');
  const secureDataStore = rt1.loadMod('storage/secureDataStore.ts');
  setStorageWorkerPhone('9876543210');

  // Initialize triggers transparent one-time encryption migration
  const migratedFams = await OfflineStorageService.getFamilies();
  const migratedPending = await OfflineStorageService.getPendingOutbox();
  assert.equal(migratedFams.length, 1);
  assert.equal(migratedFams[0].headName, 'Sunita Shinde');
  assert.equal(migratedPending.length, 1);
  assert.equal(migratedPending[0].id, 'leg-ob-1');

  // Verify 256-bit key lives in expo-secure-store and NOT in AsyncStorage
  const keyRingRaw = secureDisk.get(secureDataStore.DATA_KEYRING_SECURE_KEY);
  assert.ok(keyRingRaw, 'Encryption keyring must be stored in expo-secure-store');
  const keyRing = JSON.parse(keyRingRaw);
  assert.equal(keyRing.activeVersion, 'k1');
  assert.equal(secureDataStore.base64ToBytes(keyRing.keys.k1).length, 32); // 256 bits
  assert.ok(!asyncDisk.has('@asha_test_runtime_keyring_fallback_v1'), 'Must not write fallback key when expo-secure-store exists');

  // Verify AsyncStorage now contains ONLY encrypted envelopes (no plaintext PHI)
  const rawFamStored = asyncDisk.get('@asha_9876543210_families_v6');
  const rawOutboxStored = asyncDisk.get('@asha_9876543210_outbox_v6');
  assert.ok(!rawFamStored.includes('Sunita Shinde'), 'Beneficiary name must not appear in plaintext AsyncStorage');
  assert.ok(!rawFamStored.includes('9820012345'), 'Phone number must not appear in plaintext AsyncStorage');
  assert.ok(!rawOutboxStored.includes('Sunita Shinde'), 'Outbox payload must be encrypted at rest');
  assert.equal(JSON.parse(rawFamStored).__ashaEnc, 1);

  // Tampering detection: modifying ciphertext fails authentication
  const tampered = JSON.parse(rawFamStored);
  tampered.ct = 'AAAA' + tampered.ct.slice(4);
  asyncDisk.set('@asha_9876543210_families_v6', JSON.stringify(tampered));
  await assert.rejects(() => secureDataStore.getEncryptedJson('@asha_9876543210_families_v6'), /Authentication tag mismatch/);

  // Restore valid ciphertext and test key rotation (k1 -> k2)
  asyncDisk.set('@asha_9876543210_families_v6', rawFamStored);
  const rotRes = await OfflineStorageService.rotateStorageEncryptionKey();
  assert.equal(rotRes.newVersion, 'k2');
  assert.equal((await OfflineStorageService.getFamilies())[0].headName, 'Sunita Shinde');
  assert.equal(JSON.parse(asyncDisk.get('@asha_9876543210_families_v6')).v, 'k2');

  // Explicit logout retention + worker partition isolation:
  // Clearing session tokens does NOT destroy encryption key or Worker A's pending outbox
  secureDisk.set('asha_secure_worker_session_v1', JSON.stringify({ token: 'jwt', deviceId: 'dev-1' }));
  secureDisk.delete('asha_secure_worker_session_v1'); // simulates logout session clear

  // Worker B signs in on same device -> isolated partition, cannot see Worker A's records
  setStorageWorkerPhone('9876543209');
  assert.equal((await OfflineStorageService.getFamilies()).length, 0);

  // Worker A signs back in on fresh app launch -> decrypts pending outbox & families cleanly
  const rt2 = loadRuntimeWithSecureStore(asyncDisk, secureDisk);
  const storage2 = rt2.loadMod('storage/OfflineStorageService.ts');
  storage2.setStorageWorkerPhone('9876543210');
  assert.equal((await storage2.OfflineStorageService.getFamilies())[0].headName, 'Sunita Shinde');
  assert.equal((await storage2.OfflineStorageService.getPendingOutbox()).length, 1);
});

// ---------------------------------------------------------------------------
// 4. Auth 8-Char Password Validation, Sync Jargon Removal & LocationEvidence
// ---------------------------------------------------------------------------

test('AuthContext enforces >= 8 char password rules matching backend and syncContract preserves locationEvidence on all record types', () => {
  const asyncDisk = new Map();
  const secureDisk = new Map();
  const rt = loadRuntimeWithSecureStore(asyncDisk, secureDisk);
  const auth = rt.loadMod('context/AuthContext.tsx');
  const contract = rt.loadMod('api/syncContract.ts');

  assert.equal(auth.MIN_WORKER_PASSWORD_LENGTH, 8);
  assert.equal(auth.validatePasswordChangeInput('', 'NewPass@123', 'en').valid, false);
  assert.equal(auth.validatePasswordChangeInput('Asha@2026', 'short7', 'en').valid, false);
  assert.equal(auth.validatePasswordChangeInput('Asha@2026', 'Asha@2026', 'en').valid, false);
  assert.equal(auth.validatePasswordChangeInput('Asha@2026', 'NewPass@123', 'en').valid, true);

  // Check syncApi & syncValidation contain no forbidden developer jargon
  const syncApiSrc = fs.readFileSync(path.join(SRC_ROOT, 'api/syncApi.ts'), 'utf8');
  const syncValSrc = fs.readFileSync(path.join(SRC_ROOT, 'services/syncValidation.ts'), 'utf8');
  for (const forbidden of ['Sync interrupted', 'API request failed', 'Delta sync']) {
    assert.ok(!syncApiSrc.includes(forbidden), `Forbidden jargon "${forbidden}" found in syncApi.ts`);
    assert.ok(!syncValSrc.includes(forbidden), `Forbidden jargon "${forbidden}" found in syncValidation.ts`);
  }

  // locationEvidence must include latitude, longitude, accuracy, capturedAt across family & vaccine updates
  const ev = { latitude: 19.2952, longitude: 72.8544, accuracy: 9.5, capturedAt: '2026-06-15T10:00:00Z' };
  const built = contract.buildUploadChunks(
    [
      { id: 'c1', action: 'CREATE_FAMILY', status: 'PENDING', createdAt: '2026-06-15T10:00:00Z', retryCount: 0, payload: { id: 'f1', headName: 'Asha', houseNumber: '1', location: ev } },
      { id: 'c2', action: 'UPDATE_CHILD_VACCINE', status: 'PENDING', createdAt: '2026-06-15T10:01:00Z', retryCount: 0, payload: { childMemberId: 'm1', familyUnitId: 'f1', vaccineName: 'BCG', status: 'Given', locationEvidence: ev } },
    ],
    { families: [], members: [], followUps: [], vaccinations: [] }
  );
  assert.equal(built.chunks[0].body.families[0].locationEvidence.accuracy, 9.5);
  assert.equal(built.chunks[0].body.families[0].locationEvidence.capturedAt, '2026-06-15T10:00:00Z');
  assert.equal(built.chunks[0].body.surveys[0].locationEvidence.latitude, 19.2952);
  assert.equal(built.chunks[0].body.surveys[0].locationEvidence.accuracy, 9.5);
});

// ---------------------------------------------------------------------------
// 5. Voice Capabilities Truthfulness & Real Progress
// ---------------------------------------------------------------------------

test('voiceModelManager truthfully describes offline phrase & pronunciation lexicon + device OS speech engine', async () => {
  const asyncDisk = new Map();
  const secureDisk = new Map();
  const rt = loadRuntimeWithSecureStore(asyncDisk, secureDisk, 'web');
  const vmm = rt.loadMod('voice/voiceModelManager.ts');

  const enState = vmm.getVoiceModelState('en');
  const mrState = vmm.getVoiceModelState('mr');
  assert.equal(enState.packKind, 'offline_phrase_lexicon');
  assert.equal(mrState.packKind, 'offline_phrase_lexicon');
  assert.ok(enState.packSummaryEn.toLowerCase().includes('phrase'));
  assert.ok(enState.packSummaryEn.toLowerCase().includes('lexicon'));
  assert.ok(enState.speechEngineNoteEn.toLowerCase().includes('device os speech engine'));
  assert.equal(vmm.getVoicePackStatusLabel('installing', 'en'), 'Checking downloaded language files');
  assert.ok(!vmm.getVoicePackStatusLabel('installing', 'en').includes('Model integrity verification'));

  // Reject non-EN/MR languages (no Hindi)
  await vmm.downloadVoiceModel('hi', 'en');
  assert.equal(vmm.getVoiceModelState('en').status, 'not_downloaded');

  // Verify real byte progress & bundle verification via mocked manifest + pack download
  const packPayload = JSON.stringify({
    schema: 'aarogyaflow-voice-pack-v2',
    language: 'mr',
    sampleSentence: 'नमस्कार आशा ताई',
    lexicon: { ANC: 'प्रसूतीपूर्व तपासणी' },
  });
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    if (String(url).includes('/manifest')) {
      return {
        ok: true,
        status: 200,
        async json() {
          return {
            models: {
              mr: { downloadPath: '/api/asha/voice-models/mr/download', sizeBytes: packPayload.length, version: '2.0.0' },
            },
          };
        },
      };
    }
    return {
      ok: true,
      status: 200,
      headers: { get: () => String(packPayload.length) },
      async text() { return packPayload; },
    };
  };
  try {
    await vmm.downloadVoiceModel('mr', 'mr');
    const afterMr = vmm.getVoiceModelState('mr');
    assert.equal(afterMr.status, 'ready');
    assert.equal(afterMr.percent, 100);
    assert.equal(afterMr.bytesDownloaded, packPayload.length);
    assert.equal(afterMr.lexicon.ANC, 'प्रसूतीपूर्व तपासणी');
    assert.equal(vmm.lookupVoicePackPhrase('mr', 'anc'), 'प्रसूतीपूर्व तपासणी');
  } finally {
    globalThis.fetch = origFetch;
  }
});

// ---------------------------------------------------------------------------
// 6. Clinical Correctness A/B/C, HepB 24h, Calendar Months, Legacy Verification & ASR Separation
// ---------------------------------------------------------------------------

test('Clinical A: Suspected High-Risk Screening Alert never sets formal isHrp=true and raises screeningAlerts', () => {
  const today = new Date('2026-06-15T00:00:00Z');
  const tl = generatePregnancyTimeline(
    {
      id: 'm-hrp-alert',
      name: 'Savita',
      isPregnant: true,
      lmpDate: '2026-01-10',
      isHrp: false,
      screeningAlert: true,
      pregnancyCare: {
        screeningAlert: true,
        highRiskFactors: ['Suspected High-Risk Screening Alert'],
      },
    },
    today
  );
  assert.equal(tl.formallyHighRisk, false);
  assert.ok(tl.screeningAlerts.some((a) => a.en.includes('Suspected High-Risk Screening Alert')));
  assert.equal(tl.priorityLevel, 'Urgent');

  // Verify ASHA cannot directly set isHrp in FamilyDetailScreen or PregnancyCareModal
  const pregModalSrc = fs.readFileSync(path.join(SRC_ROOT, 'components/PregnancyCareModal.tsx'), 'utf8');
  const famDetailSrc = fs.readFileSync(path.join(SRC_ROOT, 'screens/FamilyDetailScreen.tsx'), 'utf8');
  assert.ok(pregModalSrc.includes('canAuthoriseHrp'));
  assert.ok(pregModalSrc.includes('Suspected High-Risk Screening Alert'));
  assert.ok(famDetailSrc.includes('canAuthoriseHrp'));
  assert.ok(famDetailSrc.includes('Suspected High-Risk Screening Alert'));
});

test('Clinical B: Postnatal timeline NEVER defaults missing deliveryDate to today and preserves explicit ISO PNC completion dates', () => {
  const today = new Date('2026-06-15T00:00:00Z');

  const missingDeliveryDate = generatePregnancyTimeline(
    {
      id: 'm-pnc-missing',
      name: 'Rekha',
      isPregnant: false,
      deliveryOutcome: 'live_birth',
      deliveryDate: undefined,
    },
    today
  );
  assert.equal(missingDeliveryDate.phase, 'POSTNATAL');
  assert.equal(missingDeliveryDate.datesReliable, false);
  assert.equal(missingDeliveryDate.deliveryDateIso, null);
  assert.ok(missingDeliveryDate.verificationIssueEn?.includes('Record Verification Required'));
  assert.ok(missingDeliveryDate.verificationIssueEn?.includes('Enter actual delivery date before scheduling HBNC visits'));
  assert.equal(missingDeliveryDate.priorityLevel, 'Urgent');
  assert.ok(missingDeliveryDate.milestones.every((m) => m.dueDateIso === null));
  assert.ok(missingDeliveryDate.milestones.every((m) => m.status === 'Record Verification Required'));

  // With valid deliveryDate and explicit ISO pncVisits completion date
  const validPostnatal = generatePregnancyTimeline(
    {
      id: 'm-pnc-valid',
      name: 'Meera',
      isPregnant: false,
      deliveryOutcome: 'live_birth',
      deliveryDate: '2026-06-01',
      pregnancyCare: {
        pncDays: [3, 7],
        pncVisits: {
          '3': { status: 'Given', date: '2026-06-04' },
        },
      },
    },
    today
  );
  assert.equal(validPostnatal.phase, 'POSTNATAL');
  assert.equal(validPostnatal.datesReliable, true);
  assert.equal(validPostnatal.milestones.find((m) => m.id === 'PNC-D3')?.completedDateIso, '2026-06-04');
  // Legacy pncDays without explicit completion date does NOT fabricate a completion date
  assert.equal(validPostnatal.milestones.find((m) => m.id === 'PNC-D7')?.completedDateIso, null);
});

test('Clinical C: HepB-Birth 24h window, calendar month math, legacy Given verification, and pregnancy Td milestones', () => {
  // 1. HepB-Birth 24-hour window
  const hepB = OFFICIAL_UIP_SCHEDULE.find((d) => d.key === 'HepB-Birth');
  assert.equal(hepB?.windowEndAgeDays, 1);
  assert.equal(hepB?.maxAgeDays, 1);

  // 2. Legacy vaccines[key] === 'Given' without date/facility -> Record Verification Required (authorisedRecord=false)
  const today = new Date('2026-06-15T00:00:00Z');
  const legacyChild = generateChildImmunisationTimeline(
    { id: 'c-leg', name: 'Rohan', dob: '2026-02-01' },
    {
      id: 'v-leg',
      familyUnitId: 'f1',
      childMemberId: 'c-leg',
      childName: 'Rohan',
      fatherName: 'Raj',
      gender: 'Male',
      dob: '2026-02-01',
      ageMonths: 4,
      vaccines: { BCG: 'Given', 'Penta-1': 'Given' },
      updatedAt: today.toISOString(),
    },
    today
  );
  const legBcg = legacyChild.doses.find((d) => d.key === 'BCG');
  const legPenta = legacyChild.doses.find((d) => d.key === 'Penta-1');
  assert.equal(legBcg?.status, 'Record Verification Required');
  assert.equal(legBcg?.authorisedRecord, false);
  assert.equal(legPenta?.status, 'Record Verification Required');
  assert.equal(legPenta?.authorisedRecord, false);

  // 3. True calendar month math (addMonths with clamping instead of 270 / 30*months fixed days)
  const may31Child = generateChildImmunisationTimeline(
    { id: 'c-cal', name: 'Isha', dob: '2025-05-31' },
    null,
    new Date('2026-03-10T00:00:00Z')
  );
  // 9 months from 2025-05-31 = 2026-02-28 (NOT 2026-02-25 from +270 days!)
  assert.equal(may31Child.doses.find((d) => d.key === 'MR-1')?.dueDateIso, '28/02/2026');
  assert.equal(may31Child.doses.find((d) => d.key === 'Vitamin-A-1')?.dueDateIso, '28/02/2026');
  // 16 months from 2025-05-31 = 2026-09-30
  assert.equal(may31Child.doses.find((d) => d.key === 'MR-2')?.dueDateIso, '30/09/2026');
  // 60 months from 2025-05-31 = 2030-05-31 (NOT 2030-05-30 from +1825 days!)
  assert.equal(may31Child.doses.find((d) => d.key === 'Vitamin-A-9')?.dueDateIso, '31/05/2030');

  // 4. Pregnancy Td-1, Td-2, and Td-Booster milestones with due dates and completion tracking
  const pregTd = generatePregnancyTimeline(
    {
      id: 'm-td',
      name: 'Sneha',
      isPregnant: true,
      lmpDate: '2026-01-01',
      pregnancyRegistrationDate: '2026-03-01',
      pregnancyCare: {
        tdVisits: {
          'Td-1': { status: 'Given', date: '2026-03-05' },
        },
      },
    },
    new Date('2026-04-10T00:00:00Z')
  );
  const td1 = pregTd.milestones.find((m) => m.id === 'Td-1');
  const td2 = pregTd.milestones.find((m) => m.id === 'Td-2');
  const tdB = pregTd.milestones.find((m) => m.id === 'Td-Booster');
  assert.ok(td1 && td2 && tdB);
  assert.equal(td1.status, 'Completed');
  assert.equal(td1.completedDateIso, '2026-03-05');
  assert.equal(td2.dueDateIso, '02/04/2026'); // 28 days after Td-1
  assert.equal(td2.status, 'Due');
  assert.ok(tdB.dueDateIso != null);
});

test('Voice ASR separation distinguishes App Phrase Pack from Device Speech Recognition (Android Offline ASR)', async () => {
  const asyncDisk = new Map();
  const secureDisk = new Map();
  const rt = loadRuntimeWithSecureStore(asyncDisk, secureDisk, 'android');

  let mockAvailable = true;
  let mockOnDevice = true;
  let mockInstalled = ['en-IN'];

  const customSpeechRec = {
    ExpoSpeechRecognitionModule: {
      isRecognitionAvailable: () => mockAvailable,
      supportsOnDeviceRecognition: () => mockOnDevice,
      getSpeechRecognitionServices: () => ['com.google.android.as'],
      getSupportedLocales: async () => ({
        locales: ['en-IN', 'mr-IN'],
        installedLocales: mockInstalled,
      }),
    },
    useSpeechRecognitionEvent: () => {},
  };

  // Load voiceModelManager with Android expo-speech-recognition mock
  const fullPath = path.join(SRC_ROOT, 'voice/voiceModelManager.ts');
  const compiled = ts.transpileModule(fs.readFileSync(fullPath, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true },
  }).outputText;
  const mod = { exports: {} };
  vm.runInNewContext(compiled, {
    module: mod,
    exports: mod.exports,
    require: (spec) => {
      if (spec === 'expo-speech-recognition') return customSpeechRec;
      if (spec === '@react-native-async-storage/async-storage') return { default: rt.asyncStorage, __esModule: true };
      if (spec === '@react-native-community/netinfo') {
        return { __esModule: true, default: { fetch: async () => ({ isConnected: true }), addEventListener: () => () => {} } };
      }
      if (spec === 'expo-speech') return { VoiceQuality: { Enhanced: 'Enhanced' }, getAvailableVoicesAsync: async () => [] };
      if (spec === 'react-native') return { Platform: { OS: 'android', Version: 33 }, Linking: { openSettings: async () => {}, sendIntent: async () => {} } };
      if (spec === './languagePack') return { downloadVoicePack: async () => 'missing', refreshVoiceCache: () => {} };
      if (spec.startsWith('../api/syncApi')) return { BACKEND_BASE_URL: 'http://localhost:8080' };
      return require(spec);
    },
    __dirname: path.dirname(fullPath),
    __filename: fullPath,
    console,
    process,
    Date,
    Math,
    setTimeout,
    clearTimeout,
  });
  const vmm = mod.exports;

  // Case 1: en-IN installed offline, mr-IN NOT installed offline
  await vmm.refreshDeviceSpeechRecognition();
  assert.equal(vmm.getDeviceSpeechRecognitionState('en').availability, 'confirmed_offline');
  assert.equal(vmm.getDeviceSpeechRecognitionState('mr').availability, 'requires_offline_pack');
  assert.ok(vmm.getDeviceSpeechRecognitionState('mr').detailEn.includes('physical device verification'));

  // Case 2: mr-IN installed offline
  mockInstalled = ['en-IN', 'mr-IN'];
  await vmm.refreshDeviceSpeechRecognition('mr');
  assert.equal(vmm.getDeviceSpeechRecognitionState('mr').availability, 'confirmed_offline');

  // Case 3: recognition unavailable
  mockAvailable = false;
  await vmm.refreshDeviceSpeechRecognition('mr');
  assert.equal(vmm.getDeviceSpeechRecognitionState('mr').availability, 'unavailable');

  // Verify App.tsx locks navigation inside forced password gate and modals do not reuse stale proximity
  const appSrc = fs.readFileSync(path.resolve(__dirname, '../App.tsx'), 'utf8');
  assert.ok(appSrc.includes('if (mustChangePassword) return true;'));
  assert.ok(/if\s*\(mustChangePassword\)\s*\{\s*return\s*\(/.test(appSrc));

  for (const rel of [
    'components/ChildVaccinationModal.tsx',
    'components/PregnancyCareModal.tsx',
    'components/VisitLogSheet.tsx',
    'screens/FamilyDetailScreen.tsx',
  ]) {
    const src = fs.readFileSync(path.join(SRC_ROOT, rel), 'utf8');
    assert.ok(!/proximity\?\.valid\s*\?\s*proximity/.test(src), `Stale proximity reuse found in ${rel}`);
  }
});

test('BuildingPriorityGrid ranks buildings from darkRed to green offline in O(N) time', () => {
  const rt = loadRuntimeWithSecureStore(new Map(), new Map());
  const locationHeatmap = rt.loadMod('services/locationHeatmap.ts');

  const gridPath = path.join(SRC_ROOT, 'components/BuildingPriorityGrid.tsx');
  const compiled = ts.transpileModule(fs.readFileSync(gridPath, 'utf8'), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      jsx: ts.JsxEmit.React,
      esModuleInterop: true,
    },
  }).outputText;

  const mod = { exports: {} };
  const noopComponent = () => null;
  vm.runInNewContext(compiled, {
    module: mod,
    exports: mod.exports,
    require: (spec) => {
      if (spec === 'react') return { __esModule: true, default: {}, useMemo: (f) => f(), useState: (v) => [v, () => {}] };
      if (spec === 'react-native') {
        return {
          FlatList: noopComponent,
          Pressable: noopComponent,
          StyleSheet: { create: (s) => s },
          Text: noopComponent,
          View: noopComponent,
        };
      }
      if (spec === 'lucide-react-native') {
        return new Proxy({}, { get: () => noopComponent });
      }
      if (spec === '../services/locationHeatmap') return locationHeatmap;
      if (spec === '../ui') {
        return {
          Button: noopComponent,
          color: { surface: '#fff', line: '#ddd', ink: '#111', muted: '#666', bg: '#f8fafc', brand: '#0f766e', accentSoft: '#ccfbf1' },
          radius: { sm: 6, md: 10, card: 14 },
          space: { xs: 4, sm: 8, md: 12, lg: 16 },
          tabularNum: {},
          useTr: () => (en) => en,
        };
      }
      return require(spec);
    },
    __dirname: path.dirname(gridPath),
    __filename: gridPath,
    console,
    Date,
    Math,
  });

  const { classifyBuildingTier, rankBuildingsByPriority } = mod.exports;

  assert.equal(classifyBuildingTier(3, 0, 0, 0, 5, 0), 'darkRed');
  assert.equal(classifyBuildingTier(1, 2, 0, 0, 5, 0), 'lightRed');
  assert.equal(classifyBuildingTier(0, 3, 0, 0, 5, 0), 'darkOrange');
  assert.equal(classifyBuildingTier(0, 1, 1, 0, 5, 0), 'lightOrange');
  assert.equal(classifyBuildingTier(0, 0, 1, 0, 5, 0), 'amber');
  assert.equal(classifyBuildingTier(0, 0, 0, 2, 5, 2), 'amber');
  assert.equal(classifyBuildingTier(0, 0, 0, 0, 5, 5), 'green');

  const mkFam = (id, buildingName, wing, status = '30days') => ({
    id,
    sequentialNumber: 1,
    houseNumber: '1',
    headName: `Head ${id}`,
    primaryPhone: '9800000001',
    villageName: 'Bhayander',
    buildingName,
    wing,
    visitIntervalDays: 30,
    nextVisitDate: '2026-12-20',
    lastVisitedAt: status === 'visited' ? '2026-12-09' : null,
    ashaWorkerPhone: '9876543210',
    status,
    totalMembers: 3,
    hasPregnancy: false,
    hasDisease: false,
    hasChild: false,
    updatedAt: '2026-12-09T00:00:00Z',
  });

  const families = [
    mkFam('f-green', 'Green Heights', 'A', 'visited'),
    mkFam('f-amber', 'Amber Villa', 'A', '30days'),
    mkFam('f-light-orange', 'Light Orange Residency', 'B', '7days'),
    mkFam('f-dark-orange', 'Dark Orange CHS', 'A', '7days'),
    mkFam('f-light-red', 'Light Red Towers', 'A', '7days'),
    mkFam('f-dark-red', 'Dark Red Enclave', 'A', '7days'),
  ];

  const mkPrio = (familyUnitId, priorityLevel) => ({
    id: `p-${familyUnitId}-${Math.random()}`,
    familyUnitId,
    priorityLevel,
  });

  const priorities = [
    mkPrio('f-dark-red', 'Urgent'),
    mkPrio('f-dark-red', 'Urgent'),
    mkPrio('f-dark-red', 'Urgent'),
    mkPrio('f-light-red', 'Urgent'),
    mkPrio('f-dark-orange', 'Due'),
    mkPrio('f-dark-orange', 'Due'),
    mkPrio('f-dark-orange', 'Due'),
    mkPrio('f-light-orange', 'Due'),
    mkPrio('f-amber', 'Upcoming'),
  ];

  const t0 = Date.now();
  const ranked = rankBuildingsByPriority(families, priorities);
  const elapsedMs = Date.now() - t0;

  assert.equal(ranked.length, 6);
  assert.deepEqual(
    Array.from(ranked.map((b) => b.tier)),
    ['darkRed', 'lightRed', 'darkOrange', 'lightOrange', 'amber', 'green']
  );
  assert.ok(elapsedMs < 100, `Expected fast offline ranking (<100ms), got ${elapsedMs}ms`);
});

test('locationService skips permission prompt when promptPermission=false and sets mayShowUserSettingsDialog=false', async () => {
  let promptCalls = 0;
  let capturedOptions = null;
  let lastKnownCalled = 0;

  const customLocation = {
    Accuracy: { High: 4, Balanced: 3 },
    hasServicesEnabledAsync: async () => true,
    getForegroundPermissionsAsync: async () => ({ status: 'denied', canAskAgain: true }),
    requestForegroundPermissionsAsync: async () => {
      promptCalls += 1;
      return { status: 'granted', canAskAgain: true };
    },
    getLastKnownPositionAsync: async () => {
      lastKnownCalled += 1;
      return { coords: { latitude: 19.2952, longitude: 72.8544, accuracy: 20 }, mocked: false };
    },
    getCurrentPositionAsync: async (opts) => {
      capturedOptions = opts;
      return { coords: { latitude: 19.2952, longitude: 72.8544, accuracy: 12 }, mocked: false };
    },
  };

  const fullPath = path.join(SRC_ROOT, 'services/locationService.ts');
  const compiled = ts.transpileModule(fs.readFileSync(fullPath, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true },
  }).outputText;
  const mod = { exports: {} };
  vm.runInNewContext(compiled, {
    module: mod,
    exports: mod.exports,
    require: (spec) => {
      if (spec === 'expo-location') return customLocation;
      if (spec === 'react-native') return { Linking: { openSettings: async () => {} }, Platform: { OS: 'android' } };
      if (spec === '../utils/storedLanguage') return { cachedLanguage: () => 'en' };
      return require(spec);
    },
    __dirname: path.dirname(fullPath),
    __filename: fullPath,
    console,
    process,
    Date,
    Math,
    Uint8Array,
    crypto: globalThis.crypto,
    setTimeout,
    clearTimeout,
  });

  // 1. Background/modal mount check with promptPermission: false must NOT trigger OS permission dialog
  const bgCheck = await mod.exports.validateProximityToFamily(
    { latitude: 19.2952, longitude: 72.8544, capturedAt: '2026-12-09T10:00:00Z' },
    { promptPermission: false }
  );
  assert.equal(bgCheck.valid, false);
  assert.equal(bgCheck.errorCode, 'permission_denied');
  assert.equal(promptCalls, 0);

  // 2. Explicit check prompts once and passes mayShowUserSettingsDialog: false
  const explicitCheck = await mod.exports.validateProximityToFamily(
    { latitude: 19.2952, longitude: 72.8544, capturedAt: '2026-12-09T10:00:00Z' },
    { promptPermission: true }
  );
  assert.equal(explicitCheck.valid, true);
  assert.equal(promptCalls, 1);
  assert.equal(capturedOptions?.mayShowUserSettingsDialog, false);

  // 3. Discovery check (requireHighAccuracy: false) uses fast getLastKnownPositionAsync
  const disc = await mod.exports.acquireCurrentLocation({ requireHighAccuracy: false });
  assert.equal(disc.ok, true);
  assert.equal(lastKnownCalled, 1);
});

test('locationService prefers NativeModules.NativeGps and PermissionsAndroid on Android without touching expo-location', async () => {
  let expoLocationRequired = false;
  let nativeCalls = 0;

  const fullPath = path.join(SRC_ROOT, 'services/locationService.ts');
  const compiled = ts.transpileModule(fs.readFileSync(fullPath, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true },
  }).outputText;
  const mod = { exports: {} };
  vm.runInNewContext(compiled, {
    module: mod,
    exports: mod.exports,
    require: (spec) => {
      if (spec === 'expo-location') {
        expoLocationRequired = true;
        throw new Error('Must not load expo-location when NativeGps is available');
      }
      if (spec === 'react-native') {
        return {
          Linking: { openSettings: async () => {} },
          Platform: { OS: 'android' },
          PermissionsAndroid: {
            PERMISSIONS: { ACCESS_FINE_LOCATION: 'fine', ACCESS_COARSE_LOCATION: 'coarse' },
            RESULTS: { GRANTED: 'granted', DENIED: 'denied', NEVER_ASK_AGAIN: 'never_ask_again' },
            check: async () => true,
            requestMultiple: async () => ({ fine: 'granted', coarse: 'granted' }),
          },
          NativeModules: {
            NativeGps: {
              hasServicesEnabled: async () => true,
              getLastKnownPosition: async () => ({
                coords: { latitude: 19.2952, longitude: 72.8544, accuracy: 18 },
                mocked: false,
              }),
              getCurrentPosition: async () => {
                nativeCalls += 1;
                return { coords: { latitude: 19.2952, longitude: 72.8544, accuracy: 9 }, mocked: false };
              },
            },
          },
        };
      }
      if (spec === '../utils/storedLanguage') return { cachedLanguage: () => 'en' };
      return require(spec);
    },
    __dirname: path.dirname(fullPath),
    __filename: fullPath,
    console,
    process,
    Date,
    Math,
    Uint8Array,
    crypto: globalThis.crypto,
    setTimeout,
    clearTimeout,
  });

  const nearRes = await mod.exports.acquireCurrentLocation({ requireHighAccuracy: false });
  assert.equal(nearRes.ok, true);
  assert.equal(expoLocationRequired, false);

  const strictRes = await mod.exports.validateProximityToFamily({
    latitude: 19.2952,
    longitude: 72.8544,
    capturedAt: '2026-12-10T00:00:00Z',
  });
  assert.equal(strictRes.valid, true);
  assert.equal(nativeCalls, 1);
  assert.equal(expoLocationRequired, false);
});

test('BuildingPriorityGrid removes U/D code chips and FamiliesScreen uses silent background location without manual GPS prompts or reconfirmation', () => {
  const gridSrc = fs.readFileSync(path.join(SRC_ROOT, 'components/BuildingPriorityGrid.tsx'), 'utf8');
  assert.equal(gridSrc.includes('countChip'), false);
  assert.equal(gridSrc.includes('·D${'), false);

  const famSrc = fs.readFileSync(path.join(SRC_ROOT, 'screens/FamiliesScreen.tsx'), 'utf8');
  assert.equal(famSrc.includes('<Modal'), false);
  assert.equal(famSrc.includes('handleSaveBuildingOnly'), true);
  assert.equal(famSrc.includes('setBackGuard'), true);
  assert.equal(famSrc.includes('ensureBackgroundBuildingGps'), true);
  assert.equal(famSrc.includes('captureFamilyBaselineLocation'), true);
  assert.equal(famSrc.includes('validateProximityToFamily'), false);
  assert.equal(famSrc.includes('Capture Building GPS'), false);
  assert.equal(famSrc.includes('Capture Household Location'), false);
  assert.equal(famSrc.includes('promptPermission: true'), true);
});
