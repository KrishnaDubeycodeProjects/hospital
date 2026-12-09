export const ALLOWED_DOCUMENT_MIME_TYPES = [
  'application/pdf',
  'image/png',
  'image/jpeg',
];

export const DOC_TYPE_LABELS = {
  PROGRAMME_GUIDELINE: 'Programme Guideline',
  PATIENT_REPORT: 'Patient Report',
  REFERRAL_SLIP: 'Referral Slip',
  IMMUNISATION_CARD: 'Immunisation Card',
  ANC_RECORD: 'ANC Record',
  LAB_REPORT: 'Lab Report',
  OUTREACH_NOTICE: 'Outreach Notice',
  AUDIT_EVIDENCE: 'Audit Evidence',
  OTHER: 'Other Document',
};

export const ENTITY_TYPE_LABELS = {
  HOUSEHOLD: 'Family / Household',
  BENEFICIARY: 'Beneficiary',
  REFERRAL: 'Referral',
  VISIT_LOG: 'Field Visit',
  PROGRAMME: 'Health Programme',
  ASSIGNMENT: 'Activity Assignment',
  FACILITY: 'Health Facility',
  GENERAL: 'General Admin',
};

export function isPreviewableMime(mimeType) {
  if (!mimeType) return false;
  return ALLOWED_DOCUMENT_MIME_TYPES.includes(String(mimeType).toLowerCase());
}

export function isPdfMime(mimeType) {
  return String(mimeType || '').toLowerCase() === 'application/pdf';
}

export function isImageMime(mimeType) {
  const m = String(mimeType || '').toLowerCase();
  return m === 'image/png' || m === 'image/jpeg' || m === 'image/jpg';
}

export function clampZoom(zoom) {
  const n = Number(zoom);
  if (Number.isNaN(n)) return 100;
  return Math.min(250, Math.max(50, Math.round(n)));
}

export function formatFileSize(bytes) {
  const n = Number(bytes);
  if (!Number.isFinite(n) || n < 0) return '—';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

export function fmtDate(val, locale = 'en-IN') {
  if (!val) return '—';
  const d = new Date(val);
  if (Number.isNaN(d.getTime())) return String(val);
  return d.toLocaleDateString(locale, { day: '2-digit', month: 'short', year: 'numeric' });
}

export function fmtDateTime(val, locale = 'en-IN') {
  if (!val) return '—';
  const d = new Date(val);
  if (Number.isNaN(d.getTime())) return String(val);
  return d.toLocaleString(locale, {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function statusTone(status) {
  const s = String(status || '').toUpperCase();
  if (['ACTIVE', 'VERIFIED', 'COMPLETED', 'PAID', 'MO_APPROVED', 'ACCOUNTS_APPROVED', 'PRESENT', 'CAPTURED', 'NEGATIVE', 'OK'].includes(s)) return 'green';
  if (['ASSIGNED', 'ACCEPTED', 'IN_PROGRESS', 'EXPORTED', 'PLANNED', 'SYNCED_FROM_MOBILE', 'SOURCE_REDUCED'].includes(s)) return 'blue';
  if (['PENDING_VERIFICATION', 'DRAFT', 'DUE', 'DUE_SOON', 'ROUTINE', 'RETURNED', 'ON_LEAVE', 'TRAINING', 'DEFERRED', 'HOUSE LOCKED', 'FOLLOW-UP NEEDED', 'DEMO_RATE'].includes(s)) return 'amber';
  if (['OVERDUE', 'MISSED', 'REJECTED', 'INACTIVE', 'CANCELLED', 'HIGH', 'URGENT', 'HIGH_RISK', 'BREEDING_DETECTED', 'ESCALATED', 'ABSENT', 'LOW_STOCK'].includes(s)) return 'red';
  return 'slate';
}

export function sortRows(rows, sortKey, sortDir = 'asc') {
  if (!Array.isArray(rows) || !sortKey) return rows || [];
  const dir = sortDir === 'desc' ? -1 : 1;
  return [...rows].sort((a, b) => {
    const va = a?.[sortKey];
    const vb = b?.[sortKey];
    if (va == null && vb == null) return 0;
    if (va == null) return 1;
    if (vb == null) return -1;
    if (typeof va === 'number' && typeof vb === 'number') {
      return (va - vb) * dir;
    }
    const sa = String(va);
    const sb = String(vb);
    return sa.localeCompare(sb, 'en-IN', { numeric: true, sensitivity: 'base' }) * dir;
  });
}

export function paginateRows(rows, page = 0, pageSize = 15) {
  const list = Array.isArray(rows) ? rows : [];
  const safeSize = Math.max(1, Number(pageSize) || 15);
  const total = list.length;
  const totalPages = Math.max(1, Math.ceil(total / safeSize));
  const safePage = Math.min(Math.max(0, Number(page) || 0), totalPages - 1);
  const start = safePage * safeSize;
  const end = Math.min(total, start + safeSize);
  return {
    items: list.slice(start, end),
    total,
    page: safePage,
    pageSize: safeSize,
    totalPages,
    startIndex: total === 0 ? 0 : start + 1,
    endIndex: end,
  };
}

export function buildBreadcrumbs(sectionLabel, detailLabel) {
  const crumbs = [{ label: 'MBMC Health Admin', to: '/mbmc' }];
  if (sectionLabel) crumbs.push({ label: sectionLabel });
  if (detailLabel) crumbs.push({ label: detailLabel });
  return crumbs;
}

/**
 * Extracts PDF page count from raw PDF bytes when inspecting in-browser without an external PDF worker.
 * Falls back to 1 if page markers cannot be counted.
 */
export function estimatePdfPageCount(uint8Array) {
  if (!(uint8Array instanceof Uint8Array) || uint8Array.length === 0) return 1;
  try {
    const sample = new TextDecoder('latin1').decode(uint8Array);
    const countMatch = /\/Type\s*\/Pages[\s\S]{0,200}?\/Count\s+(\d+)/.exec(sample);
    if (countMatch) {
      const n = Number(countMatch[1]);
      if (Number.isFinite(n) && n >= 1) return n;
    }
    const pageMatches = sample.match(/\/Type\s*\/Page\b/g);
    if (pageMatches && pageMatches.length >= 1) return pageMatches.length;
  } catch {
    // ignore decode issues
  }
  return 1;
}
