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
  if (['ACTIVE', 'VERIFIED', 'LOCATION_VERIFIED', 'GPS_CONFIRMED', 'COMPLETED', 'PAID', 'MO_APPROVED', 'ACCOUNTS_APPROVED', 'PRESENT', 'ON_DUTY', 'CAPTURED', 'NEGATIVE', 'OK', 'CLEANED', 'CONFIRMED', 'IN_STOCK', 'IN STOCK'].includes(s)) return 'green';
  if (['ASSIGNED', 'ACCEPTED', 'IN_PROGRESS', 'EXPORTED', 'PLANNED', 'SYNCED_FROM_MOBILE', 'SOURCE_REDUCED', 'FROM PHONE'].includes(s)) return 'blue';
  if (['PENDING_VERIFICATION', 'WAITING REVIEW', 'DRAFT', 'DUE', 'DUE_SOON', 'ROUTINE', 'RETURNED', 'ON_LEAVE', 'TRAINING', 'DEFERRED', 'HOUSE LOCKED', 'FOLLOW-UP NEEDED', 'DEMO_RATE', 'MEDIUM', 'LOW_STOCK', 'LOW STOCK', 'EXPIRING_SOON', 'EXPIRING SOON'].includes(s)) return 'amber';
  if (['OVERDUE', 'MISSED', 'REJECTED', 'INACTIVE', 'CANCELLED', 'HIGH', 'URGENT', 'HIGH_RISK', 'BREEDING_DETECTED', 'ESCALATED', 'ABSENT', 'OUT_OF_STOCK', 'OUT OF STOCK', 'EXPIRED'].includes(s)) return 'red';
  return 'slate';
}

const HUMAN_STATUS_MAP = {
  ACTIVE: 'Active',
  PRESENT: 'Present',
  ON_DUTY: 'On Duty',
  ON_LEAVE: 'On Leave',
  OFF_DUTY: 'Off Duty',
  INACTIVE: 'Inactive',
  TRAINING: 'Training',
  ABSENT: 'Absent',
  PENDING_VERIFICATION: 'Waiting Review',
  VERIFIED: 'Confirmed',
  LOCATION_VERIFIED: 'Confirmed',
  GPS_CONFIRMED: 'Confirmed',
  RETURNED: 'Sent Back',
  REJECTED: 'Rejected',
  ESCALATED: 'Escalated',
  ASSIGNED: 'Assigned',
  ACCEPTED: 'Accepted',
  IN_PROGRESS: 'In Progress',
  COMPLETED: 'Completed',
  CANCELLED: 'Cancelled',
  OVERDUE: 'Overdue',
  DUE: 'Due',
  DUE_SOON: 'Due Soon',
  ROUTINE: 'Routine',
  URGENT: 'Urgent',
  HIGH: 'High',
  MEDIUM: 'Medium',
  LOW: 'Low',
  HIGH_RISK: 'High Risk',
  DRAFT: 'Draft',
  MO_APPROVED: 'MO Approved',
  ACCOUNTS_APPROVED: 'Accounts Approved',
  PAID: 'Paid',
  EXPORTED: 'Exported',
  PLANNED: 'Planned',
  SYNCED_FROM_MOBILE: 'From Phone',
  SERVER_RECORDED: 'Web Entry',
  BREEDING_DETECTED: 'Mosquitoes Found',
  SOURCE_REDUCED: 'Cleaned',
  NEGATIVE: 'Clear',
  LOW_STOCK: 'Low Stock',
  IN_STOCK: 'In Stock',
  OUT_OF_STOCK: 'Out of Stock',
  EXPIRED: 'Expired',
  EXPIRING_SOON: 'Expiring Soon',
  MATERNAL_HRP: 'High-Risk Mother',
  OVERDUE_ASSIGNMENT: 'Overdue Work',
  VERIFICATION: 'Pending Review',
  INVENTORY_LOW_STOCK: 'Low Supplies',
  HOUSEHOLD_SURVEY: 'Family Survey',
  ANC_FOLLOWUP: 'Pregnancy Care',
  IMMUNIZATION_DUE: 'Child Vaccination',
  NCD_SCREENING: 'BP & Sugar Check',
  TB_REFERRAL_FOLLOWUP: 'TB Follow-up',
  VECTOR_CONTROL: 'Mosquito Check',
  OUTREACH_MOBILIZATION: 'Camp / Meeting',
  GENERAL_VISIT: 'Home Visit',
  UHC: 'Health Centre',
  UPHC: 'Urban Health Centre',
  SC: 'Sub-Centre',
  MCH: 'Maternal & Child',
};

/**
 * Converts backend enum / ALL_CAPS_SNAKE codes into plain, officer-friendly labels.
 */
