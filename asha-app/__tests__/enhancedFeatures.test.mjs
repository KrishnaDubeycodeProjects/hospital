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

test('Haversine distance and 50m family validation work accurately', async () => {
  assert.equal(FAMILY_EDIT_RADIUS_METERS, 50);
  assert.equal(NEARBY_DISCOVERY_RADIUS_METERS, 500);

  // Same point => 0m
  assert.equal(Math.round(haversineMeters(19.2952, 72.8544, 19.2952, 72.8544)), 0);

  // ~0.001 deg latitude is ~111m (outside 50m, inside 500m)
  const dist111 = haversineMeters(19.2952, 72.8544, 19.2962, 72.8544);
  assert.ok(dist111 > 100 && dist111 < 120, `Expected ~111m, got ${dist111}`);

  // Within 50m using mocked point (19.2952, 72.8544)
  const nearRes = await validateProximityToFamily({
    latitude: 19.29525,
    longitude: 72.85445,
    capturedAt: new Date().toISOString(),
  });
  assert.equal(nearRes.valid, true);
  assert.ok((nearRes.distanceMeters || 0) < 15);

  // Outside 50m => blocked
  const farRes = await validateProximityToFamily({
    latitude: 19.297,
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
  assert.equal(activePreg.requiredMilestonesCount, 4);
  assert.equal(activePreg.completedMilestonesCount, 1);
  assert.equal(activePreg.pendingMilestonesCount, 3);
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
