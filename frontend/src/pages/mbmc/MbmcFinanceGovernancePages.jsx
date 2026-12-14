import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Award,
  Boxes,
  Building2,
  CheckCircle2,
  Clock,
  Download,
  FileSpreadsheet,
  PackageCheck,
  PackageX,
  Plus,
  Printer,
  RefreshCw,
  Save,
  Send,
  Sliders,
  Sparkles,
  Users,
  X,
} from 'lucide-react';
import { mbmcApi } from '../../api/mbmcClient';
import { useToast } from '../../context/ToastContext';
import {
  computePdfCumulativeTotals,
  getBatchStockMeta,
  summarizeInventoryStock,
} from './mbmcHelpers';
import { downloadFormattedMbmcPdf } from './mbmcPdf';
import {
  DataTable,
  LoadingBlock,
  ModalDialog,
  NoticeBanner,
  PageHeader,
  Panel,
  StatCard,
  StatusBadge,
  exportRowsToCsv,
  fmtDate,
  fmtDateTime,
  inputStyle,
  labelStyle,
  mbmcBtnStyle,
  useMbmc,
} from './mbmcUi';

const CLAIM_STAGE_LABELS = {
  DRAFT: 'Pending Verification',
  VERIFIED: 'MO Approval',
  MO_APPROVED: 'Accounts Approval',
  ACCOUNTS_APPROVED: 'Ready for Payment',
  EXPORTED: 'Payment Sent',
  PAID: 'Paid',
  REJECTED: 'Returned',
};

const CLAIM_STAGE_TONES = {
  DRAFT: 'amber',
  VERIFIED: 'blue',
  MO_APPROVED: 'blue',
  ACCOUNTS_APPROVED: 'teal',
  EXPORTED: 'teal',
  PAID: 'green',
  REJECTED: 'red',
};

const TX_TYPE_LABELS = {
  RECEIPT: 'New Stock Received',
  ISSUE_TO_ASHA: 'Issued to ASHA',
  RETURN: 'Returned to Store',
  TRANSFER: 'Transferred',
  ADJUSTMENT: 'Stock Count Update',
  WRITE_OFF: 'Damaged / Expired Removed',
};

const REPORT_TYPES = [
  { key: 'master_summary', label: 'Master Report' },
  { key: 'daily_activity', label: 'Daily Work' },
  { key: 'household_coverage', label: 'House Coverage' },
  { key: 'incentive_register', label: 'Incentives' },
  { key: 'inventory_ledger', label: 'Supplies & Kits' },
];

const DRILLDOWN_METRICS = [
  { key: 'all', label: 'All Summary' },
  { key: 'families', label: 'Families' },
  { key: 'pregnant', label: 'Pregnant Mothers' },
  { key: 'children', label: 'Children (<5)' },
  { key: 'visits', label: 'Confirmed Visits' },
  { key: 'activities', label: 'Activities' },
  { key: 'incentives', label: 'Incentives' },
];

const SETTING_META = {
  alerts_and_thresholds: {
    title: 'Alerts & Field Rules',
    subtitle: 'Control when health warnings appear and how field work is checked.',
    fields: {
      vectorClusterThreshold: { label: 'Mosquito Alert Threshold (spots found)', type: 'number', min: 1 },
      vectorWindowDays: { label: 'Mosquito Alert Window (days)', type: 'number', min: 1 },
      overdueEscalationDays: { label: 'Overdue Task Warning (days)', type: 'number', min: 1 },
      nearExpiryDays: { label: 'Medicine Expiry Warning (days)', type: 'number', min: 1 },
      requireGpsForVisitVerification: { label: 'Require GPS Lock for Visit Confirmation', type: 'boolean' },
    },
  },
  programme_governance: {
    title: 'Language & Record Rules',
    subtitle: 'Set portal and ASHA mobile app languages and record retention.',
    fields: {
      adminLanguage: {
        label: 'Admin Portal Language',
        type: 'select',
        options: [
          { value: 'en', label: 'English' },
          { value: 'mr', label: 'Marathi' },
        ],
      },
      ashaAppLanguages: { label: 'ASHA Mobile App Languages', type: 'languages' },
      dataRetentionDays: { label: 'Keep Activity Records (days)', type: 'number', min: 30 },
      externalPortalsMode: {
        label: 'External Health Portal Sharing',
        type: 'select',
        options: [
          { value: 'CONTROLLED_EXPORTS_ONLY', label: 'Manual Export Only' },
          { value: 'DISABLED', label: 'Disabled' },
        ],
      },
      officialMasterConfirmed: { label: 'Health Centre Directory Verified by MBMC', type: 'boolean' },
    },
  },
};

const touchBtn = (variant = 'primary', extra = {}) => ({
  ...mbmcBtnStyle(variant),
  minHeight: '44px',
  padding: '8px 14px',
  ...extra,
});

const touchInput = {
  ...inputStyle,
  minHeight: '44px',
  minWidth: 0,
  boxSizing: 'border-box',
};

function formatSettingFieldLabel(key) {
  return String(key || '')
    .replace(/([A-Z])/g, ' $1')
    .replace(/_/g, ' ')
    .replace(/^\w/, (c) => c.toUpperCase())
    .trim();
}