export function humanStatusLabel(status) {
  if (status === 0) return '0';
  if (status == null || status === '') return '—';
  const raw = String(status).trim();
  if (!raw) return '—';
  if (/^\d+$/.test(raw)) return raw;
  const upper = raw.toUpperCase();
  if (HUMAN_STATUS_MAP[upper]) return HUMAN_STATUS_MAP[upper];
  // Convert SNAKE_CASE or ALL_CAPS codes into clean Title Case; leave mixed-case phrases intact.
  if (raw.includes('_') || (raw === upper && /[A-Z]/.test(raw))) {
    return raw
      .replace(/_/g, ' ')
      .toLowerCase()
      .replace(/\b\w/g, (c) => c.toUpperCase());
  }
  return raw;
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

function toYmdLocal(date = new Date()) {
  const d = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(d.getTime())) return '';
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/**
 * Computes live stock status flags and semantic badges for an inventory batch.
 */
export function getBatchStockMeta(batch, referenceDate = new Date()) {
  const qty = Number(batch?.quantityOnHand ?? 0);
  const rawStatus = String(batch?.stockStatus || '').toUpperCase();
  const expStr = batch?.expiryDate ? String(batch.expiryDate).slice(0, 10) : '';
  const todayYmd = toYmdLocal(referenceDate);

  const isOutOfStock = qty <= 0 || rawStatus === 'OUT_OF_STOCK';
  const isExpired = rawStatus === 'EXPIRED' || (Boolean(expStr) && /^\d{4}-\d{2}-\d{2}$/.test(expStr) && Boolean(todayYmd) && expStr < todayYmd);
  const isLowStock = !isOutOfStock && (Boolean(batch?.isLowStock) || rawStatus === 'LOW_STOCK');
  const isExpiringSoon = !isExpired && (Boolean(batch?.isNearExpiry) || rawStatus === 'EXPIRING_SOON');

  const badges = [];
  if (isOutOfStock) badges.push({ label: 'Out of Stock', tone: 'red' });
  if (isExpired) badges.push({ label: 'Expired', tone: 'red' });
  if (isLowStock) badges.push({ label: 'Low Stock', tone: 'amber' });
  if (isExpiringSoon) badges.push({ label: 'Expiring Soon', tone: 'amber' });
  if (badges.length === 0) badges.push({ label: 'In Stock', tone: 'green' });

  return {
    qty,
    isOutOfStock,
    isExpired,
    isLowStock,
    isExpiringSoon,
    isHealthy: !isOutOfStock && !isExpired && !isLowStock && !isExpiringSoon,
    badges,
  };
}

/**
 * Summarizes live batch counts for Supplies & Kits KPI cards.
 */
export function summarizeInventoryStock(stock = [], referenceDate = new Date()) {
  const list = Array.isArray(stock) ? stock : [];
  const counts = {
    totalBatches: list.length,
    inStock: 0,
    lowStock: 0,
    outOfStock: 0,
    expiringOrExpired: 0,
  };
  list.forEach((b) => {
    const meta = getBatchStockMeta(b, referenceDate);
    if (meta.isOutOfStock) counts.outOfStock += 1;
    if (meta.isLowStock) counts.lowStock += 1;
    if (meta.isExpired || meta.isExpiringSoon) counts.expiringOrExpired += 1;
    if (meta.isHealthy) counts.inStock += 1;
  });
  return counts;
}

const NON_SUMMABLE_COL_RE = /\b(id|age|phone|mobile|code|threshold|rate|unit_rate|unitrate|period|month|year|date|expiry|batch|claim)\b/i;
const CURRENCY_COL_RE = /(inr|amount|gross|net|incentive|payable|₹)/i;

function parseNumericCell(val) {
  if (typeof val === 'number') return Number.isFinite(val) ? val : null;
  if (typeof val !== 'string') return null;
  const cleaned = val.trim().replace(/^Rs\.?\s*/i, '').replace(/₹/g, '').replace(/,/g, '');
  if (!cleaned || !/^-?\d+(\.\d+)?$/.test(cleaned)) return null;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
}

/**
 * Computes a cumulative totals row and summary pairs across numeric/amount columns.
 * Returns null if no summable numeric columns exist.
 */
export function computePdfCumulativeTotals(columns = [], rows = []) {
  if (!Array.isArray(columns) || columns.length === 0 || !Array.isArray(rows) || rows.length === 0) {
    return null;
  }
  const safeCols = columns.map((c) => (typeof c === 'string' ? { key: c, label: c } : c));
  const totalsRow = {};
  const footerTotals = [];
  const summableKeys = [];

  safeCols.forEach((col, idx) => {
    const key = col.key;
    const label = col.label || key;
    if (idx === 0) {
      totalsRow[key] = 'Cumulative Total';
      return;
    }
    if (NON_SUMMABLE_COL_RE.test(String(key)) || NON_SUMMABLE_COL_RE.test(String(label))) {
      totalsRow[key] = '';
      return;
    }

    let sum = 0;
    let numericCount = 0;
    let invalidFound = false;

    for (const row of rows) {
      const raw = row?.[key];
      if (raw == null || raw === '' || raw === '—') continue;
      const num = parseNumericCell(raw);
      if (num === null) {
        invalidFound = true;
        break;
      }
      sum += num;
      numericCount += 1;
    }

    if (!invalidFound && numericCount > 0) {
      const isCurrency = CURRENCY_COL_RE.test(String(key)) || CURRENCY_COL_RE.test(String(label));
      const formattedNum = Number.isInteger(sum)
        ? sum.toLocaleString('en-IN')
        : sum.toLocaleString('en-IN', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
      const formatted = isCurrency ? `Rs. ${formattedNum}` : formattedNum;
      totalsRow[key] = formatted;
      summableKeys.push(key);
      footerTotals.push({ label: String(label).replace(/₹/g, 'Rs.'), value: formatted });
    } else {
      totalsRow[key] = '';
    }
  });

  if (summableKeys.length === 0) return null;
  return { totalsRow, footerTotals, summableKeys };
}
