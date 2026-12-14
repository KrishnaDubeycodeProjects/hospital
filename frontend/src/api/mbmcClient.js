import { client, getToken, setToken, isExpired } from './client';

const MBMC_TOKEN_KEY = 'mbmc_token';

export function getMbmcToken() {
  const mbmc = localStorage.getItem(MBMC_TOKEN_KEY);
  if (mbmc && !isExpired(mbmc)) return mbmc;
  const admin = getToken('ADMIN');
  if (admin && !isExpired(admin)) return admin;
  const cho = getToken('CHO');
  if (cho && !isExpired(cho)) return cho;
  const anm = getToken('ANM');
  if (anm && !isExpired(anm)) return anm;
  return null;
}

export function setMbmcToken(token) {
  if (token) localStorage.setItem(MBMC_TOKEN_KEY, token);
  else localStorage.removeItem(MBMC_TOKEN_KEY);
}

function mbmcAuth() {
  const t = getMbmcToken();
  return t ? { headers: { Authorization: `Bearer ${t}` } } : {};
}

async function call(promise) {
  try {
    const res = await promise;
    return res.data;
  } catch (e) {
    if (e.response?.data) {
      const d = e.response.data;
      throw new Error(d.message || d.error || 'Request failed');
    }
    throw e;
  }
}

const _getCache = new Map();
const _inflightGets = new Map();
const GET_CACHE_TTL_MS = 15000;

export function clearMbmcCache() {
  _getCache.clear();
  _inflightGets.clear();
}

export function clearMbmcSession() {
  clearMbmcCache();
  localStorage.removeItem(MBMC_TOKEN_KEY);
  setToken('CHO', null);
  setToken('ANM', null);
}

function cacheKeyFor(url, params) {
  if (!params || typeof params !== 'object') return url;
  const entries = Object.entries(params)
    .filter(([, v]) => v !== undefined && v !== null && v !== '')
    .sort(([a], [b]) => a.localeCompare(b));
  return entries.length ? `${url}?${JSON.stringify(entries)}` : url;
}

const get = (url, params) => {
  const token = getMbmcToken() || '';
  const key = `${token.slice(-12)}::${cacheKeyFor(url, params)}`;
  const cached = _getCache.get(key);
  if (cached && Date.now() - cached.ts < GET_CACHE_TTL_MS) {
    return Promise.resolve(cached.data);
  }
  const existing = _inflightGets.get(key);
  if (existing) return existing;
  const req = call(client.get(url, { ...mbmcAuth(), params }))
    .then((data) => {
      _getCache.set(key, { ts: Date.now(), data });
      return data;
    })
    .finally(() => {
      _inflightGets.delete(key);
    });
  _inflightGets.set(key, req);
  return req;
};

const post = (url, data, params) => {
  clearMbmcCache();
  return call(client.post(url, data, { ...mbmcAuth(), params }));
};
const patch = (url, data) => {
  clearMbmcCache();
  return call(client.patch(url, data, mbmcAuth()));
};
const put = (url, data) => {
  clearMbmcCache();
  return call(client.put(url, data, mbmcAuth()));
};
const del = (url, params) => {
  clearMbmcCache();
  return call(client.delete(url, { ...mbmcAuth(), params }));
};