export function MbmcIncentivesPage() {
  const { selectedFacilityId, hasPerm } = useMbmc();
  const toast = useToast();
  const [rates, setRates] = useState([]);
  const [claims, setClaims] = useState([]);
  const [workers, setWorkers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busyBatch, setBusyBatch] = useState(false);
  const [tab, setTab] = useState('claims');
  const [selectedIds, setSelectedIds] = useState([]);
  const [rateModal, setRateModal] = useState(false);
  const [calcModal, setCalcModal] = useState(false);
  const [calcMode, setCalcMode] = useState('all'); // 'all' | 'single'
  const [claimDetail, setClaimDetail] = useState(null);
  const [rejectTarget, setRejectTarget] = useState(null);
  const [rejectReason, setRejectReason] = useState('');

  const curMonth = new Date().toISOString().slice(0, 7);
  const [batchPeriod, setBatchPeriod] = useState(curMonth);
  const [calcForm, setCalcForm] = useState({ ashaWorkerPhone: '', claimPeriod: curMonth, includeMonthlyMeeting: true });
  const [rateForm, setRateForm] = useState({
    taskCode: 'ANC_FOLLOWUP_VERIFIED',
    taskName: '',
    scheme: 'NHM / MBMC Urban ASHA',
    amount: '100',
    effectiveFrom: new Date().toISOString().split('T')[0],
    sourceDocument: '',
    approvingAuthority: '',
    isDemoRate: false,
  });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [rRows, cRows, wRows] = await Promise.all([
        mbmcApi.listRates(false),
        mbmcApi.listClaims({ facilityId: selectedFacilityId || undefined }),
        hasPerm('ASHA_VIEW') ? mbmcApi.listAshas({ facilityId: selectedFacilityId || undefined }) : Promise.resolve([]),
      ]);
      setRates(Array.isArray(rRows) ? rRows : []);
      setClaims(Array.isArray(cRows) ? cRows : []);
      setWorkers(Array.isArray(wRows) ? wRows : []);
    } catch (e) {
      toast.error(e.message);
    } finally {
      setLoading(false);
    }
  }, [selectedFacilityId, hasPerm, toast]);

  useEffect(() => {
    load();
  }, [load]);

  const canVerify = hasPerm('INCENTIVE_VERIFY');
  const canMoApprove = hasPerm('INCENTIVE_APPROVE');
  const canAccountsApprove = hasPerm('INCENTIVE_ACCOUNTS_APPROVE');
  const canManageRates = hasPerm('INCENTIVE_RATE_MANAGE');
  const canAnyApprove = canVerify || canMoApprove || canAccountsApprove;

  const stageCounts = useMemo(() => {
    const counts = { DRAFT: 0, VERIFIED: 0, MO_APPROVED: 0, ACCOUNTS_APPROVED: 0, EXPORTED: 0, PAID: 0 };
    let eligibleToApprove = 0;
    claims.forEach((c) => {
      if (counts[c.status] !== undefined) counts[c.status] += 1;
      if (
        (c.status === 'DRAFT' && canVerify) ||
        (c.status === 'VERIFIED' && canMoApprove) ||
        (c.status === 'MO_APPROVED' && canAccountsApprove)
      ) {
        eligibleToApprove += 1;
      }
    });
    const totalPayable = claims
      .filter((c) => c.status !== 'REJECTED')
      .reduce((acc, c) => acc + Number(c.netAmount || 0), 0);
    return { ...counts, eligibleToApprove, totalPayable };
  }, [claims, canVerify, canMoApprove, canAccountsApprove]);

  async function handleCreateRate(e) {
    e.preventDefault();
    try {
      await mbmcApi.createRateVersion({ ...rateForm, amount: Number(rateForm.amount) });
      toast.success('New incentive rate saved');
      setRateModal(false);
      load();
    } catch (err) {
      toast.error(err.message);
    }
  }

  async function handleCalculateAll(e) {
    e.preventDefault();
    setBusyBatch(true);
    try {
      const res = await mbmcApi.calculateAllClaims({
        claimPeriod: batchPeriod,
        facilityId: selectedFacilityId || undefined,
      });
      const count = res?.generatedCount ?? res?.createdCount ?? res?.count ?? 0;
      toast.success(
        count > 0
          ? `Generated ${count} monthly claim${count === 1 ? '' : 's'} for ${batchPeriod}`
          : `All active ASHAs already have claims for ${batchPeriod}`,
      );
      setCalcModal(false);
      load();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusyBatch(false);
    }
  }

  async function handleCalculateSingle(e) {
    e.preventDefault();
    setBusyBatch(true);
    try {
      const res = await mbmcApi.calculateClaim(calcForm);
      toast.success(`Claim ${res.claimNumber} created (₹${res.grossAmount})`);
      setCalcModal(false);
      load();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusyBatch(false);
    }
  }

  async function handleApproveAll(idsOnly = null) {
    setBusyBatch(true);
    try {
      const res = await mbmcApi.approveAllClaims({
        claimIds: idsOnly && idsOnly.length > 0 ? idsOnly : undefined,
        facilityId: selectedFacilityId || undefined,
      });
      const count = res?.approvedCount ?? res?.updatedCount ?? 0;
      toast.success(count > 0 ? `Approved ${count} eligible claim${count === 1 ? '' : 's'}` : 'No eligible claims ready for your approval');
      setSelectedIds([]);
      load();
    } catch (e) {
      toast.error(e.message);
    } finally {
      setBusyBatch(false);
    }
  }

  async function transition(claim, targetStatus, customReason = null) {
    try {
      await mbmcApi.transitionClaim(claim.id, targetStatus, customReason);
      toast.success(`${claim.claimNumber} → ${CLAIM_STAGE_LABELS[targetStatus] || targetStatus}`);
      load();
    } catch (e) {
      toast.error(e.message);
    }
  }

  async function submitReject(e) {
    e.preventDefault();
    if (!rejectTarget || !rejectReason.trim()) return;
    await transition(rejectTarget, 'REJECTED', rejectReason.trim());
    setRejectTarget(null);
    setRejectReason('');
  }

  async function openDetail(id) {
    try {
      setClaimDetail(await mbmcApi.claimDetail(id));
    } catch (e) {
      toast.error(e.message);
    }
  }

  if (loading) return <LoadingBlock />;

  return (
    <div>
      <style>{`
        @media (max-width: 640px) {
          .mbmc-kpi-grid-2 { grid-template-columns: repeat(2, minmax(0, 1fr)) !important; }
        }
      `}</style>
      <PageHeader
        title="Incentive Approvals"
        subtitle="Monthly ASHA claims, rates, and approvals."
        actions={
          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', width: '100%' }}>
            <button type="button" onClick={load} style={touchBtn('secondary')}>
              <RefreshCw size={15} /> Refresh
            </button>
            {canVerify && (
              <button
                type="button"
                onClick={() => {
                  setCalcMode('all');
                  setCalcModal(true);
                }}
                style={touchBtn('secondary')}
              >
                <Sparkles size={15} /> Calculate Claims
              </button>
            )}
            {canAnyApprove && selectedIds.length > 0 && (
              <button type="button" disabled={busyBatch} onClick={() => handleApproveAll(selectedIds)} style={touchBtn('primary')}>
                <CheckCircle2 size={15} /> Approve Selected ({selectedIds.length})
              </button>
            )}
            {canAnyApprove && (
              <button
                type="button"
                disabled={busyBatch || stageCounts.eligibleToApprove === 0}
                onClick={() => handleApproveAll(null)}
                style={touchBtn('primary', {
                  backgroundColor: stageCounts.eligibleToApprove === 0 ? '#94A3B8' : '#047857',
                  borderColor: stageCounts.eligibleToApprove === 0 ? '#94A3B8' : '#047857',
                })}
              >
                <CheckCircle2 size={15} /> Approve All ({stageCounts.eligibleToApprove})
              </button>
            )}
            {canManageRates && (
              <button type="button" onClick={() => setRateModal(true)} style={touchBtn('secondary')}>
                <Plus size={15} /> Add Rate
              </button>
            )}
          </div>
        }
      />

      {/* Plain-language Approval Pipeline Strip */}
      <div
        className="mbmc-kpi-grid-2"
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))',
          gap: '10px',
          marginBottom: '16px',
        }}
      >
        <StatCard label="Pending Review" value={stageCounts.DRAFT} tone={stageCounts.DRAFT > 0 ? 'amber' : 'slate'} />
        <StatCard label="MO Approval" value={stageCounts.VERIFIED} tone={stageCounts.VERIFIED > 0 ? 'blue' : 'slate'} />
        <StatCard label="Accounts" value={stageCounts.MO_APPROVED} tone={stageCounts.MO_APPROVED > 0 ? 'teal' : 'slate'} />
        <StatCard
          label="Paid"
          value={stageCounts.PAID}
          hint={`Payable: ₹${stageCounts.totalPayable.toLocaleString('en-IN')}`}
          tone="green"
        />
      </div>

      <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginBottom: '14px' }}>
        <button type="button" onClick={() => setTab('claims')} style={touchBtn(tab === 'claims' ? 'primary' : 'secondary')}>
          <Award size={15} /> Claims ({claims.length})
        </button>
        <button type="button" onClick={() => setTab('rates')} style={touchBtn(tab === 'rates' ? 'primary' : 'secondary')}>
          Rates ({rates.length})
        </button>
      </div>

      {tab === 'claims' ? (
        <Panel
          title="ASHA Incentive Claims"
          subtitle="Pending Review → MO Approval → Accounts → Paid"
          noPadding
        >
          <DataTable
            selectable={canAnyApprove}
            selectedIds={selectedIds}
            onSelectionChange={setSelectedIds}
            bulkActions={
              canAnyApprove && (
                <button type="button" disabled={busyBatch} onClick={() => handleApproveAll(selectedIds)} style={touchBtn('primary')}>
                  <CheckCircle2 size={14} /> Approve Selected ({selectedIds.length})
                </button>
              )
            }
            columns={[
              { key: 'claimNumber', label: 'Claim No', render: (r) => <strong>{r.claimNumber}</strong> },
              {
                key: 'ashaWorkerName',
                label: 'ASHA Worker',
                render: (r) => (
                  <div>
                    <div style={{ fontWeight: 700 }}>{r.ashaWorkerName || 'ASHA Worker'}</div>
                    <div style={{ fontSize: '12px', color: '#64748B' }}>{r.facilityName || r.ashaWorkerPhone}</div>
                  </div>
                ),
              },
              { key: 'claimPeriod', label: 'Month' },
              {
                key: 'netAmount',
                label: 'Amount (₹)',
                align: 'right',
                render: (r) => <strong>₹{Number(r.netAmount || 0).toLocaleString('en-IN', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}</strong>,
              },
              {
                key: 'status',
                label: 'Stage',
                render: (r) => <StatusBadge label={CLAIM_STAGE_LABELS[r.status] || r.status} tone={CLAIM_STAGE_TONES[r.status] || 'slate'} raw />,
              },
              {
                key: 'actions',
                label: 'Actions',
                render: (r) => (
                  <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                    <button type="button" onClick={() => openDetail(r.id)} style={touchBtn('secondary')}>
                      Breakup
                    </button>
                    {r.status === 'DRAFT' && canVerify && (
                      <button type="button" onClick={() => transition(r, 'VERIFIED')} style={touchBtn('primary')}>
                        Verify
                      </button>
                    )}
                    {r.status === 'VERIFIED' && canMoApprove && (
                      <button type="button" onClick={() => transition(r, 'MO_APPROVED')} style={touchBtn('primary')}>
                        Approve
                      </button>
                    )}
                    {r.status === 'MO_APPROVED' && canAccountsApprove && (
                      <button type="button" onClick={() => transition(r, 'ACCOUNTS_APPROVED')} style={touchBtn('primary')}>
                        Approve
                      </button>
                    )}
                    {r.status === 'ACCOUNTS_APPROVED' && canAccountsApprove && (
                      <button type="button" onClick={() => transition(r, 'EXPORTED')} style={touchBtn('secondary')}>
                        Send Pay
                      </button>
                    )}
                    {r.status === 'EXPORTED' && canAccountsApprove && (
                      <button type="button" onClick={() => transition(r, 'PAID')} style={touchBtn('primary')}>
                        Mark Paid
                      </button>
                    )}
                    {!['PAID', 'REJECTED'].includes(r.status) && canVerify && (
                      <button
                        type="button"
                        onClick={() => {
                          setRejectTarget(r);
                          setRejectReason('');
                        }}
                        style={touchBtn('danger')}
                      >
                        Return
                      </button>
                    )}
                  </div>
                ),
              },
            ]}
            rows={claims}
          />
        </Panel>
      ) : (
        <Panel title="Task Rate List" subtitle="Official per-activity payment rates" noPadding>
          <DataTable
            columns={[
              { key: 'taskName', label: 'Activity', render: (r) => <strong>{r.taskName || r.taskCode}</strong> },
              { key: 'scheme', label: 'Scheme' },
              { key: 'amount', label: 'Rate (₹)', align: 'right', render: (r) => `₹${Number(r.amount).toFixed(2)}` },
              { key: 'effectiveFrom', label: 'From Date', render: (r) => fmtDate(r.effectiveFrom) },
              { key: 'sourceDocument', label: 'Order Reference' },
              {
                key: 'isDemoRate',
                label: 'Order Status',
                render: (r) => <StatusBadge label={r.isDemoRate ? 'Sample Rate' : 'Official Order'} tone={r.isDemoRate ? 'amber' : 'green'} />,
              },
              {
                key: 'isActive',
                label: 'Active',
                render: (r) => <StatusBadge label={r.isActive ? 'Active' : 'Past Rate'} tone={r.isActive ? 'green' : 'slate'} />,
              },
            ]}
            rows={rates}
          />
        </Panel>
      )}

      <ModalDialog open={calcModal} title="Generate Monthly Incentive Claims" onClose={() => setCalcModal(false)}>
        <div style={{ display: 'flex', gap: '8px', marginBottom: '14px', flexWrap: 'wrap' }}>
          <button type="button" onClick={() => setCalcMode('all')} style={touchBtn(calcMode === 'all' ? 'primary' : 'secondary')}>
            All Active ASHAs
          </button>
          <button type="button" onClick={() => setCalcMode('single')} style={touchBtn(calcMode === 'single' ? 'primary' : 'secondary')}>
            Single ASHA Worker
          </button>
        </div>

        {calcMode === 'all' ? (
          <form onSubmit={handleCalculateAll} style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
            <NoticeBanner tone="info">
              Creates claims for every active ASHA worker in your selected health centre who does not yet have a claim for this month.
            </NoticeBanner>
            <div>
              <label style={labelStyle}>Claim Month (YYYY-MM) *</label>
              <input
                type="month"
                required
                value={batchPeriod}
                onChange={(e) => setBatchPeriod(e.target.value)}
                style={touchInput}
              />
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', flexWrap: 'wrap' }}>
              <button type="button" onClick={() => setCalcModal(false)} style={touchBtn('secondary')}>Cancel</button>
              <button type="submit" disabled={busyBatch} style={touchBtn('primary')}>
                <Sparkles size={15} /> {busyBatch ? 'Generating...' : 'Generate All Claims'}
              </button>
            </div>
          </form>
        ) : (
          <form onSubmit={handleCalculateSingle} style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
            <div>
              <label style={labelStyle}>ASHA Worker *</label>
              <select
                required
                value={calcForm.ashaWorkerPhone}
                onChange={(e) => setCalcForm({ ...calcForm, ashaWorkerPhone: e.target.value })}
                style={touchInput}
              >
                <option value="">Select ASHA...</option>
                {workers.map((w) => (
                  <option key={w.phone} value={w.phone}>{w.name} ({w.phone})</option>
                ))}
              </select>
            </div>
            <div>
              <label style={labelStyle}>Claim Month (YYYY-MM) *</label>
              <input
                type="month"
                required
                value={calcForm.claimPeriod}
                onChange={(e) => setCalcForm({ ...calcForm, claimPeriod: e.target.value })}
                style={touchInput}
              />
            </div>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: '10px', minHeight: '44px', fontSize: '13px', cursor: 'pointer' }}>
              <input
                type="checkbox"
                style={{ width: '18px', height: '18px' }}
                checked={calcForm.includeMonthlyMeeting}
                onChange={(e) => setCalcForm({ ...calcForm, includeMonthlyMeeting: e.target.checked })}
              />
              Include monthly health centre review meeting
            </label>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', flexWrap: 'wrap' }}>
              <button type="button" onClick={() => setCalcModal(false)} style={touchBtn('secondary')}>Cancel</button>
              <button type="submit" disabled={busyBatch} style={touchBtn('primary')}>Generate Claim</button>
            </div>
          </form>
        )}
      </ModalDialog>

      <ModalDialog open={rateModal} title="Add Approved Incentive Rate" onClose={() => setRateModal(false)}>
        <form onSubmit={handleCreateRate} style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: '10px' }}>
            <div>
              <label style={labelStyle}>Task Code *</label>
              <input required value={rateForm.taskCode} onChange={(e) => setRateForm({ ...rateForm, taskCode: e.target.value })} style={touchInput} />
            </div>
            <div>
              <label style={labelStyle}>Amount (₹) *</label>
              <input required type="number" step="0.01" value={rateForm.amount} onChange={(e) => setRateForm({ ...rateForm, amount: e.target.value })} style={touchInput} />
            </div>
          </div>
          <div>
            <label style={labelStyle}>Activity Description *</label>
            <input required value={rateForm.taskName} onChange={(e) => setRateForm({ ...rateForm, taskName: e.target.value })} placeholder="e.g. Pregnant Mother Home Follow-up" style={touchInput} />
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: '10px' }}>
            <div>
              <label style={labelStyle}>Effective Date *</label>
              <input required type="date" value={rateForm.effectiveFrom} onChange={(e) => setRateForm({ ...rateForm, effectiveFrom: e.target.value })} style={touchInput} />
            </div>
            <div>
              <label style={labelStyle}>Approved By *</label>
              <input required value={rateForm.approvingAuthority} onChange={(e) => setRateForm({ ...rateForm, approvingAuthority: e.target.value })} placeholder="e.g. Medical Health Officer" style={touchInput} />
            </div>
          </div>
          <div>
            <label style={labelStyle}>Order / Circular Reference *</label>
            <input required value={rateForm.sourceDocument} onChange={(e) => setRateForm({ ...rateForm, sourceDocument: e.target.value })} placeholder="e.g. MBMC Health Order #2026-14" style={touchInput} />
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', flexWrap: 'wrap' }}>
            <button type="button" onClick={() => setRateModal(false)} style={touchBtn('secondary')}>Cancel</button>
            <button type="submit" style={touchBtn('primary')}>Save Rate</button>
          </div>
        </form>
      </ModalDialog>

      <ModalDialog open={Boolean(rejectTarget)} title={`Return Claim ${rejectTarget?.claimNumber || ''}`} onClose={() => setRejectTarget(null)}>
        <form onSubmit={submitReject} style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
          <div>
            <label style={labelStyle}>Reason for Return *</label>
            <input required value={rejectReason} onChange={(e) => setRejectReason(e.target.value)} placeholder="e.g. Need updated visit count" style={touchInput} />
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
            <button type="button" onClick={() => setRejectTarget(null)} style={touchBtn('secondary')}>Cancel</button>
            <button type="submit" style={touchBtn('danger')}>Return Claim</button>
          </div>
        </form>
      </ModalDialog>

      <ModalDialog open={Boolean(claimDetail)} title={`Claim Breakup — ${claimDetail?.claim?.claim_number || ''}`} onClose={() => setClaimDetail(null)} width="720px">
        {claimDetail && (
          <DataTable
            columns={[
              { key: 'taskCode', label: 'Activity', render: (r) => formatSettingFieldLabel(r.taskCode) },
              { key: 'quantity', label: 'Verified Count', align: 'right' },
              { key: 'unitRate', label: 'Approved Rate', align: 'right', render: (r) => `₹${Number(r.unitRate).toFixed(2)}` },
              { key: 'lineAmount', label: 'Amount', align: 'right', render: (r) => <strong>₹{Number(r.lineAmount).toFixed(2)}</strong> },
              { key: 'formulaExplanation', label: 'Details' },
            ]}
            rows={claimDetail.lines || []}
          />
        )}
      </ModalDialog>
    </div>
  );
}

