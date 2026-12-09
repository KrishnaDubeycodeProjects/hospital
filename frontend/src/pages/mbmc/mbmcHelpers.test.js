import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ALLOWED_DOCUMENT_MIME_TYPES,
  buildBreadcrumbs,
  clampZoom,
  estimatePdfPageCount,
  fmtDate,
  fmtDateTime,
  formatFileSize,
  isImageMime,
  isPdfMime,
  isPreviewableMime,
  paginateRows,
  sortRows,
  statusTone,
} from './mbmcHelpers.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

test('allowed MIME type helpers accept PDF, PNG, JPEG and reject executables/text', () => {
  assert.deepEqual(ALLOWED_DOCUMENT_MIME_TYPES, ['application/pdf', 'image/png', 'image/jpeg']);
  assert.equal(isPreviewableMime('application/pdf'), true);
  assert.equal(isPreviewableMime('IMAGE/PNG'), true);
  assert.equal(isPreviewableMime('image/jpeg'), true);
  assert.equal(isPreviewableMime('text/html'), false);
  assert.equal(isPreviewableMime('application/x-msdownload'), false);
  assert.equal(isPdfMime('application/pdf'), true);
  assert.equal(isImageMime('image/png'), true);
  assert.equal(isImageMime('image/jpeg'), true);
  assert.equal(isImageMime('application/pdf'), false);
});

test('clampZoom bounds zoom between 50% and 250%', () => {
  assert.equal(clampZoom(20), 50);
  assert.equal(clampZoom(50), 50);
  assert.equal(clampZoom(125), 125);
  assert.equal(clampZoom(400), 250);
  assert.equal(clampZoom('bad'), 100);
});

test('formatFileSize formats bytes, KB, and MB cleanly', () => {
  assert.equal(formatFileSize(512), '512 B');
  assert.equal(formatFileSize(2048), '2.0 KB');
  assert.equal(formatFileSize(1572864), '1.50 MB');
  assert.equal(formatFileSize(-1), '—');
});

test('fmtDate and fmtDateTime support en-IN and mr-IN without crashing on invalid inputs', () => {
  assert.equal(fmtDate(null), '—');
  assert.equal(fmtDate('not-a-date'), 'not-a-date');
  const en = fmtDate('2026-12-10T10:30:00Z', 'en-IN');
  const mr = fmtDate('2026-12-10T10:30:00Z', 'mr-IN');
  assert.ok(en.length > 0 && en !== '—');
  assert.ok(mr.length > 0 && mr !== '—');
  assert.ok(fmtDateTime('2026-12-10T10:30:00Z', 'en-IN').length > 0);
});

test('statusTone maps clinical and operational statuses to expected tones', () => {
  assert.equal(statusTone('ACTIVE'), 'green');
  assert.equal(statusTone('VERIFIED'), 'green');
  assert.equal(statusTone('ASSIGNED'), 'blue');
  assert.equal(statusTone('PENDING_VERIFICATION'), 'amber');
  assert.equal(statusTone('OVERDUE'), 'red');
  assert.equal(statusTone('HIGH_RISK'), 'red');
  assert.equal(statusTone('UNKNOWN_STATE'), 'slate');
});

test('sortRows and paginateRows order and slice deterministically', () => {
  const rows = [
    { id: 3, name: 'Meera', count: 12 },
    { id: 1, name: 'Anita', count: 5 },
    { id: 2, name: 'Sunita', count: 20 },
  ];
  const byName = sortRows(rows, 'name', 'asc');
  assert.deepEqual(byName.map((r) => r.name), ['Anita', 'Meera', 'Sunita']);

  const byCountDesc = sortRows(rows, 'count', 'desc');
  assert.deepEqual(byCountDesc.map((r) => r.count), [20, 12, 5]);

  const p1 = paginateRows(byName, 0, 2);
  assert.equal(p1.total, 3);
  assert.equal(p1.totalPages, 2);
  assert.equal(p1.startIndex, 1);
  assert.equal(p1.endIndex, 2);
  assert.equal(p1.items.length, 2);

  const p2 = paginateRows(byName, 1, 2);
  assert.equal(p2.startIndex, 3);
  assert.equal(p2.endIndex, 3);
  assert.equal(p2.items.length, 1);

  const empty = paginateRows([], 0, 15);
  assert.equal(empty.startIndex, 0);
  assert.equal(empty.totalPages, 1);
});

test('buildBreadcrumbs and estimatePdfPageCount work as expected', () => {
  assert.deepEqual(buildBreadcrumbs('ASHA Workers', 'Sunita'), [
    { label: 'MBMC Health Admin', to: '/mbmc' },
    { label: 'ASHA Workers' },
    { label: 'Sunita' },
  ]);

  const twoPageSample = new TextEncoder().encode('%PDF-1.4\n<< /Type /Pages /Kids [4 0 R 6 0 R] /Count 2 >>\n%%EOF');
  assert.equal(estimatePdfPageCount(twoPageSample), 2);
  assert.equal(estimatePdfPageCount(new Uint8Array(0)), 1);
});

test('AshaAdminDashboard has zero Hindi GENDER_HI map or hi-IN locale formatting', () => {
  const src = fs.readFileSync(path.resolve(__dirname, '../admin/AshaAdminDashboard.jsx'), 'utf8');
  assert.equal(src.includes('GENDER_HI'), false);
  assert.equal(src.includes('hi-IN'), false);
});

test('DocumentPreviewModal never embeds unauthenticated /api/ iframe src', () => {
  const src = fs.readFileSync(path.resolve(__dirname, './DocumentPreviewModal.jsx'), 'utf8');
  assert.equal(src.includes('fetchDocumentBlob'), true);
  assert.equal(/<iframe[^>]+src=["'][^"']*\/api\//.test(src), false);
});