function parseContentDispositionFilename(header) {
  if (!header) return null;
  const utfMatch = /filename\*=UTF-8''([^;\n]+)/i.exec(header);
  if (utfMatch) {
    try {
      return decodeURIComponent(utfMatch[1].replace(/["']/g, ''));
    } catch {
      return utfMatch[1];
    }
  }
  const plainMatch = /filename="?([^";\n]+)"?/i.exec(header);
  return plainMatch ? plainMatch[1] : null;
}

export async function fetchMbmcDocumentBlob(id, { download = false } = {}) {
  const auth = mbmcAuth();
  if (!auth.headers?.Authorization) {
    throw new Error('Authentication required to preview document');
  }
  try {
    const res = await client.get(`/api/mbmc/documents/${id}/content`, {
      ...auth,
      params: download ? { download: true } : undefined,
      responseType: 'blob',
    });
    const blob = res.data;
    if (blob && blob.type === 'application/json') {
      const text = await blob.text();
      let msg = 'Unable to load document';
      try {
        const parsed = JSON.parse(text);
        msg = parsed.message || parsed.error || msg;
      } catch {}
      throw new Error(msg);
    }
    const contentType = res.headers?.['content-type'] || blob?.type || 'application/octet-stream';
    const fileName = parseContentDispositionFilename(res.headers?.['content-disposition']) || `document-${id}`;
    const url = URL.createObjectURL(blob);
    return { blob, url, contentType, fileName };
  } catch (e) {
    if (e.response?.data instanceof Blob) {
      try {
        const txt = await e.response.data.text();
        const parsed = JSON.parse(txt);
        throw new Error(parsed.message || parsed.error || 'Unable to load document');
      } catch (inner) {
        if (inner instanceof Error && inner.message && !inner.message.startsWith('Unexpected')) {
          throw inner;
        }
      }
    }
    if (e.response?.data?.message) {
      throw new Error(e.response.data.message);
    }
    throw e;
  }
}

export const mbmcApi = {
  // Auth
  login: (username, password) => call(client.post('/api/mbmc/auth/login', { username, password })),
  me: () => get('/api/mbmc/auth/me'),

  // Overview
  overview: (facilityId) => get('/api/mbmc/overview', facilityId ? { facilityId } : undefined),

  // Organisation
  orgTree: () => get('/api/mbmc/org/tree'),
  createOrgUnit: (body) => post('/api/mbmc/org/units', body),
  createFacility: (body) => post('/api/mbmc/org/facilities', body),
  toggleFacilityStatus: (id, status, reason) => patch(`/api/mbmc/org/facilities/${id}/status`, { status, reason }),
  createServiceArea: (body) => post('/api/mbmc/org/service-areas', body),

  // Users & Roles
  listRoles: () => get('/api/mbmc/users/roles'),
  listUsers: (params) => get('/api/mbmc/users', params),
  createUser: (body) => post('/api/mbmc/users', body),
  updateUser: (id, body) => patch(`/api/mbmc/users/${id}`, body),

  // ASHAs
  listAshas: (params) => get('/api/mbmc/ashas', params),
  ashaProfile: (phone) => get(`/api/mbmc/ashas/${encodeURIComponent(phone)}/profile`),
  createAsha: (body) => post('/api/mbmc/ashas', body),
  updateAsha: (phone, body) => patch(`/api/mbmc/ashas/${encodeURIComponent(phone)}`, body),

  // Households & Beneficiaries
  listHouseholds: (params) => get('/api/mbmc/households', params),
  householdHierarchy: (facilityId) => get('/api/mbmc/households/hierarchy', facilityId ? { facilityId } : undefined),
  createHousehold: (body) => post('/api/mbmc/households', body),
  listBeneficiaries: (params) => get('/api/mbmc/beneficiaries', params),
  beneficiaryDetail: (id) => get(`/api/mbmc/beneficiaries/${id}`),
  duplicateCandidates: (unmask) =>
    get('/api/mbmc/beneficiaries/duplicates', unmask ? { unmask: true } : undefined),
  resolveDuplicate: (body) => post('/api/mbmc/beneficiaries/duplicates/resolve', body),

  // Assignments & Visits
  listAssignments: (params) => get('/api/mbmc/assignments', params),
  assignmentHistory: (id) => get(`/api/mbmc/assignments/${id}/history`),
  createAssignment: (body) => post('/api/mbmc/assignments', body),
  publishAssignment: (id) => post(`/api/mbmc/assignments/${id}/publish`, {}),
  cancelAssignment: (id, reason) => post(`/api/mbmc/assignments/${id}/cancel`, { reason }),
  reassignAssignment: (id, body) => post(`/api/mbmc/assignments/${id}/reassign`, body),
  verifyAssignment: (id, reason) => post(`/api/mbmc/assignments/${id}/verify`, reason ? { reason } : {}),
  confirmAllAssignments: (body = {}) => post('/api/mbmc/assignments/confirm-all', body),
  pendingWorkByAsha: (facilityId) => get('/api/mbmc/work/pending-by-asha', facilityId ? { facilityId } : undefined),
  confirmWorkByAsha: (body = {}) => post('/api/mbmc/work/confirm-by-asha', body),
  listVisits: (params) => get('/api/mbmc/visits', params),
  reviewVisit: (id, decision, reason) => post(`/api/mbmc/visits/${id}/review`, { decision, reason }),
  confirmAllVisits: (body = {}) => post('/api/mbmc/visits/confirm-all', body),

  // Programmes
  mchWorkspace: (facilityId) => get('/api/mbmc/programmes/mch', facilityId ? { facilityId } : undefined),
  updateMchRiskFlag: (body) => post('/api/mbmc/programmes/mch/risk-flag', body),
  immunisationQueue: (facilityId) => get('/api/mbmc/programmes/immunisation', facilityId ? { facilityId } : undefined),
  updateImmunisationStatus: (memberId, body) => post(`/api/mbmc/programmes/immunisation/${memberId}/status`, body),
  ncdQueue: (facilityId) => get('/api/mbmc/programmes/ncd', facilityId ? { facilityId } : undefined),
  tbReferrals: (facilityId) => get('/api/mbmc/programmes/tb', facilityId ? { facilityId } : undefined),
  vectorSurveillance: (facilityId) => get('/api/mbmc/programmes/vector', facilityId ? { facilityId } : undefined),
  recordVectorInspection: (body) => post('/api/mbmc/programmes/vector', body),
  listOutreachCamps: (facilityId) => get('/api/mbmc/programmes/outreach', facilityId ? { facilityId } : undefined),
  createOutreachCamp: (body) => post('/api/mbmc/programmes/outreach', body),
  updateOutreachCamp: (id, body) => patch(`/api/mbmc/programmes/outreach/${id}`, body),

  // Incentives & Inventory
  listRates: (activeOnly) => get('/api/mbmc/incentives/rates', activeOnly ? { activeOnly: true } : undefined),
  createRateVersion: (body) => post('/api/mbmc/incentives/rates', body),
  listClaims: (params) => get('/api/mbmc/incentives/claims', params),
  claimDetail: (id) => get(`/api/mbmc/incentives/claims/${id}`),
  calculateClaim: (body) => post('/api/mbmc/incentives/claims/calculate', body),
  calculateAllClaims: (body = {}) => post('/api/mbmc/incentives/claims/calculate-all', body),
  approveAllClaims: (body = {}) => post('/api/mbmc/incentives/claims/approve-all', body),
  transitionClaim: (id, status, reason, paidReference) =>
    post(`/api/mbmc/incentives/claims/${id}/transition`, { status, reason, paidReference }),
  inventoryOverview: (facilityId) => get('/api/mbmc/inventory', facilityId ? { facilityId } : undefined),
  postInventoryTx: (body) => post('/api/mbmc/inventory/transactions', body),

  // Documents
  listDocuments: (params) => get('/api/mbmc/documents', params),
  uploadDocument: (formData) => post('/api/mbmc/documents', formData),
  uploadDocumentJson: (body) => post('/api/mbmc/documents', body),
  documentMetadata: (id) => get(`/api/mbmc/documents/${id}/metadata`),
  deleteDocument: (id, reason) => del(`/api/mbmc/documents/${id}`, reason ? { reason } : undefined),
  fetchDocumentBlob: fetchMbmcDocumentBlob,

  // Reports, Audit & Settings
  report: (reportKey, facilityId) => get(`/api/mbmc/reports/${reportKey}`, facilityId ? { facilityId } : undefined),
  masterSummaryReport: (facilityId) => get('/api/mbmc/reports/master-summary', facilityId ? { facilityId } : undefined),
  reportDrilldown: (params) => get('/api/mbmc/reports/drilldown', params),
  exportReport: (reportKey, facilityId) => post(`/api/mbmc/reports/${reportKey}/export`, {}, facilityId ? { facilityId } : undefined),
  auditLogs: (params) => get('/api/mbmc/audit', params),
  settings: () => get('/api/mbmc/settings'),
  updateSetting: (key, valueJson, reason) => put(`/api/mbmc/settings/${encodeURIComponent(key)}`, { valueJson, reason }),
};