export function MbmcInventoryPage() {
  const { user, selectedFacilityId, facilities, hasPerm } = useMbmc();
  const toast = useToast();
  const [data, setData] = useState({ stock: [], ledger: [], items: [] });
  const [workers, setWorkers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [invTab, setInvTab] = useState('overview'); // 'overview' | 'issue' | 'receive' | 'history'
  const [stockFilter, setStockFilter] = useState('ALL'); // 'ALL' | 'LOW' | 'OUT' | 'EXPIRING'
  const [stockSearch, setStockSearch] = useState('');
  const [historyFilter, setHistoryFilter] = useState('ALL');
  const [manualPhoneMode, setManualPhoneMode] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [form, setForm] = useState({
    itemId: '',
    facilityId: '',
    batchId: '',
    txType: 'ISSUE_TO_ASHA',
    quantity: 10,
    batchNumber: '',
    expiryDate: '',
    recipientWorkerPhone: '',
    reason: '',
  });

  const defaultFacilityId = String(selectedFacilityId || user?.facilityId || facilities[0]?.id || '');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [invRes, wRows] = await Promise.all([
        mbmcApi.inventoryOverview(selectedFacilityId),
        hasPerm('ASHA_VIEW') ? mbmcApi.listAshas({ facilityId: selectedFacilityId || undefined }) : Promise.resolve([]),
      ]);
      setData(invRes || { stock: [], ledger: [], items: [] });
      setWorkers(Array.isArray(wRows) ? wRows : []);
    } catch (e) {
      toast.error(e.message);
    } finally {
      setLoading(false);
    }
  }, [selectedFacilityId, hasPerm, toast]);

  useEffect(() => {
    load();
  }, [load]);

  const stockSummary = useMemo(() => summarizeInventoryStock(data.stock), [data.stock]);

  const effectiveFormFacilityId = String(form.facilityId || defaultFacilityId);

  const availableBatches = useMemo(() => {
    if (form.txType === 'RECEIPT') return [];
    const targetFac = effectiveFormFacilityId;
    const targetItem = String(form.itemId || '');
    return (data.stock || []).filter((b) => {
      if (targetFac && String(b.facilityId || '') !== targetFac) return false;
      if (targetItem && String(b.itemId || '') !== targetItem) return false;
      if (Number(b.quantityOnHand || 0) <= 0) return false;
      return true;
    });
  }, [data.stock, form.txType, effectiveFormFacilityId, form.itemId]);

  const selectedBatch = useMemo(
    () => availableBatches.find((b) => String(b.batchId) === String(form.batchId)) || null,
    [availableBatches, form.batchId],
  );

  const modalWorkers = useMemo(() => {
    const targetFac = effectiveFormFacilityId;
    const scoped = targetFac
      ? workers.filter((w) => String(w.facilityId || '') === targetFac)
      : workers;
    return scoped.length > 0 ? scoped : workers;
  }, [workers, effectiveFormFacilityId]);

  const workerNameByPhone = useMemo(() => {
    const map = new Map();
    workers.forEach((w) => {
      if (w?.phone) map.set(String(w.phone).slice(-10), w.name);
    });
    return map;
  }, [workers]);

  const filteredStock = useMemo(() => {
    const q = stockSearch.trim().toLowerCase();
    return (data.stock || []).filter((r) => {
      const meta = getBatchStockMeta(r);
      if (stockFilter === 'LOW' && !meta.isLowStock) return false;
      if (stockFilter === 'OUT' && !meta.isOutOfStock) return false;
      if (stockFilter === 'EXPIRING' && !meta.isExpiringSoon && !meta.isExpired) return false;
      if (!q) return true;
      return (
        String(r.itemName || '').toLowerCase().includes(q) ||
        String(r.facilityName || '').toLowerCase().includes(q) ||
        String(r.batchNumber || '').toLowerCase().includes(q)
      );
    });
  }, [data.stock, stockFilter, stockSearch]);

  const filteredHistory = useMemo(() => {
    return (data.ledger || []).filter((r) => {
      if (historyFilter === 'ALL') return true;
      if (historyFilter === 'OTHER') return !['ISSUE_TO_ASHA', 'RECEIPT'].includes(r.txType);
      return r.txType === historyFilter;
    });
  }, [data.ledger, historyFilter]);

  function switchToTab(nextTab, prefill = {}) {
    setManualPhoneMode(false);
    const defaultTx = nextTab === 'receive' ? 'RECEIPT' : 'ISSUE_TO_ASHA';
    setForm({
      itemId: prefill.itemId != null ? String(prefill.itemId) : '',
      facilityId: prefill.facilityId != null ? String(prefill.facilityId) : defaultFacilityId,
      batchId: prefill.batchId != null ? String(prefill.batchId) : '',
      txType: prefill.txType || defaultTx,
      quantity: prefill.quantity ?? 10,
      batchNumber: '',
      expiryDate: '',
      recipientWorkerPhone: '',
      reason: prefill.reason || '',
    });
    setInvTab(nextTab);
  }

  function updateForm(patch) {
    setForm((prev) => {
      const next = { ...prev, ...patch };
      if (patch.txType !== undefined || patch.facilityId !== undefined || patch.itemId !== undefined) {
        if (next.txType === 'RECEIPT') {
          next.batchId = '';
        } else if (next.batchId) {
          const stillValid = (data.stock || []).some((b) => {
            if (String(b.batchId) !== String(next.batchId)) return false;
            const fac = String(next.facilityId || defaultFacilityId);
            if (fac && String(b.facilityId || '') !== fac) return false;
            if (next.itemId && String(b.itemId || '') !== String(next.itemId)) return false;
            return Number(b.quantityOnHand || 0) > 0;
          });
          if (!stillValid) next.batchId = '';
        }
      }
      if (patch.txType !== undefined && patch.txType !== 'ISSUE_TO_ASHA') {
        next.recipientWorkerPhone = '';
      }
      return next;
    });
  }

  async function handleTx(e) {
    e.preventDefault();
    setSubmitting(true);
    try {
      await mbmcApi.postInventoryTx({
        ...form,
        itemId: Number(form.itemId),
        facilityId: Number(effectiveFormFacilityId),
        batchId: form.batchId ? Number(form.batchId) : null,
        quantity: Number(form.quantity),
        recipientWorkerPhone: form.txType === 'ISSUE_TO_ASHA' ? form.recipientWorkerPhone : undefined,
      });
      toast.success(
        form.txType === 'ISSUE_TO_ASHA'
          ? 'Kit issued to ASHA worker'
          : form.txType === 'RECEIPT'
          ? 'New stock added'
          : 'Stock updated',
      );
      await load();
      setInvTab('overview');
    } catch (err) {
      toast.error(err.message);
    } finally {
      setSubmitting(false);
    }
  }

  const isDeductionTx = ['ISSUE_TO_ASHA', 'WRITE_OFF', 'TRANSFER'].includes(form.txType);

  if (loading) return <LoadingBlock />;
  return (
    <div>
      <style>{`
        @media (max-width: 640px) {
          .mbmc-inv-kpis { grid-template-columns: repeat(2, minmax(0, 1fr)) !important; }
        }
      `}</style>
      <PageHeader
        title="Supplies & Kits"
        subtitle="Check stock, issue kits to ASHA workers, and log supplier deliveries"
        actions={
          <button type="button" onClick={load} style={touchBtn('secondary')}>
            <RefreshCw size={15} /> Refresh
          </button>
        }
      />

      {/* 4 Direct Task Tabs */}
      <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginBottom: '16px' }}>
        <button type="button" onClick={() => setInvTab('overview')} style={touchBtn(invTab === 'overview' ? 'primary' : 'secondary')}>
          <Boxes size={15} /> Stock Overview ({data.stock.length})
        </button>
        {hasPerm('INVENTORY_MANAGE') && (
          <>
            <button type="button" onClick={() => switchToTab('issue', { txType: 'ISSUE_TO_ASHA' })} style={touchBtn(invTab === 'issue' ? 'primary' : 'secondary')}>
              <Send size={15} /> Issue Kits to ASHA
            </button>
            <button type="button" onClick={() => switchToTab('receive', { txType: 'RECEIPT' })} style={touchBtn(invTab === 'receive' ? 'primary' : 'secondary')}>
              <Plus size={15} /> Receive / Adjust Stock
            </button>
          </>
        )}
        <button type="button" onClick={() => setInvTab('history')} style={touchBtn(invTab === 'history' ? 'primary' : 'secondary')}>
          <Clock size={15} /> Activity History ({data.ledger.length})
        </button>
      </div>

      {/* Live Stock KPI Strip */}
      <div
        className="mbmc-inv-kpis"
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(145px, 1fr))',
          gap: '10px',
          marginBottom: '16px',
        }}
      >
        <StatCard label="In Stock" value={stockSummary.inStock} icon={PackageCheck} tone="green" onClick={() => { setInvTab('overview'); setStockFilter('ALL'); }} />
        <StatCard label="Low Stock" value={stockSummary.lowStock} icon={AlertTriangle} tone={stockSummary.lowStock > 0 ? 'amber' : 'slate'} onClick={() => { setInvTab('overview'); setStockFilter('LOW'); }} />
        <StatCard label="Out of Stock" value={stockSummary.outOfStock} icon={PackageX} tone={stockSummary.outOfStock > 0 ? 'red' : 'slate'} onClick={() => { setInvTab('overview'); setStockFilter('OUT'); }} />
        <StatCard label="Expiring / Expired" value={stockSummary.expiringOrExpired} icon={Clock} tone={stockSummary.expiringOrExpired > 0 ? 'red' : 'slate'} onClick={() => { setInvTab('overview'); setStockFilter('EXPIRING'); }} />
      </div>

      {invTab === 'overview' && (
        <Panel
          title="Current Supplies & Kits"
          subtitle="Click Issue Kit or Restock directly on any item"
          right={
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', alignItems: 'center' }}>
              <select
                aria-label="Filter stock status"
                value={stockFilter}
                onChange={(e) => setStockFilter(e.target.value)}
                style={{ ...touchInput, width: '165px' }}
              >
                <option value="ALL">All Statuses</option>
                <option value="LOW">Low Stock Only</option>
                <option value="EXPIRING">Expiring Soon</option>
                <option value="OUT">Out of Stock</option>
              </select>
              <input
                type="search"
                placeholder="Search kit, centre, or batch..."
                value={stockSearch}
                onChange={(e) => setStockSearch(e.target.value)}
                style={{ ...touchInput, width: '210px' }}
              />
            </div>
          }
          noPadding
        >
          <DataTable
            columns={[
              { key: 'itemName', label: 'Supply / Kit', render: (r) => <strong>{r.itemName}</strong> },
              { key: 'facilityName', label: 'Health Centre' },
              { key: 'batchNumber', label: 'Batch' },
              { key: 'expiryDate', label: 'Expiry', render: (r) => fmtDate(r.expiryDate) },
              {
                key: 'quantityOnHand',
                label: 'Available',
                align: 'right',
                render: (r) => {
                  const meta = getBatchStockMeta(r);
                  return (
                    <strong style={{ color: meta.isOutOfStock ? '#B91C1C' : meta.isLowStock ? '#B45309' : '#0F172A' }}>
                      {r.quantityOnHand} {r.unit}
                    </strong>
                  );
                },
              },
              {
                key: 'alerts',
                label: 'Status',
                render: (r) => {
                  const meta = getBatchStockMeta(r);
                  return (
                    <div style={{ display: 'flex', gap: '4px', flexWrap: 'wrap' }}>
                      {meta.badges.map((b) => (
                        <StatusBadge key={b.label} label={b.label} tone={b.tone} raw />
                      ))}
                    </div>
                  );
                },
              },
              ...(hasPerm('INVENTORY_MANAGE')
                ? [
                    {
                      key: 'actions',
                      label: 'Quick Action',
                      render: (r) => (
                        <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                          {Number(r.quantityOnHand || 0) > 0 && (
                            <button
                              type="button"
                              onClick={() =>
                                switchToTab('issue', {
                                  txType: 'ISSUE_TO_ASHA',
                                  facilityId: r.facilityId,
                                  itemId: r.itemId,
                                  batchId: r.batchId,
                                })
                              }
                              style={touchBtn('primary')}
                            >
                              Issue Kit
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() =>
                              switchToTab('receive', {
                                txType: 'RECEIPT',
                                facilityId: r.facilityId,
                                itemId: r.itemId,
                              })
                            }
                            style={touchBtn('secondary')}
                          >
                            Restock
                          </button>
                        </div>
                      ),
                    },
                  ]
                : []),
            ]}
            rows={filteredStock}
          />
        </Panel>
      )}

      {(invTab === 'issue' || invTab === 'receive') && hasPerm('INVENTORY_MANAGE') && (
        <Panel
          title={invTab === 'issue' ? 'Issue Supplies / Kits to ASHA Worker' : 'Receive Supplier Stock or Update Count'}
          subtitle={
            invTab === 'issue'
              ? 'Select the health centre, kit batch, quantity, and receiving ASHA worker'
              : 'Record new supplies arriving from municipal store / supplier or fix batch count'
          }
        >
          <form onSubmit={handleTx} style={{ display: 'flex', flexDirection: 'column', gap: '14px', maxWidth: '720px' }}>
            {invTab === 'receive' && (
              <div>
                <label style={labelStyle}>Update Type *</label>
                <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                  {[
                    { key: 'RECEIPT', label: 'New Supplier Delivery' },
                    { key: 'RETURN', label: 'Return to Store' },
                    { key: 'ADJUSTMENT', label: 'Count Correction' },
                    { key: 'WRITE_OFF', label: 'Damaged / Expired' },
                  ].map((opt) => (
                    <button
                      key={opt.key}
                      type="button"
                      onClick={() => updateForm({ txType: opt.key })}
                      style={touchBtn(form.txType === opt.key ? 'primary' : 'secondary')}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: '12px' }}>
              <div>
                <label style={labelStyle}>Health Centre *</label>
                <select
                  required
                  disabled={!user?.departmentWide && Boolean(user?.facilityId)}
                  value={effectiveFormFacilityId}
                  onChange={(e) => updateForm({ facilityId: e.target.value })}
                  style={touchInput}
                >
                  <option value="">Select Health Centre</option>
                  {facilities.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
                </select>
              </div>
              <div>
                <label style={labelStyle}>Supply / Kit *</label>
                <select required value={form.itemId} onChange={(e) => updateForm({ itemId: e.target.value })} style={touchInput}>
                  <option value="">Select Supply / Kit</option>
                  {data.items.map((it) => <option key={it.id} value={it.id}>{it.name}</option>)}
                </select>
              </div>
              <div>
                <label style={labelStyle}>Quantity *</label>
                <input
                  required
                  type="number"
                  min={1}
                  max={isDeductionTx && selectedBatch ? Number(selectedBatch.quantityOnHand) : undefined}
                  value={form.quantity}
                  onChange={(e) => updateForm({ quantity: e.target.value })}
                  style={touchInput}
                />
              </div>
            </div>

            {form.txType === 'RECEIPT' ? (
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: '12px' }}>
                <div>
                  <label style={labelStyle}>Batch Number</label>
                  <input value={form.batchNumber} onChange={(e) => updateForm({ batchNumber: e.target.value })} placeholder="e.g. BMC-2026-A4" style={touchInput} />
                </div>
                <div>
                  <label style={labelStyle}>Expiry Date</label>
                  <input type="date" value={form.expiryDate} onChange={(e) => updateForm({ expiryDate: e.target.value })} style={touchInput} />
                </div>
              </div>
            ) : (
              <div>
                <label style={labelStyle}>Select Batch *</label>
                <select
                  required
                  value={form.batchId}
                  onChange={(e) => {
                    const chosenId = e.target.value;
                    const chosen = availableBatches.find((b) => String(b.batchId) === String(chosenId));
                    updateForm({
                      batchId: chosenId,
                      itemId: !form.itemId && chosen ? String(chosen.itemId) : form.itemId,
                    });
                  }}
                  style={touchInput}
                >
                  <option value="">{availableBatches.length > 0 ? 'Select Batch...' : 'No in-stock batches available'}</option>
                  {availableBatches.map((b) => (
                    <option key={b.batchId} value={b.batchId}>
                      {b.itemName} · Batch {b.batchNumber} ({b.quantityOnHand} {b.unit} left{b.expiryDate ? ` · Exp ${fmtDate(b.expiryDate)}` : ''})
                    </option>
                  ))}
                </select>
                {availableBatches.length === 0 && (
                  <div style={{ fontSize: '12px', color: '#B45309', marginTop: '4px' }}>
                    No in-stock batches match this centre &amp; kit. Switch to Receive Stock to add supply first.
                  </div>
                )}
              </div>
            )}

            {form.txType === 'ISSUE_TO_ASHA' && (
              <div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '5px', gap: '8px' }}>
                  <label style={{ ...labelStyle, marginBottom: 0 }}>Receiving ASHA Worker *</label>
                  {hasPerm('ASHA_VIEW') && modalWorkers.length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        setManualPhoneMode((m) => !m);
                        updateForm({ recipientWorkerPhone: '' });
                      }}
                      style={{
                        background: 'none',
                        border: 'none',
                        padding: 0,
                        fontSize: '12px',
                        fontWeight: 700,
                        color: '#0F766E',
                        cursor: 'pointer',
                      }}
                    >
                      {manualPhoneMode ? 'Pick from list' : 'Enter mobile manually'}
                    </button>
                  )}
                </div>
                {hasPerm('ASHA_VIEW') && modalWorkers.length > 0 && !manualPhoneMode ? (
                  <select
                    required
                    value={form.recipientWorkerPhone}
                    onChange={(e) => updateForm({ recipientWorkerPhone: e.target.value })}
                    style={touchInput}
                  >
                    <option value="">Select ASHA Worker...</option>
                    {modalWorkers.map((w) => (
                      <option key={w.phone} value={w.phone}>{w.name} ({w.villageName || 'Field Beat'})</option>
                    ))}
                  </select>
                ) : (
                  <input
                    required
                    type="tel"
                    value={form.recipientWorkerPhone}
                    onChange={(e) => updateForm({ recipientWorkerPhone: e.target.value })}
                    placeholder="ASHA mobile number"
                    style={touchInput}
                  />
                )}
              </div>
            )}

            <div>
              <label style={labelStyle}>{form.txType === 'RECEIPT' ? 'Supplier / Delivery Note *' : 'Note / Purpose *'}</label>
              <input
                required
                value={form.reason}
                onChange={(e) => updateForm({ reason: e.target.value })}
                placeholder={form.txType === 'RECEIPT' ? 'e.g. BMC Central Medical Store Challan #412' : 'e.g. Monthly field kit distribution'}
                style={touchInput}
              />
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', flexWrap: 'wrap' }}>
              <button type="button" onClick={() => setInvTab('overview')} style={touchBtn('secondary')}>Back to Stock</button>
              <button type="submit" disabled={submitting} style={touchBtn('primary')}>
                {submitting
                  ? 'Saving...'
                  : form.txType === 'ISSUE_TO_ASHA'
                  ? 'Issue Kit to ASHA'
                  : 'Save Stock Update'}
              </button>
            </div>
          </form>
        </Panel>
      )}

      {invTab === 'history' && (
        <Panel
          title="Supplies & Kits Activity History"
          right={
            <select
              aria-label="Filter stock history"
              value={historyFilter}
              onChange={(e) => setHistoryFilter(e.target.value)}
              style={{ ...touchInput, width: '190px' }}
            >
              <option value="ALL">All Updates</option>
              <option value="ISSUE_TO_ASHA">Issued to ASHA</option>
              <option value="RECEIPT">New Stock Received</option>
              <option value="OTHER">Returns &amp; Write-Offs</option>
            </select>
          }
          noPadding
        >
          <DataTable
            columns={[
              { key: 'createdAt', label: 'When', render: (r) => fmtDateTime(r.createdAt) },
              {
                key: 'txType',
                label: 'Action',
                render: (r) => (
                  <StatusBadge
                    label={TX_TYPE_LABELS[r.txType] || r.txType}
                    tone={r.txType === 'RECEIPT' ? 'green' : r.txType === 'ISSUE_TO_ASHA' ? 'blue' : 'amber'}
                    raw
                  />
                ),
              },
              { key: 'itemName', label: 'Supply / Kit', render: (r) => <strong>{r.itemName}</strong> },
              { key: 'batchNumber', label: 'Batch' },
              { key: 'quantityDelta', label: 'Qty Change', align: 'right' },
              {
                key: 'reason',
                label: 'Details',
                render: (r) => {
                  const ashaName = r.recipientWorkerPhone ? workerNameByPhone.get(String(r.recipientWorkerPhone).slice(-10)) : null;
                  return (
                    <div>
                      <div>{r.reason || '—'}</div>
                      {r.recipientWorkerPhone && (
                        <div style={{ fontSize: '11.5px', color: '#0F766E', fontWeight: 600 }}>
                          Issued to: {ashaName || r.recipientWorkerPhone}
                        </div>
                      )}
                    </div>
                  );
                },
              },
              { key: 'performedBy', label: 'Updated By' },
            ]}
            rows={filteredHistory}
          />
        </Panel>
      )}
    </div>
  );
}

