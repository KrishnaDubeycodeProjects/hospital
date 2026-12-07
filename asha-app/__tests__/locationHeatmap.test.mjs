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

test('compareFloors sorts Ground/0 before numbered floors and puts NO_FLOOR_KEY last', () => {
  const { compareFloors, NO_FLOOR_KEY } = loadTsModule('src/services/locationHeatmap.ts');
  const sorted = ['3', NO_FLOOR_KEY, '1', 'Ground', '10', '2'].sort(compareFloors);
  assert.deepEqual(sorted, ['Ground', '1', '2', '3', '10', NO_FLOOR_KEY]);
});

test('buildLocationHierarchy groups Building -> Wing -> Floor -> sorted Flat/House tiles', () => {
  const { buildLocationHierarchy } = loadTsModule('src/services/locationHeatmap.ts');
  const dots = [
    { id: 16, houseNo: 16, familyName: 'Rawat', status: '30days', buildingName: 'Shivaji Heights', wing: 'B', floor: '1', flatUnitNumber: 'B-101' },
    { id: 13, houseNo: 13, familyName: 'Maurya', status: 'noData', buildingName: 'Shivaji Heights', wing: 'A', floor: 'Ground', flatUnitNumber: 'G-01' },
    { id: 15, houseNo: 15, familyName: 'Chauhan', status: 'visited', buildingName: 'Shivaji Heights', wing: 'A', floor: '1', flatUnitNumber: 'A-101' },
    { id: 1, houseNo: 1, familyName: 'Chandra', status: '7days', villageName: 'Chandpur' },
  ];

  const groups = buildLocationHierarchy(dots, {
    fallbackBuilding: 'Other Houses',
    wingPrefix: 'Wing',
    generalWing: 'Main Section',
    floorPrefix: 'Floor',
    groundFloor: 'Ground Floor',
    otherFloor: 'Other',
  });

  assert.equal(groups.length, 2);
  assert.equal(groups[0].buildingLabel, 'Shivaji Heights');
  assert.equal(groups[0].isFallback, false);
  assert.equal(groups[0].wings.length, 2);
  assert.equal(groups[0].wings[0].wingLabel, 'Wing A');
  assert.equal(groups[0].wings[0].floors[0].floorLabel, 'Ground Floor');
  assert.equal(groups[0].wings[0].floors[1].floorLabel, 'Floor 1');
  assert.equal(groups[0].wings[1].wingLabel, 'Wing B');
  assert.equal(groups[1].isFallback, true);
  assert.equal(groups[1].buildingLabel, 'Chandpur');
});

test('filterHeatmapDots supports cascading filters, multi-token queries, and 1-char word-boundary wing/floor match', () => {
  const { filterHeatmapDots, getLocationFilterOptions } = loadTsModule('src/services/locationHeatmap.ts');
  const dots = [
    { id: 13, houseNo: 13, familyName: 'Deepak Maurya', status: 'noData', buildingName: 'Shivaji Heights', wing: 'A', floor: 'Ground', flatUnitNumber: 'G-01', membersList: [{ name: 'Deepak' }] },
    { id: 16, houseNo: 16, familyName: 'Harish Rawat', status: '30days', buildingName: 'Shivaji Heights', wing: 'B', floor: '1', flatUnitNumber: 'B-101', membersList: [{ name: 'Harish' }] },
    { id: 19, houseNo: 19, familyName: 'Mamta Devi', status: '7days', buildingName: 'Laxmi Apartment', wing: 'A', floor: '1', flatUnitNumber: 'A-101', membersList: [{ name: 'Mamta' }] },
  ];

  const opts = getLocationFilterOptions(dots, 'Shivaji Heights', null);
  assert.deepEqual(opts.wings, ['A', 'B']);
  assert.deepEqual(opts.floors, ['Ground', '1']);

  // Multi-token location search
  const res1 = filterHeatmapDots(dots, { query: 'Shivaji B 101' });
  assert.deepEqual(res1.map((d) => d.id), [16]);

  // 1-char token "B" must match Wing B only (not "building" or substring "b" in other words)
  const resWingB = filterHeatmapDots(dots, { query: 'B' });
  assert.deepEqual(resWingB.map((d) => d.id), [16]);

  // Cascading building + wing filter
  const resLaxmiA = filterHeatmapDots(dots, { building: 'Laxmi Apartment', wing: 'A' });
  assert.deepEqual(resLaxmiA.map((d) => d.id), [19]);
});

test('formatTileLabel and formatLocationBreadcrumb use flatUnitNumber cleanly', () => {
  const { formatTileLabel, formatLocationBreadcrumb } = loadTsModule('src/services/locationHeatmap.ts');
  assert.equal(formatTileLabel({ flatUnitNumber: 'B-201', houseNo: 22 }), 'B-201');
  assert.equal(formatTileLabel({ houseNo: 5 }), '05');

  const crumb = formatLocationBreadcrumb(
    { buildingName: 'Laxmi Apartment', wing: 'B', floor: '2', flatUnitNumber: 'B-201', houseNo: 22 },
    { wingPrefix: 'Wing', floorPrefix: 'Floor', flatPrefix: 'Flat', housePrefix: 'House' }
  );
  assert.equal(crumb, 'Laxmi Apartment • Wing B • Floor 2 • Flat B-201');
});

test('fuzzySearchFamilies matches flatUnitNumber and buildingName/wing/floor', () => {
  const { fuzzySearchFamilies } = loadTsModule('src/services/fuzzySearch.ts');
  const families = [
    { id: 'f1', houseNumber: 13, headName: 'Deepak Maurya', buildingName: 'Shivaji Heights', wing: 'A', floor: 'Ground', flatUnitNumber: 'G-08' },
    { id: 'f2', houseNumber: 22, headName: 'Govind Ram', buildingName: 'Laxmi Apartment', wing: 'B', floor: '2', flatUnitNumber: 'B-201' },
  ];

  const byFlat = fuzzySearchFamilies('B-201', families, []);
  assert.equal(byFlat.length, 1);
  assert.equal(byFlat[0].family.id, 'f2');
  assert.equal(byFlat[0].matchType, 'flat_number');
  assert.equal(byFlat[0].score, 100);

  const byBuilding = fuzzySearchFamilies('Shivaji Heights', families, []);
  assert.equal(byBuilding[0].family.id, 'f1');
  assert.equal(byBuilding[0].matchType, 'building_location');
});
