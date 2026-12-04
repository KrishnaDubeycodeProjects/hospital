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

function loadTsModule(relPath) {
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
  const dir = path.dirname(fullPath);
  const localRequire = (spec) => {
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
  return mod.exports;
}

const taskDedup = loadTsModule('src/services/taskDeduplication.ts');
const syncContract = loadTsModule('src/api/syncContract.ts');

test('deduplicateTasks collapses duplicates by patientId + canonical taskType cleanly', () => {
  const deduped = taskDedup.deduplicateTasks([
    { id: 'fu-1', patientId: 'm-1', taskType: 'ANC Follow-Up', isCompleted: false, rank: 20 },
    { id: 'pw-1', patientId: 'm-1', taskType: 'Pregnancy ANC Check', isCompleted: false, rank: 1 },
    { id: 'vx-1', patientId: 'm-2', taskType: 'Child Vaccine', isCompleted: false, rank: 30 },
    { id: 'fu-done', patientId: 'm-1', taskType: 'anc', isCompleted: true, rank: 0 },
  ]);
  assert.equal(deduped.length, 2);
  assert.equal(deduped[0].id, 'pw-1');
  assert.equal(deduped[1].id, 'vx-1');
});

test('buildAllottedBuildings counts ONLY Completed logs toward completion & badge reduction', () => {
  const today = '2026-12-04';
  const families = [
    { id: 'f1', sequentialNumber: 1, houseNumber: '101', headName: 'Patil', buildingName: 'Sai Residency', wing: 'A', floor: '1', flatUnitNumber: '101', totalMembers: 3, hasPregnancy: true, hasDisease: false, hasChild: false },
    { id: 'f2', sequentialNumber: 2, houseNumber: '102', headName: 'Joshi', buildingName: 'Sai Residency', wing: 'A', floor: '1', flatUnitNumber: '102', totalMembers: 2, hasPregnancy: false, hasDisease: true, hasChild: false },
    { id: 'f3', sequentialNumber: 3, houseNumber: '201', headName: 'Kale', buildingName: 'Lotus Tower', wing: 'B', floor: '2', flatUnitNumber: '201', totalMembers: 4, hasPregnancy: false, hasDisease: false, hasChild: true },
  ];
  const broadcasts = [
    { id: 10, title: 'Dengue Drive', message: 'Check flats', startDate: '2026-12-01', endDate: '2026-12-10', targetBuildings: ['Sai Residency'] },
  ];
  const visitLogsLockedOnly = [
    { id: 'v1', familyUnitId: 'f1', buildingName: 'Sai Residency', flatUnitNumber: '101', startTime: `${today}T09:00:00Z`, endTime: `${today}T09:05:00Z`, durationMins: 5, visitStatus: 'House Locked', visitDate: today },
    { id: 'v2', familyUnitId: 'f2', buildingName: 'Sai Residency', flatUnitNumber: '102', startTime: `${today}T09:10:00Z`, endTime: `${today}T09:12:00Z`, durationMins: 2, visitStatus: 'Not Available', visitDate: today },
  ];

  const b1 = taskDedup.buildAllottedBuildings(families, [], visitLogsLockedOnly, broadcasts, today);
  const sai1 = b1.find((b) => b.buildingName === 'Sai Residency');
  assert.equal(sai1.isAllottedToday, true);
  assert.equal(sai1.totalFlats, 2);
  assert.equal(sai1.completedTodayFlats, 0);
  assert.equal(
    taskDedup.countRemainingAssignedToday({ families, members: [], followUps: [], visitLogs: visitLogsLockedOnly, broadcasts, todayDate: today }),
    2
  );

  // Adding a Completed log for f1 increments completedTodayFlats to 1 and reduces badge count to 1
  const withCompleted = [
    ...visitLogsLockedOnly,
    { id: 'v3', familyUnitId: 'f1', buildingName: 'Sai Residency', flatUnitNumber: '101', startTime: `${today}T10:00:00Z`, endTime: `${today}T10:15:00Z`, durationMins: 15, visitStatus: 'Completed', visitDate: today },
  ];
  const b2 = taskDedup.buildAllottedBuildings(families, [], withCompleted, broadcasts, today);
  const sai2 = b2.find((b) => b.buildingName === 'Sai Residency');
  assert.equal(sai2.completedTodayFlats, 1);
  assert.equal(sai2.completionPct, 50);
  assert.equal(
    taskDedup.countRemainingAssignedToday({ families, members: [], followUps: [], visitLogs: withCompleted, broadcasts, todayDate: today }),
    1
  );
});

test('syncContract buildUploadPayload maps LOG_VISIT items cleanly to body.visitLogs', () => {
  const built = syncContract.buildUploadPayload(
    [
      {
        id: 'ob-v1',
        action: 'LOG_VISIT',
        status: 'PENDING',
        createdAt: '2026-12-04T10:00:00Z',
        retryCount: 0,
        payload: {
          id: 'vl-uuid-1',
          familyUnitId: 'fam-uuid-1',
          buildingName: 'Sai Residency',
          wing: 'A',
          floor: '1',
          flatUnitNumber: '101',
          startTime: '2026-12-04T10:00:00Z',
          endTime: '2026-12-04T10:15:00Z',
          durationMins: 15,
          visitStatus: 'Completed',
          outcome: 'Drive Completed',
          notes: 'Covered all family members',
          visitDate: '2026-12-04',
        },
      },
    ],
    {
      families: [{ id: 'fam-uuid-1', sequentialNumber: 12 }],
      members: [],
      followUps: [],
      vaccinations: [],
    }
  );
  assert.deepEqual(built.uploadedIds, ['ob-v1']);
  assert.equal(built.body.visitLogs.length, 1);
  assert.equal(built.body.visitLogs[0].offlineId, 'vl-uuid-1');
  assert.equal(built.body.visitLogs[0].familyClientUuid, 'fam-uuid-1');
  assert.equal(built.body.visitLogs[0].sequentialNumber, 12);
  assert.equal(built.body.visitLogs[0].visitStatus, 'Completed');
});