export function MbmcReportsPage() {
  const { selectedFacilityId, hasPerm } = useMbmc();
  const toast = useToast();
  const [reportKey, setReportKey] = useState('master_summary');
  const [dimension, setDimension] = useState('facility'); // 'facility' | 'asha'
  const [master, setMaster] = useState(null);
  const [report, setReport] = useState(null);
  const [loading, setLoading] = useState(true);

  const [drillContext, setDrillContext] = useState(null); // { dimension, entityId, metric, rowTitle }
  const [drillData, setDrillData] = useState(null);
  const [drillLoading, setDrillLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      if (reportKey === 'master_summary') {
        setMaster(await mbmcApi.masterSummaryReport(selectedFacilityId));
      } else {
        setReport(await mbmcApi.report(reportKey, selectedFacilityId));
      }
    } catch (e) {
      toast.error(e.message);
    } finally {
      setLoading(false);
    }
  }, [reportKey, selectedFacilityId, toast]);

  useEffect(() => {
    load();
  }, [load]);

  const masterRows = useMemo(() => {
    if (!master) return [];
    return dimension === 'asha' ? (master.byAsha || []) : (master.byFacility || []);
  }, [master, dimension]);

  const masterTotals = useMemo(() => {
    return masterRows.reduce(
      (acc, r) => ({
        ashas: acc.ashas + Number(r.ashaCount || 0),
        areas: acc.areas + Number(r.areaCount || 0),
        families: acc.families + Number(r.familyCount || 0),
        housesDue: acc.housesDue + Number(r.housesDue || 0),
        pregnant: acc.pregnant + Number(r.pregnantCount || 0),
        highRisk: acc.highRisk + Number(r.highRiskPregCount || 0),
        children: acc.children + Number(r.childUnder5Count || 0),
        confirmed: acc.confirmed + Number(r.visitsCompleted || 0) + Number(r.activitiesCompleted || 0),
        pending: acc.pending + Number(r.visitsPendingConfirm || 0) + Number(r.activitiesPending || 0),
        incentives: acc.incentives + Number(r.incentiveTotalInr || 0),
      }),
      { ashas: 0, areas: 0, families: 0, housesDue: 0, pregnant: 0, highRisk: 0, children: 0, confirmed: 0, pending: 0, incentives: 0 },
    );
  }, [masterRows]);

  async function openDrilldown(row, metric = 'all') {
    const ctx = {
      dimension,
      entityId: row.id,
      metric,
      rowTitle: row.name,
    };
    setDrillContext(ctx);
    setDrillLoading(true);
    try {
      const res = await mbmcApi.reportDrilldown({
        dimension,
        entityId: row.id,
        metric,
        facilityId: selectedFacilityId || undefined,
      });
      setDrillData(res);
    } catch (e) {
      toast.error(e.message);
      setDrillData(null);
    } finally {
      setDrillLoading(false);
    }
  }

  async function switchDrillMetric(nextMetric) {
    if (!drillContext) return;
    setDrillContext({ ...drillContext, metric: nextMetric });
    setDrillLoading(true);
    try {
      const res = await mbmcApi.reportDrilldown({
        dimension: drillContext.dimension,
        entityId: drillContext.entityId,
        metric: nextMetric,
        facilityId: selectedFacilityId || undefined,
      });
      setDrillData(res);
    } catch (e) {
      toast.error(e.message);
    } finally {
      setDrillLoading(false);
    }
  }

  function handleDownloadMasterPdf() {
    if (reportKey === 'master_summary') {
      const totalAshasLabel = `${masterTotals.ashas} ASHAs · ${masterTotals.areas} Areas`;
      downloadFormattedMbmcPdf({
        title: `Master Summary Report (${dimension === 'asha' ? 'By ASHA Worker' : 'By Health Centre'})`,
        subtitle: 'Coverage, Maternal & Child Care, Work & Incentives',
        scopeLabel: master?.scope || 'All MBMC Health Centres',
        generatedAt: fmtDateTime(master?.generatedAt || new Date().toISOString()),
        summaryPairs: [
          { label: 'Total Families', value: masterTotals.families },
          { label: 'Due Visits', value: masterTotals.housesDue },
          { label: 'Pregnant Mothers', value: `${masterTotals.pregnant} (${masterTotals.highRisk} HR)` },
          { label: 'Incentive Due', value: `Rs. ${masterTotals.incentives.toLocaleString('en-IN')}` },
        ],
        columns: [
          { key: 'name', label: dimension === 'asha' ? 'ASHA Worker' : 'Health Centre', pdfRender: (r) => `${r.name}${r.secondaryLabel ? ` (${r.secondaryLabel})` : ''}` },
          { key: 'ashaCount', label: 'ASHAs / Areas', align: 'right', pdfRender: (r) => `${r.ashaCount ?? 0} ASHAs · ${r.areaCount ?? 0} Areas` },
          { key: 'familyCount', label: 'Families', align: 'right' },
          { key: 'housesDue', label: 'Due Visits', align: 'right' },
          { key: 'pregnantCount', label: 'Pregnant (HR)', align: 'right', pdfRender: (r) => `${r.pregnantCount ?? 0} (${r.highRiskPregCount ?? 0} HR)` },
          { key: 'childUnder5Count', label: 'Children (<5)', align: 'right' },
          { key: 'visitsCompleted', label: 'Confirmed Work', align: 'right', pdfRender: (r) => Number(r.visitsCompleted || 0) + Number(r.activitiesCompleted || 0) },
          { key: 'visitsPendingConfirm', label: 'Pending Work', align: 'right', pdfRender: (r) => Number(r.visitsPendingConfirm || 0) + Number(r.activitiesPending || 0) },
          { key: 'incentiveTotalInr', label: 'Incentives (Rs.)', align: 'right', pdfRender: (r) => Number(r.incentiveTotalInr || 0).toLocaleString('en-IN') },
        ],
        rows: masterRows,
        totalsRow: [
          'Cumulative Total',
          totalAshasLabel,
          masterTotals.families,
          masterTotals.housesDue,
          `${masterTotals.pregnant} (${masterTotals.highRisk} HR)`,
          masterTotals.children,
          masterTotals.confirmed,
          masterTotals.pending,
          `Rs. ${masterTotals.incentives.toLocaleString('en-IN')}`,
        ],
        footerTotals: [
          { label: 'Total Families', value: masterTotals.families },
          { label: 'Due Visits', value: masterTotals.housesDue },
          { label: 'Pregnant (HR)', value: `${masterTotals.pregnant} (${masterTotals.highRisk} HR)` },
          { label: 'Children (<5)', value: masterTotals.children },
          { label: 'Incentives', value: `Rs. ${masterTotals.incentives.toLocaleString('en-IN')}` },
        ],
        filename: `mbmc_master_summary_${dimension}_${new Date().toISOString().slice(0, 10)}.pdf`,
      });
      toast.success('Formatted PDF downloaded');
      return;
    }
    const secRows = report?.rows || [];
    const baseSecCols = secRows.length > 0 ? Object.keys(secRows[0]).map((k) => ({ key: k, label: k })) : [];
    const secTotals = computePdfCumulativeTotals(baseSecCols, secRows);
    const summableSet = new Set(secTotals?.summableKeys || []);
    const secCols = baseSecCols.map((c) => (summableSet.has(c.key) ? { ...c, align: 'right' } : c));
    downloadFormattedMbmcPdf({
      title: report?.metadata?.title || 'Operational Health Report',
      scopeLabel: report?.metadata?.scope || 'All MBMC Centres',
      generatedAt: fmtDateTime(report?.metadata?.generatedAt || new Date().toISOString()),
      summaryPairs: [{ label: 'Total Rows', value: secRows.length }],
      columns: secCols,
      rows: secRows,
      totalsRow: secTotals?.totalsRow || null,
      footerTotals: secTotals?.footerTotals || null,
      filename: `mbmc_${reportKey}_${new Date().toISOString().slice(0, 10)}.pdf`,
    });
    toast.success('Formatted PDF downloaded');
  }

  function handleDownloadDrilldownPdf() {
    if (!drillContext) return;
    const rows = drillData?.rows || [];
    const summaryPairs = Object.entries(drillData?.summary || {}).map(([k, v]) => ({
      label: formatSettingFieldLabel(k),
      value: typeof v === 'number' && k.toLowerCase().includes('inr') ? `Rs. ${v.toLocaleString('en-IN')}` : String(v ?? 0),
    }));
    const drillTotals = computePdfCumulativeTotals(drillColumns, rows);
    const summableSet = new Set(drillTotals?.summableKeys || []);
    const pdfCols = drillColumns.map((c) => (summableSet.has(c.key) ? { ...c, align: 'right' } : c));
    const safeName = String(drillContext.rowTitle || 'report').toLowerCase().replace(/[^a-z0-9]+/g, '_');
    downloadFormattedMbmcPdf({
      title: drillData?.title || `${drillContext.rowTitle} — Detailed Report`,
      subtitle: drillData?.subtitle || '',
      scopeLabel: drillContext.rowTitle,
      generatedAt: fmtDateTime(new Date().toISOString()),
      summaryPairs,
      columns: pdfCols,
      rows,
      totalsRow: drillTotals?.totalsRow || null,
      footerTotals: drillTotals?.footerTotals?.length ? drillTotals.footerTotals : summaryPairs,
      filename: `mbmc_${safeName}_${drillContext.metric || 'all'}_${new Date().toISOString().slice(0, 10)}.pdf`,
    });
    toast.success('Formatted PDF downloaded');
  }

  function handleExportMasterCsv() {
    if (!masterRows.length) return;
    const flat = masterRows.map((r) => ({
      'Name / Area': r.name,
      Details: r.secondaryLabel || '',
      ASHAs: r.ashaCount ?? 0,
      Areas: r.areaCount ?? 0,
      Families: r.familyCount ?? 0,
      'Pregnant Mothers': r.pregnantCount ?? 0,
      'High Risk Pregnancies': r.highRiskPregCount ?? 0,
      'Children (<5)': r.childUnder5Count ?? 0,
      'Confirmed Work': Number(r.visitsCompleted || 0) + Number(r.activitiesCompleted || 0),
      'Pending Work': Number(r.visitsPendingConfirm || 0) + Number(r.activitiesPending || 0),
      'Incentive Due (INR)': Number(r.incentiveTotalInr || 0),
    }));
    exportRowsToCsv(`mbmc_master_summary_${dimension}_${new Date().toISOString().slice(0, 10)}.csv`, flat);
    toast.success('Excel (CSV) downloaded');
  }

  async function handleExportSecondaryCsv() {
    try {
      if (hasPerm('REPORT_EXPORT')) {
        const res = await mbmcApi.exportReport(reportKey, selectedFacilityId);
        exportRowsToCsv(`mbmc_${reportKey}_${new Date().toISOString().slice(0, 10)}.csv`, res.rows || []);
      } else {
        exportRowsToCsv(`mbmc_${reportKey}_${new Date().toISOString().slice(0, 10)}.csv`, report?.rows || []);
      }
      toast.success('Excel (CSV) downloaded');
    } catch (e) {
      toast.error(e.message);
    }
  }

  function handleExportDrilldownCsv() {
    if (!drillData?.rows?.length) return;
    const safeName = String(drillContext?.rowTitle || 'report').toLowerCase().replace(/[^a-z0-9]+/g, '_');
    exportRowsToCsv(`mbmc_${safeName}_${drillContext?.metric || 'all'}_${new Date().toISOString().slice(0, 10)}.csv`, drillData.rows);
    toast.success('Excel (CSV) downloaded');
  }

  const secondaryCols = report?.rows?.length > 0
    ? Object.keys(report.rows[0]).map((k) => ({ key: k, label: k }))
    : [];

  const drillColumns = useMemo(() => {
    if (Array.isArray(drillData?.columns) && drillData.columns.length > 0) {
      return drillData.columns.map((c) => (typeof c === 'string' ? { key: c, label: c } : c));
    }
    if (drillData?.rows?.length > 0) {
      return Object.keys(drillData.rows[0]).map((k) => ({ key: k, label: k }));
    }
    return [];
  }, [drillData]);

  const drillTotals = useMemo(
    () => computePdfCumulativeTotals(drillColumns, drillData?.rows || []),
    [drillColumns, drillData],
  );

  const metricBtnStyle = {
    background: '#F8FAFC',
    border: '1px solid #E2E8F0',
    borderRadius: '8px',
    padding: '6px 10px',
    fontWeight: 700,
    fontSize: '13px',
    color: '#0F172A',
    cursor: 'pointer',
    minHeight: '36px',
    minWidth: '52px',
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    gap: '4px',
  };

  return (
    <div className={drillContext ? 'mbmc-has-modal-print' : 'mbmc-page-print'}>
      <style>{`
        .mbmc-reports-actions { display: flex; gap: 8px; flex-wrap: wrap; width: 100%; }
        .mbmc-reports-tabs { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 14px; }
        .mbmc-reports-dim-toggle { display: flex; gap: 6px; flex-wrap: wrap; }
        .mbmc-reports-kpis { display: grid; grid-template-columns: repeat(auto-fit, minmax(155px, 1fr)); gap: 10px; margin-bottom: 16px; }
        .mbmc-drill-actions { display: flex; flex-wrap: wrap; gap: 8px; }
        .mbmc-drill-meta { text-align: right; font-size: 12px; color: #475569; }
        .mbmc-drill-summary { display: grid; grid-template-columns: repeat(auto-fit, minmax(145px, 1fr)); gap: 10px; margin-bottom: 14px; }
        .mbmc-mobile-metric-tile {
          background: #F8FAFC;
          border: 1px solid #E2E8F0;
          border-radius: 8px;
          padding: 8px 10px;
          text-align: left;
          cursor: pointer;
          display: flex;
          flex-direction: column;
          gap: 2px;
          min-width: 0;
        }
        @media (max-width: 640px) {
          .mbmc-reports-actions { display: grid; grid-template-columns: 1fr 1fr; }
          .mbmc-reports-actions > :first-child { grid-column: 1 / -1; }
          .mbmc-reports-actions button { width: 100%; justify-content: center; padding: 8px 10px !important; font-size: 12.5px !important; }
          .mbmc-reports-tabs { display: grid; grid-template-columns: 1fr 1fr; }
          .mbmc-reports-tabs > :first-child { grid-column: 1 / -1; }
          .mbmc-reports-tabs button { width: 100%; justify-content: center; padding: 8px 10px !important; font-size: 12.5px !important; }
          .mbmc-reports-dim-toggle { display: grid; grid-template-columns: 1fr 1fr; width: 100%; }
          .mbmc-reports-dim-toggle button { width: 100%; justify-content: center; padding: 8px 8px !important; font-size: 12px !important; }
          .mbmc-reports-kpis { grid-template-columns: repeat(2, minmax(0, 1fr)); }
          .mbmc-pdf-modal-backdrop { padding: 6px !important; }
          .mbmc-pdf-modal-box { max-height: 96dvh !important; border-radius: 10px !important; }
          .mbmc-pdf-scroll-body { padding: 12px !important; }
          .mbmc-drill-actions { display: grid; grid-template-columns: 1fr 1fr; width: 100%; }
          .mbmc-drill-actions > :last-child { grid-column: 1 / -1; }
          .mbmc-drill-actions button { width: 100%; justify-content: center; min-height: 40px !important; font-size: 12.5px !important; }
          .mbmc-drill-meta { text-align: left; }
          .mbmc-drill-summary { grid-template-columns: repeat(2, minmax(0, 1fr)); }
        }
        @media print {
          @page { size: A4; margin: 12mm; }
          .mbmc-no-print { display: none !important; }
          .mbmc-has-modal-print .mbmc-main-report-area { display: none !important; }
          .mbmc-pdf-modal-backdrop {
            position: static !important;
            inset: auto !important;
            background: #FFFFFF !important;
            padding: 0 !important;
            display: block !important;
          }
          .mbmc-pdf-modal-box {
            max-width: 100% !important;
            max-height: none !important;
            border: none !important;
            box-shadow: none !important;
            overflow: visible !important;
          }
          .mbmc-pdf-scroll-body {
            overflow: visible !important;
            padding: 0 !important;
          }
          .mbmc-table-desktop { display: block !important; overflow: visible !important; }
          .mbmc-cards-mobile { display: none !important; }
          table { page-break-inside: auto; font-size: 11px !important; }
          tr { page-break-inside: avoid; }
        }
      `}</style>

      <div className="mbmc-main-report-area">
        <div className="mbmc-no-print">
          <PageHeader
            title="Reports & PDF"
            subtitle="Tap any centre, worker, or number for a printable PDF breakdown."
            actions={
              <div className="mbmc-reports-actions">
                <button type="button" onClick={handleDownloadMasterPdf} style={touchBtn('primary')}>
                  <Download size={15} /> Download PDF
                </button>
                <button
                  type="button"
                  onClick={reportKey === 'master_summary' ? handleExportMasterCsv : handleExportSecondaryCsv}
                  style={touchBtn('secondary')}
                >
                  <Download size={15} /> Download Excel
                </button>
                <button type="button" onClick={load} style={touchBtn('secondary')}>
                  <RefreshCw size={15} /> Refresh
                </button>
              </div>
            }
          />

          <div className="mbmc-reports-tabs">
            {REPORT_TYPES.map((rt) => (
              <button
                key={rt.key}
                type="button"
                onClick={() => setReportKey(rt.key)}
                style={touchBtn(reportKey === rt.key ? 'primary' : 'secondary')}
              >
                <FileSpreadsheet size={14} /> {rt.label}
              </button>
            ))}
          </div>
        </div>

        {/* Printable Official Letterhead Header */}
        <div
          style={{
            backgroundColor: '#FFFFFF',
            border: '1px solid #E2E8F0',
            borderRadius: '10px',
            padding: '14px 16px',
            marginBottom: '14px',
            display: 'flex',
            flexWrap: 'wrap',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: '10px',
          }}
        >
          <div style={{ minWidth: 0, flex: '1 1 240px' }}>
            <div style={{ fontSize: '11px', fontWeight: 700, color: '#0F766E', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
              MBMC · Public Health Department
            </div>
            <div style={{ fontSize: '16.5px', fontWeight: 800, color: '#0F172A', marginTop: '2px', overflowWrap: 'anywhere' }}>
              {reportKey === 'master_summary'
                ? `Master Summary (${dimension === 'asha' ? 'By ASHA Worker' : 'By Health Centre'})`
                : report?.metadata?.title || 'Operational Health Report'}
            </div>
            <div style={{ fontSize: '12px', color: '#64748B', marginTop: '2px', overflowWrap: 'anywhere' }}>
              Scope: <strong>{reportKey === 'master_summary' ? (master?.scope || 'All MBMC Centres') : (report?.metadata?.scope || 'All MBMC Centres')}</strong>
              {' · '}Generated: {fmtDateTime(reportKey === 'master_summary' ? master?.generatedAt : report?.metadata?.generatedAt)}
            </div>
          </div>

          {reportKey === 'master_summary' && (
            <div className="mbmc-no-print mbmc-reports-dim-toggle">
              <button type="button" onClick={() => setDimension('facility')} style={touchBtn(dimension === 'facility' ? 'primary' : 'secondary')}>
                <Building2 size={14} /> By Health Centre
              </button>
              <button type="button" onClick={() => setDimension('asha')} style={touchBtn(dimension === 'asha' ? 'primary' : 'secondary')}>
                <Users size={14} /> By ASHA Worker
              </button>
            </div>
          )}
        </div>

        {reportKey === 'master_summary' ? (
          <>
            <div className="mbmc-reports-kpis">
              <StatCard label="Total Families" value={masterTotals.families} hint={`${masterTotals.housesDue} due visits`} tone="teal" />
              <StatCard
                label="Pregnant Mothers"
                value={masterTotals.pregnant}
                hint={masterTotals.highRisk > 0 ? `${masterTotals.highRisk} High Risk` : 'All monitored'}
                tone={masterTotals.highRisk > 0 ? 'red' : 'blue'}
              />
              <StatCard label="Children <5" value={masterTotals.children} tone="blue" />
              <StatCard
                label="Incentive Due"
                value={`₹${masterTotals.incentives.toLocaleString('en-IN')}`}
                hint={`${masterTotals.confirmed} done · ${masterTotals.pending} pending`}
                tone="green"
              />
            </div>

            <Panel
              title={dimension === 'asha' ? 'ASHA-wise Summary' : 'Health Centre Summary'}
              subtitle="Tap any row or number for detailed PDF"
              noPadding
            >
              {loading ? (
                <LoadingBlock />
              ) : masterRows.length === 0 ? (
                <div style={{ padding: '28px 16px', textAlign: 'center', color: '#64748B', fontSize: '13.5px' }}>
                  No records match your filters.
                </div>
              ) : (
                <>
                  {/* Desktop Master Summary Table with Cumulative Total Footer */}
                  <div className="mbmc-table-desktop" style={{ overflowX: 'auto' }}>
                    <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '13px' }}>
                      <thead>
                        <tr style={{ backgroundColor: '#F8FAFC', borderBottom: '1px solid #E2E8F0' }}>
                          <th style={{ textAlign: 'left', padding: '10px 14px', fontSize: '11.5px', fontWeight: 700, color: '#475569', textTransform: 'uppercase' }}>
                            {dimension === 'asha' ? 'ASHA Worker / Area' : 'Health Centre / Area'}
                          </th>
                          <th style={{ textAlign: 'left', padding: '10px 14px', fontSize: '11.5px', fontWeight: 700, color: '#475569', textTransform: 'uppercase' }}>
                            {dimension === 'asha' ? 'Coverage' : 'ASHAs / Areas'}
                          </th>
                          <th style={{ textAlign: 'right', padding: '10px 14px', fontSize: '11.5px', fontWeight: 700, color: '#475569', textTransform: 'uppercase' }}>Families</th>
                          <th style={{ textAlign: 'right', padding: '10px 14px', fontSize: '11.5px', fontWeight: 700, color: '#475569', textTransform: 'uppercase' }}>Due Visits</th>
                          <th style={{ textAlign: 'right', padding: '10px 14px', fontSize: '11.5px', fontWeight: 700, color: '#475569', textTransform: 'uppercase' }}>Pregnant</th>
                          <th style={{ textAlign: 'right', padding: '10px 14px', fontSize: '11.5px', fontWeight: 700, color: '#475569', textTransform: 'uppercase' }}>Children &lt;5</th>
                          <th style={{ textAlign: 'right', padding: '10px 14px', fontSize: '11.5px', fontWeight: 700, color: '#475569', textTransform: 'uppercase' }}>Confirmed</th>
                          <th style={{ textAlign: 'right', padding: '10px 14px', fontSize: '11.5px', fontWeight: 700, color: '#475569', textTransform: 'uppercase' }}>Pending</th>
                          <th style={{ textAlign: 'right', padding: '10px 14px', fontSize: '11.5px', fontWeight: 700, color: '#475569', textTransform: 'uppercase' }}>Incentive Due</th>
                          <th style={{ textAlign: 'left', padding: '10px 14px', fontSize: '11.5px', fontWeight: 700, color: '#475569', textTransform: 'uppercase' }}>PDF</th>
                        </tr>
                      </thead>
                      <tbody>
                        {masterRows.map((r, idx) => {
                          const confirmed = Number(r.visitsCompleted || 0) + Number(r.activitiesCompleted || 0);
                          const pending = Number(r.visitsPendingConfirm || 0) + Number(r.activitiesPending || 0);
                          const due = Number(r.housesDue || 0);
                          return (
                            <tr
                              key={r.id ?? idx}
                              onClick={() => openDrilldown(r, 'all')}
                              style={{
                                borderBottom: '1px solid #F1F5F9',
                                cursor: 'pointer',
                                backgroundColor: idx % 2 === 1 ? '#FCFDFF' : '#FFFFFF',
                              }}
                            >
                              <td style={{ padding: '11px 14px', verticalAlign: 'middle' }}>
                                <div style={{ fontWeight: 700, color: '#0F172A' }}>{r.name}</div>
                                <div style={{ fontSize: '12px', color: '#64748B' }}>{r.secondaryLabel || 'MBMC Health'}</div>
                              </td>
                              <td style={{ padding: '11px 14px', verticalAlign: 'middle', color: '#334155' }}>
                                {dimension === 'asha'
                                  ? (r.secondaryLabel || `${r.areaCount ?? 1} Area`)
                                  : `${r.ashaCount ?? 0} ASHAs · ${r.areaCount ?? 0} Areas`}
                              </td>
                              <td style={{ padding: '11px 14px', textAlign: 'right', verticalAlign: 'middle' }}>
                                <button type="button" onClick={(e) => { e.stopPropagation(); openDrilldown(r, 'families'); }} style={metricBtnStyle}>
                                  {r.familyCount ?? 0}
                                </button>
                              </td>
                              <td style={{ padding: '11px 14px', textAlign: 'right', verticalAlign: 'middle' }}>
                                <button
                                  type="button"
                                  onClick={(e) => { e.stopPropagation(); openDrilldown(r, 'families'); }}
                                  style={{
                                    ...metricBtnStyle,
                                    backgroundColor: due > 0 ? '#FEF2F2' : '#F8FAFC',
                                    borderColor: due > 0 ? '#FECACA' : '#E2E8F0',
                                    color: due > 0 ? '#B91C1C' : '#475569',
                                  }}
                                >
                                  {due}
                                </button>
                              </td>
                              <td style={{ padding: '11px 14px', textAlign: 'right', verticalAlign: 'middle' }}>
                                <button type="button" onClick={(e) => { e.stopPropagation(); openDrilldown(r, 'pregnant'); }} style={metricBtnStyle}>
                                  <span>{r.pregnantCount ?? 0}</span>
                                  {Number(r.highRiskPregCount || 0) > 0 && (
                                    <span style={{ fontSize: '10.5px', color: '#B91C1C', fontWeight: 800 }}>
                                      ({r.highRiskPregCount} HR)
                                    </span>
                                  )}
                                </button>
                              </td>
                              <td style={{ padding: '11px 14px', textAlign: 'right', verticalAlign: 'middle' }}>
                                <button type="button" onClick={(e) => { e.stopPropagation(); openDrilldown(r, 'children'); }} style={metricBtnStyle}>
                                  {r.childUnder5Count ?? 0}
                                </button>
                              </td>
                              <td style={{ padding: '11px 14px', textAlign: 'right', verticalAlign: 'middle' }}>
                                <button
                                  type="button"
                                  onClick={(e) => { e.stopPropagation(); openDrilldown(r, 'visits'); }}
                                  style={{ ...metricBtnStyle, backgroundColor: '#ECFDF5', borderColor: '#A7F3D0', color: '#065F46' }}
                                >
                                  {confirmed}
                                </button>
                              </td>
                              <td style={{ padding: '11px 14px', textAlign: 'right', verticalAlign: 'middle' }}>
                                <button
                                  type="button"
                                  onClick={(e) => { e.stopPropagation(); openDrilldown(r, 'activities'); }}
                                  style={{
                                    ...metricBtnStyle,
                                    backgroundColor: pending > 0 ? '#FFFBEB' : '#F8FAFC',
                                    borderColor: pending > 0 ? '#FDE68A' : '#E2E8F0',
                                    color: pending > 0 ? '#92400E' : '#475569',
                                  }}
                                >
                                  {pending}
                                </button>
                              </td>
                              <td style={{ padding: '11px 14px', textAlign: 'right', verticalAlign: 'middle' }}>
                                <button
                                  type="button"
                                  onClick={(e) => { e.stopPropagation(); openDrilldown(r, 'incentives'); }}
                                  style={{ ...metricBtnStyle, backgroundColor: '#F0F9FF', borderColor: '#BAE6FD', color: '#075985' }}
                                >
                                  ₹{Number(r.incentiveTotalInr || 0).toLocaleString('en-IN')}
                                </button>
                              </td>
                              <td style={{ padding: '11px 14px', verticalAlign: 'middle' }} onClick={(e) => e.stopPropagation()}>
                                <button type="button" onClick={() => openDrilldown(r, 'all')} style={touchBtn('secondary')}>
                                  <Printer size={14} /> PDF
                                </button>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                      <tfoot>
                        <tr style={{ backgroundColor: '#F0FDFA', borderTop: '2px solid #99F6E4', fontWeight: 800, color: '#0F172A' }}>
                          <td style={{ padding: '12px 14px' }}>Cumulative Total</td>
                          <td style={{ padding: '12px 14px', color: '#115E59' }}>
                            {masterTotals.ashas} ASHAs · {masterTotals.areas} Areas
                          </td>
                          <td style={{ padding: '12px 14px', textAlign: 'right' }}>{masterTotals.families}</td>
                          <td style={{ padding: '12px 14px', textAlign: 'right', color: masterTotals.housesDue > 0 ? '#B91C1C' : '#0F172A' }}>
                            {masterTotals.housesDue}
                          </td>
                          <td style={{ padding: '12px 14px', textAlign: 'right' }}>
                            {masterTotals.pregnant} ({masterTotals.highRisk} HR)
                          </td>
                          <td style={{ padding: '12px 14px', textAlign: 'right' }}>{masterTotals.children}</td>
                          <td style={{ padding: '12px 14px', textAlign: 'right', color: '#065F46' }}>{masterTotals.confirmed}</td>
                          <td style={{ padding: '12px 14px', textAlign: 'right', color: '#92400E' }}>{masterTotals.pending}</td>
                          <td style={{ padding: '12px 14px', textAlign: 'right', color: '#075985' }}>
                            ₹{masterTotals.incentives.toLocaleString('en-IN')}
                          </td>
                          <td style={{ padding: '12px 14px', fontSize: '12px', color: '#115E59' }}>
                            {masterRows.length} rows
                          </td>
                        </tr>
                      </tfoot>
                    </table>
                  </div>

                  {/* Mobile Cards (<=768px) with all metrics + Cumulative Total Summary Card */}
                  <div className="mbmc-cards-mobile" style={{ padding: '10px', flexDirection: 'column', gap: '10px' }}>
                    {masterRows.map((r, idx) => {
                      const confirmed = Number(r.visitsCompleted || 0) + Number(r.activitiesCompleted || 0);
                      const pending = Number(r.visitsPendingConfirm || 0) + Number(r.activitiesPending || 0);
                      const due = Number(r.housesDue || 0);
                      return (
                        <div
                          key={r.id ?? idx}
                          onClick={() => openDrilldown(r, 'all')}
                          style={{
                            backgroundColor: '#FFFFFF',
                            border: '1px solid #E2E8F0',
                            borderRadius: '12px',
                            padding: '12px',
                            display: 'flex',
                            flexDirection: 'column',
                            gap: '10px',
                            cursor: 'pointer',
                            boxShadow: '0 1px 2px rgba(15, 23, 42, 0.04)',
                          }}
                        >
                          <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: '8px' }}>
                            <div style={{ minWidth: 0, flex: 1 }}>
                              <div style={{ fontSize: '14.5px', fontWeight: 800, color: '#0F172A', overflowWrap: 'anywhere' }}>{r.name}</div>
                              <div style={{ fontSize: '12px', color: '#64748B', marginTop: '2px' }}>
                                {dimension === 'asha'
                                  ? (r.secondaryLabel || `${r.areaCount ?? 1} Area`)
                                  : `${r.ashaCount ?? 0} ASHAs · ${r.areaCount ?? 0} Areas`}
                              </div>
                            </div>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                openDrilldown(r, 'all');
                              }}
                              style={{ ...touchBtn('secondary'), minHeight: '38px', padding: '6px 10px', fontSize: '12px', flexShrink: 0 }}
                            >
                              <Printer size={13} /> PDF
                            </button>
                          </div>

                          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: '6px' }}>
                            <button
                              type="button"
                              onClick={(e) => { e.stopPropagation(); openDrilldown(r, 'families'); }}
                              className="mbmc-mobile-metric-tile"
                            >
                              <span style={{ fontSize: '10.5px', fontWeight: 700, color: '#64748B', textTransform: 'uppercase' }}>Families</span>
                              <span style={{ fontSize: '15px', fontWeight: 800, color: '#0F172A' }}>{r.familyCount ?? 0}</span>
                            </button>
                            <button
                              type="button"
                              onClick={(e) => { e.stopPropagation(); openDrilldown(r, 'families'); }}
                              className="mbmc-mobile-metric-tile"
                              style={{
                                background: due > 0 ? '#FEF2F2' : '#F8FAFC',
                                borderColor: due > 0 ? '#FECACA' : '#E2E8F0',
                              }}
                            >
                              <span style={{ fontSize: '10.5px', fontWeight: 700, color: '#64748B', textTransform: 'uppercase' }}>Due Visits</span>
                              <span style={{ fontSize: '15px', fontWeight: 800, color: due > 0 ? '#B91C1C' : '#0F172A' }}>{due}</span>
                            </button>
                            <button
                              type="button"
                              onClick={(e) => { e.stopPropagation(); openDrilldown(r, 'pregnant'); }}
                              className="mbmc-mobile-metric-tile"
                            >
                              <span style={{ fontSize: '10.5px', fontWeight: 700, color: '#64748B', textTransform: 'uppercase' }}>Pregnant</span>
                              <span style={{ fontSize: '15px', fontWeight: 800, color: '#0F172A' }}>
                                {r.pregnantCount ?? 0}
                                {Number(r.highRiskPregCount || 0) > 0 && (
                                  <span style={{ fontSize: '11px', color: '#B91C1C', marginLeft: '4px' }}>({r.highRiskPregCount} HR)</span>
                                )}
                              </span>
                            </button>
                            <button
                              type="button"
                              onClick={(e) => { e.stopPropagation(); openDrilldown(r, 'children'); }}
                              className="mbmc-mobile-metric-tile"
                            >
                              <span style={{ fontSize: '10.5px', fontWeight: 700, color: '#64748B', textTransform: 'uppercase' }}>Children &lt;5</span>
                              <span style={{ fontSize: '15px', fontWeight: 800, color: '#0F172A' }}>{r.childUnder5Count ?? 0}</span>
                            </button>
                            <button
                              type="button"
                              onClick={(e) => { e.stopPropagation(); openDrilldown(r, 'visits'); }}
                              className="mbmc-mobile-metric-tile"
                              style={{ background: '#ECFDF5', borderColor: '#A7F3D0' }}
                            >
                              <span style={{ fontSize: '10.5px', fontWeight: 700, color: '#065F46', textTransform: 'uppercase' }}>Confirmed</span>
                              <span style={{ fontSize: '15px', fontWeight: 800, color: '#065F46' }}>{confirmed}</span>
                            </button>
                            <button
                              type="button"
                              onClick={(e) => { e.stopPropagation(); openDrilldown(r, 'activities'); }}
                              className="mbmc-mobile-metric-tile"
                              style={{
                                background: pending > 0 ? '#FFFBEB' : '#F8FAFC',
                                borderColor: pending > 0 ? '#FDE68A' : '#E2E8F0',
                              }}
                            >
                              <span style={{ fontSize: '10.5px', fontWeight: 700, color: pending > 0 ? '#92400E' : '#64748B', textTransform: 'uppercase' }}>Pending</span>
                              <span style={{ fontSize: '15px', fontWeight: 800, color: pending > 0 ? '#92400E' : '#0F172A' }}>{pending}</span>
                            </button>
                            <button
                              type="button"
                              onClick={(e) => { e.stopPropagation(); openDrilldown(r, 'incentives'); }}
                              className="mbmc-mobile-metric-tile"
                              style={{ gridColumn: '1 / -1', background: '#F0F9FF', borderColor: '#BAE6FD', flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}
                            >
                              <span style={{ fontSize: '11px', fontWeight: 700, color: '#075985', textTransform: 'uppercase' }}>Incentive Due</span>
                              <span style={{ fontSize: '15px', fontWeight: 800, color: '#075985' }}>
                                ₹{Number(r.incentiveTotalInr || 0).toLocaleString('en-IN')}
                              </span>
                            </button>
                          </div>
                        </div>
                      );
                    })}

                    {/* Mobile Cumulative Total Summary Card */}
                    <div
                      style={{
                        backgroundColor: '#F0FDFA',
                        border: '1.5px solid #5EEAD4',
                        borderRadius: '12px',
                        padding: '13px 14px',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: '8px',
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
                        <strong style={{ fontSize: '14px', color: '#0F766E' }}>Cumulative Total</strong>
                        <span style={{ fontSize: '12px', fontWeight: 700, color: '#115E59' }}>
                          {masterTotals.ashas} ASHAs · {masterTotals.areas} Areas
                        </span>
                      </div>
                      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: '8px', fontSize: '12.5px' }}>
                        <div><span style={{ color: '#475569' }}>Families:</span> <strong>{masterTotals.families}</strong></div>
                        <div><span style={{ color: '#475569' }}>Due Visits:</span> <strong style={{ color: masterTotals.housesDue > 0 ? '#B91C1C' : '#0F172A' }}>{masterTotals.housesDue}</strong></div>
                        <div><span style={{ color: '#475569' }}>Pregnant:</span> <strong>{masterTotals.pregnant} ({masterTotals.highRisk} HR)</strong></div>
                        <div><span style={{ color: '#475569' }}>Children &lt;5:</span> <strong>{masterTotals.children}</strong></div>
                        <div><span style={{ color: '#475569' }}>Confirmed:</span> <strong style={{ color: '#065F46' }}>{masterTotals.confirmed}</strong></div>
                        <div><span style={{ color: '#475569' }}>Pending:</span> <strong style={{ color: '#92400E' }}>{masterTotals.pending}</strong></div>
                        <div style={{ gridColumn: '1 / -1', paddingTop: '6px', borderTop: '1px solid #99F6E4', display: 'flex', justifyContent: 'space-between' }}>
                          <span style={{ fontWeight: 700, color: '#115E59' }}>Total Incentive Due</span>
                          <strong style={{ fontSize: '15px', color: '#0F172A' }}>₹{masterTotals.incentives.toLocaleString('en-IN')}</strong>
                        </div>
                      </div>
                    </div>
                  </div>
                </>
              )}
            </Panel>
          </>
        ) : (
          <Panel
            title={REPORT_TYPES.find((t) => t.key === reportKey)?.label || 'Report'}
            subtitle={`${report?.rows?.length ?? 0} rows`}
            noPadding
          >
            {loading ? <LoadingBlock /> : <DataTable columns={secondaryCols} rows={report?.rows || []} />}
          </Panel>
        )}
      </div>

      {/* Detailed Visual PDF Report Modal / Sheet */}
      {drillContext && (
        <div
          className="mbmc-pdf-modal-backdrop"
          role="dialog"
          aria-modal="true"
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              setDrillContext(null);
              setDrillData(null);
            }
          }}
          style={{
            position: 'fixed',
            inset: 0,
            backgroundColor: 'rgba(15, 23, 42, 0.5)',
            zIndex: 90,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '12px',
          }}
        >
          <div
            className="mbmc-pdf-modal-box"
            style={{
              backgroundColor: '#FFFFFF',
              borderRadius: '12px',
              width: '100%',
              maxWidth: '960px',
              maxHeight: '92vh',
              display: 'flex',
              flexDirection: 'column',
              border: '1px solid #CBD5E1',
              boxShadow: '0 22px 48px rgba(15, 23, 42, 0.25)',
              overflow: 'hidden',
            }}
          >
            {/* Top Sticky Controls */}
            <div
              className="mbmc-no-print"
              style={{
                padding: '12px 16px',
                borderBottom: '1px solid #E2E8F0',
                backgroundColor: '#F8FAFC',
                display: 'flex',
                flexWrap: 'wrap',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: '8px',
              }}
            >
              <strong style={{ fontSize: '14px', color: '#0F172A' }}>PDF Report Preview</strong>
              <div className="mbmc-drill-actions">
                <button type="button" onClick={handleDownloadDrilldownPdf} disabled={drillLoading} style={touchBtn('primary')}>
                  <Download size={15} /> Download PDF
                </button>
                <button
                  type="button"
                  disabled={!drillData?.rows?.length}
                  onClick={handleExportDrilldownCsv}
                  style={touchBtn('secondary')}
                >
                  <Download size={15} /> Download Excel
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setDrillContext(null);
                    setDrillData(null);
                  }}
                  style={touchBtn('secondary')}
                  aria-label="Close report modal"
                >
                  <X size={15} /> Close
                </button>
              </div>
            </div>

            {/* Scrollable A4 Printable Sheet */}
            <div className="mbmc-pdf-scroll-body" style={{ padding: '18px', overflowY: 'auto', flex: 1 }}>
              {/* Official Corporation Header */}
              <div
                style={{
                  borderBottom: '2px solid #0F766E',
                  paddingBottom: '12px',
                  marginBottom: '14px',
                  display: 'flex',
                  flexWrap: 'wrap',
                  justifyContent: 'space-between',
                  gap: '10px',
                }}
              >
                <div style={{ minWidth: 0, flex: '1 1 240px' }}>
                  <div style={{ fontSize: '11.5px', fontWeight: 800, color: '#0F766E', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                    MBMC · Public Health Department
                  </div>
                  <h2 style={{ margin: '4px 0 2px', fontSize: '18px', fontWeight: 800, color: '#0F172A', overflowWrap: 'anywhere' }}>
                    {drillData?.title || `${drillContext.rowTitle} — Report`}
                  </h2>
                  <div style={{ fontSize: '12.5px', color: '#475569' }}>
                    {drillData?.subtitle || `${drillContext.dimension === 'asha' ? 'ASHA Worker' : 'Health Centre'} Breakdown`}
                  </div>
                </div>
                <div className="mbmc-drill-meta">
                  <div><strong>Printed:</strong> {fmtDateTime(new Date().toISOString())}</div>
                  <div><strong>Section:</strong> {DRILLDOWN_METRICS.find((m) => m.key === drillContext.metric)?.label || 'All'}</div>
                </div>
              </div>

              {/* Section Switcher Pills (Hidden on Print) */}
              <div className="mbmc-no-print" style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', marginBottom: '14px' }}>
                {DRILLDOWN_METRICS.map((m) => (
                  <button
                    key={m.key}
                    type="button"
                    onClick={() => switchDrillMetric(m.key)}
                    style={{
                      ...touchBtn(drillContext.metric === m.key ? 'primary' : 'secondary'),
                      minHeight: '36px',
                      padding: '5px 10px',
                      fontSize: '12px',
                    }}
                  >
                    {m.label}
                  </button>
                ))}
              </div>

              {drillLoading ? (
                <LoadingBlock text="Preparing report..." />
              ) : (
                <>
                  {drillData?.summary && Object.keys(drillData.summary).length > 0 && (
                    <div className="mbmc-drill-summary">
                      {Object.entries(drillData.summary).map(([k, v]) => (
                        <div
                          key={k}
                          style={{
                            border: '1px solid #E2E8F0',
                            borderRadius: '8px',
                            padding: '10px 12px',
                            backgroundColor: '#F8FAFC',
                          }}
                        >
                          <div style={{ fontSize: '11px', fontWeight: 700, color: '#64748B', textTransform: 'uppercase' }}>
                            {formatSettingFieldLabel(k)}
                          </div>
                          <div style={{ fontSize: '18px', fontWeight: 800, color: '#0F172A', marginTop: '2px' }}>
                            {typeof v === 'number' && k.toLowerCase().includes('inr') ? `₹${v.toLocaleString('en-IN')}` : String(v ?? 0)}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  <div style={{ border: '1px solid #E2E8F0', borderRadius: '8px', overflow: 'hidden' }}>
                    <DataTable
                      paginate={false}
                      emptyText="No records in this section."
                      columns={drillColumns}
                      rows={drillData?.rows || []}
                    />
                  </div>

                  {drillTotals?.footerTotals?.length > 0 && (
                    <div
                      style={{
                        marginTop: '12px',
                        padding: '12px 14px',
                        borderRadius: '8px',
                        backgroundColor: '#F0FDFA',
                        border: '1px solid #99F6E4',
                        display: 'flex',
                        flexWrap: 'wrap',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: '10px',
                      }}
                    >
                      <strong style={{ fontSize: '12.5px', color: '#0F766E', textTransform: 'uppercase' }}>Cumulative Total</strong>
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '14px', fontSize: '13px', color: '#0F172A' }}>
                        {drillTotals.footerTotals.map((ft) => (
                          <span key={ft.label}>
                            <span style={{ color: '#475569' }}>{ft.label}:</span> <strong>{ft.value}</strong>
                          </span>
                        ))}
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export function MbmcAuditPage() {
  const toast = useToast();
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [actor, setActor] = useState('');
  const [action, setAction] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setRows(await mbmcApi.auditLogs({ actor: actor || undefined, action: action || undefined, limit: 200 }));
    } catch (e) {
      toast.error(e.message);
    } finally {
      setLoading(false);
    }
  }, [actor, action, toast]);

  useEffect(() => {
    load();
  }, [load]);

  return (
    <div>
      <PageHeader title="Activity Log" subtitle="History of officer approvals, updates, and downloads." />
      <Panel
        title="Recent Actions"
        right={
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', width: '100%', maxWidth: '380px' }}>
            <input type="search" placeholder="Filter by officer..." value={actor} onChange={(e) => setActor(e.target.value)} style={{ ...touchInput, flex: '1 1 150px' }} />
            <input type="search" placeholder="Filter by action..." value={action} onChange={(e) => setAction(e.target.value)} style={{ ...touchInput, flex: '1 1 150px' }} />
          </div>
        }
        noPadding
      >
        {loading ? (
          <LoadingBlock />
        ) : (
          <DataTable
            columns={[
              { key: 'createdAt', label: 'When', render: (r) => fmtDateTime(r.createdAt) },
              { key: 'actorId', label: 'Officer', render: (r) => `${r.actorId} (${r.actorRole})` },
              { key: 'action', label: 'Action', render: (r) => <StatusBadge label={String(r.action || '').replace(/_/g, ' ')} tone="slate" /> },
              { key: 'entityType', label: 'Record', render: (r) => `${r.entityType} #${r.entityId || '—'}` },
              { key: 'afterSummary', label: 'Details' },
              { key: 'reason', label: 'Note' },
            ]}
            rows={rows}
          />
        )}
      </Panel>
    </div>
  );
}

export function MbmcSettingsPage() {
  const { hasPerm } = useMbmc();
  const toast = useToast();
  const [settings, setSettings] = useState([]);
  const [drafts, setDrafts] = useState({});
  const [loading, setLoading] = useState(true);
  const [savingKey, setSavingKey] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await mbmcApi.settings();
      const list = res.settings || [];
      setSettings(list);
      const parsed = {};
      list.forEach((s) => {
        try {
          parsed[s.settingKey] = JSON.parse(s.valueJson || '{}');
        } catch {
          parsed[s.settingKey] = {};
        }
      });
      setDrafts(parsed);
    } catch (e) {
      toast.error(e.message);
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    load();
  }, [load]);

  function updateField(settingKey, fieldKey, value) {
    setDrafts((prev) => ({
      ...prev,
      [settingKey]: {
        ...(prev[settingKey] || {}),
        [fieldKey]: value,
      },
    }));
  }

  async function saveSetting(settingKey) {
    setSavingKey(settingKey);
    try {
      const payload = JSON.stringify(drafts[settingKey] || {});
      await mbmcApi.updateSetting(settingKey, payload, 'Updated via Department Settings');
      toast.success('Settings saved');
      load();
    } catch (e) {
      toast.error(e.message || 'Could not save settings');
    } finally {
      setSavingKey('');
    }
  }

  if (loading) return <LoadingBlock />;
  const canEdit = hasPerm('SETTINGS_MANAGE');

  return (
    <div>
      <PageHeader
        title="Department Settings"
        subtitle="Manage field alert limits, visit rules, and portal/app languages."
      />

      <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
        {settings.map((s) => {
          const meta = SETTING_META[s.settingKey] || {
            title: formatSettingFieldLabel(s.settingKey),
            subtitle: 'Department configuration options',
            fields: {},
          };
          const obj = drafts[s.settingKey] || {};
          const keys = Array.from(new Set([...Object.keys(meta.fields), ...Object.keys(obj)]));

          return (
            <Panel
              key={s.settingKey}
              title={
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '8px' }}>
                  <Sliders size={16} color="#0F766E" />
                  {meta.title}
                </span>
              }
              subtitle={`${meta.subtitle} · Last updated ${fmtDateTime(s.updatedAt)}`}
              right={
                canEdit && (
                  <button
                    type="button"
                    disabled={savingKey === s.settingKey}
                    onClick={() => saveSetting(s.settingKey)}
                    style={touchBtn('primary')}
                  >
                    <Save size={14} /> {savingKey === s.settingKey ? 'Saving...' : 'Save Settings'}
                  </button>
                )
              }
            >
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: '14px' }}>
                {keys.map((fk) => {
                  const fMeta = meta.fields[fk];
                  const val = obj[fk];
                  const fieldType =
                    fMeta?.type ||
                    (typeof val === 'boolean' ? 'boolean' : typeof val === 'number' ? 'number' : Array.isArray(val) ? 'array' : 'text');
                  const fieldLabel = fMeta?.label || formatSettingFieldLabel(fk);

                  if (fieldType === 'boolean') {
                    const checked = Boolean(val);
                    return (
                      <label
                        key={fk}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: '12px',
                          padding: '12px',
                          borderRadius: '10px',
                          border: '1px solid #E2E8F0',
                          backgroundColor: checked ? '#ECFDF5' : '#F8FAFC',
                          minHeight: '56px',
                          cursor: canEdit ? 'pointer' : 'default',
                        }}
                      >
                        <span style={{ fontSize: '13px', fontWeight: 700, color: '#0F172A' }}>{fieldLabel}</span>
                        <input
                          type="checkbox"
                          disabled={!canEdit}
                          checked={checked}
                          onChange={(e) => updateField(s.settingKey, fk, e.target.checked)}
                          style={{ width: '20px', height: '20px', accentColor: '#0F766E', flexShrink: 0 }}
                        />
                      </label>
                    );
                  }

                  if (fieldType === 'languages') {
                    const arr = Array.isArray(val) ? val : ['en', 'mr'];
                    const toggleLang = (code) => {
                      if (!canEdit) return;
                      const next = arr.includes(code) ? arr.filter((x) => x !== code) : [...arr, code];
                      updateField(s.settingKey, fk, next.length ? next : ['en']);
                    };
                    return (
                      <div key={fk} style={{ padding: '12px', borderRadius: '10px', border: '1px solid #E2E8F0', backgroundColor: '#F8FAFC' }}>
                        <div style={labelStyle}>{fieldLabel}</div>
                        <div style={{ display: 'flex', gap: '12px', flexWrap: 'wrap', marginTop: '6px' }}>
                          {[
                            { code: 'en', name: 'English' },
                            { code: 'mr', name: 'Marathi' },
                          ].map((lang) => (
                            <label key={lang.code} style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', minHeight: '36px', fontSize: '13px', fontWeight: 600 }}>
                              <input
                                type="checkbox"
                                disabled={!canEdit}
                                checked={arr.includes(lang.code)}
                                onChange={() => toggleLang(lang.code)}
                                style={{ width: '18px', height: '18px', accentColor: '#0F766E' }}
                              />
                              {lang.name}
                            </label>
                          ))}
                        </div>
                      </div>
                    );
                  }

                  if (fieldType === 'select' && fMeta?.options) {
                    return (
                      <div key={fk}>
                        <label style={labelStyle}>{fieldLabel}</label>
                        <select
                          disabled={!canEdit}
                          value={String(val ?? fMeta.options[0]?.value ?? '')}
                          onChange={(e) => updateField(s.settingKey, fk, e.target.value)}
                          style={touchInput}
                        >
                          {fMeta.options.map((opt) => (
                            <option key={opt.value} value={opt.value}>{opt.label}</option>
                          ))}
                        </select>
                      </div>
                    );
                  }

                  if (fieldType === 'number') {
                    return (
                      <div key={fk}>
                        <label style={labelStyle}>{fieldLabel}</label>
                        <input
                          type="number"
                          disabled={!canEdit}
                          min={fMeta?.min ?? 0}
                          value={val ?? 0}
                          onChange={(e) => updateField(s.settingKey, fk, Number(e.target.value))}
                          style={touchInput}
                        />
                      </div>
                    );
                  }

                  return (
                    <div key={fk}>
                      <label style={labelStyle}>{fieldLabel}</label>
                      <input
                        type="text"
                        disabled={!canEdit}
                        value={Array.isArray(val) ? val.join(', ') : String(val ?? '')}
                        onChange={(e) => updateField(s.settingKey, fk, e.target.value)}
                        style={touchInput}
                      />
                    </div>
                  );
                })}
              </div>
            </Panel>
          );
        })}
      </div>
    </div>
  );
}
