import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Award,
  Building2,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Plus,
  Printer,
  RefreshCw,
  Save,
  Sliders,
  Sparkles,
  Users,
  X,
} from 'lucide-react';
import { mbmcApi } from '../../api/mbmcClient';
import { useToast } from '../../context/ToastContext';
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
  { key: 'master_summary', label: 'All-in-One Master Report' },
  { key: 'daily_activity', label: 'Daily Field Work' },
  { key: 'household_coverage', label: 'House Coverage' },
  { key: 'incentive_register', label: 'Incentives' },
  { key: 'inventory_ledger', label: 'Medicines & Kits' },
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
      requireGpsForVisitVerification: { label: 'Require 50m GPS Lock for Visit Confirmation', type: 'boolean' },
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

  const stageCounts = useMemo(() => {
    const counts = { DRAFT: 0, VERIFIED: 0, MO_APPROVED: 0, ACCOUNTS_APPROVED: 0, EXPORTED: 0, PAID: 0 };
    claims.forEach((c) => {
      if (counts[c.status] !== undefined) counts[c.status] += 1;
    });
    const eligibleToApprove = claims.filter((c) => !['PAID', 'REJECTED'].includes(c.status)).length;
    const totalPayable = claims
      .filter((c) => c.status !== 'REJECTED')
      .reduce((acc, c) => acc + Number(c.netAmount || 0), 0);
    return { ...counts, eligibleToApprove, totalPayable };
  }, [claims]);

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

  const canAnyApprove = hasPerm('INCENTIVE_VERIFY') || hasPerm('INCENTIVE_APPROVE') || hasPerm('INCENTIVE_ACCOUNTS_APPROVE');

  if (loading) return <LoadingBlock />;

  return (
    <div>
      <PageHeader
        title="Incentive Approvals"
        subtitle="Generate monthly ASHA payout claims from confirmed work and approve them in one tap."
        actions={
          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', width: '100%' }}>
            <button type="button" onClick={load} style={touchBtn('secondary')}>
              <RefreshCw size={15} /> Refresh
            </button>
            {hasPerm('INCENTIVE_VERIFY') && (
              <button
                type="button"
                onClick={() => {
                  setCalcMode('all');
                  setCalcModal(true);
                }}
                style={touchBtn('secondary')}
              >
                <Sparkles size={15} /> Generate Monthly Claims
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
                disabled={busyBatch}
                onClick={() => handleApproveAll(null)}
                style={touchBtn('primary', { backgroundColor: '#047857', borderColor: '#047857' })}
              >
                <CheckCircle2 size={15} /> Approve All Eligible ({stageCounts.eligibleToApprove})
              </button>
            )}
            {hasPerm('INCENTIVE_RATE_MANAGE') && (
              <button type="button" onClick={() => setRateModal(true)} style={touchBtn('secondary')}>
                <Plus size={15} /> Add Rate
              </button>
            )}
          </div>
        }
      />

      {/* Plain-language Approval Pipeline Strip */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))',
          gap: '10px',
          marginBottom: '16px',
        }}
      >
        <StatCard label="Pending Verification" value={stageCounts.DRAFT} tone={stageCounts.DRAFT > 0 ? 'amber' : 'slate'} />
        <StatCard label="MO Approval" value={stageCounts.VERIFIED} tone={stageCounts.VERIFIED > 0 ? 'blue' : 'slate'} />
        <StatCard label="Accounts Approval" value={stageCounts.MO_APPROVED} tone={stageCounts.MO_APPROVED > 0 ? 'teal' : 'slate'} />
        <StatCard
          label="Paid"
          value={stageCounts.PAID}
          hint={`Total Claims: ₹${stageCounts.totalPayable.toLocaleString('en-IN')}`}
          tone="green"
        />
      </div>

      <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginBottom: '14px' }}>
        <button type="button" onClick={() => setTab('claims')} style={touchBtn(tab === 'claims' ? 'primary' : 'secondary')}>
          <Award size={15} /> Claims &amp; Approvals ({claims.length})
        </button>
        <button type="button" onClick={() => setTab('rates')} style={touchBtn(tab === 'rates' ? 'primary' : 'secondary')}>
          Approved Rates ({rates.length})
        </button>
      </div>

      {tab === 'claims' ? (
        <Panel
          title="ASHA Incentive Claims"
          subtitle="Approval steps: Pending Verification → MO Approval → Accounts Approval → Paid"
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
                render: (r) => <StatusBadge label={CLAIM_STAGE_LABELS[r.status] || r.status} tone={CLAIM_STAGE_TONES[r.status] || 'slate'} />,
              },
              {
                key: 'actions',
                label: 'Actions',
                render: (r) => (
                  <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                    <button type="button" onClick={() => openDetail(r.id)} style={touchBtn('secondary')}>
                      View Breakup
                    </button>
                    {r.status === 'DRAFT' && hasPerm('INCENTIVE_VERIFY') && (
                      <button type="button" onClick={() => transition(r, 'VERIFIED')} style={touchBtn('primary')}>
                        Verify
                      </button>
                    )}
                    {r.status === 'VERIFIED' && hasPerm('INCENTIVE_APPROVE') && (
                      <button type="button" onClick={() => transition(r, 'MO_APPROVED')} style={touchBtn('primary')}>
                        MO Approve
                      </button>
                    )}
                    {r.status === 'MO_APPROVED' && hasPerm('INCENTIVE_ACCOUNTS_APPROVE') && (
                      <button type="button" onClick={() => transition(r, 'ACCOUNTS_APPROVED')} style={touchBtn('primary')}>
                        Accounts Approve
                      </button>
                    )}
                    {r.status === 'ACCOUNTS_APPROVED' && hasPerm('INCENTIVE_ACCOUNTS_APPROVE') && (
                      <button type="button" onClick={() => transition(r, 'EXPORTED')} style={touchBtn('secondary')}>
                        Payment Sent
                      </button>
                    )}
                    {r.status === 'EXPORTED' && hasPerm('INCENTIVE_ACCOUNTS_APPROVE') && (
                      <button type="button" onClick={() => transition(r, 'PAID')} style={touchBtn('primary')}>
                        Mark Paid
                      </button>
                    )}
                    {!['PAID', 'REJECTED'].includes(r.status) && hasPerm('INCENTIVE_VERIFY') && (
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
        <Panel title="Task Rate List" subtitle="Per-activity payment rates used when calculating monthly claims" noPadding>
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
              { key: 'taskCode', label: 'Activity' },
              { key: 'quantity', label: 'Count', align: 'right' },
              { key: 'unitRate', label: 'Rate', align: 'right', render: (r) => `₹${Number(r.unitRate).toFixed(2)}` },
              { key: 'lineAmount', label: 'Total', align: 'right', render: (r) => <strong>₹{Number(r.lineAmount).toFixed(2)}</strong> },
              { key: 'formulaExplanation', label: 'Calculation' },
            ]}
            rows={claimDetail.lines || []}
          />
        )}
      </ModalDialog>
    </div>
  );
}

export function MbmcInventoryPage() {
  const { selectedFacilityId, facilities, hasPerm } = useMbmc();
  const toast = useToast();
  const [data, setData] = useState({ stock: [], ledger: [], items: [] });
  const [loading, setLoading] = useState(true);
  const [txOpen, setTxOpen] = useState(false);
  const [form, setForm] = useState({
    itemId: '',
    facilityId: '',
    batchId: '',
    txType: 'RECEIPT',
    quantity: 10,
    batchNumber: '',
    expiryDate: '',
    recipientWorkerPhone: '',
    reason: '',
  });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setData(await mbmcApi.inventoryOverview(selectedFacilityId));
    } catch (e) {
      toast.error(e.message);
    } finally {
      setLoading(false);
    }
  }, [selectedFacilityId, toast]);

  useEffect(() => {
    load();
  }, [load]);

  async function handleTx(e) {
    e.preventDefault();
    try {
      await mbmcApi.postInventoryTx({
        ...form,
        itemId: Number(form.itemId),
        facilityId: Number(form.facilityId || selectedFacilityId || facilities[0]?.id),
        batchId: form.batchId ? Number(form.batchId) : null,
        quantity: Number(form.quantity),
      });
      toast.success('Stock updated');
      setTxOpen(false);
      load();
    } catch (err) {
      toast.error(err.message);
    }
  }

  if (loading) return <LoadingBlock />;
  return (
    <div>
      <PageHeader
        title="Supplies & Kits"
        subtitle="Medicine stock, ASHA kits, low-stock warnings, and recent stock updates."
        actions={
          hasPerm('INVENTORY_MANAGE') && (
            <button type="button" onClick={() => setTxOpen(true)} style={touchBtn('primary')}>
              <Plus size={15} /> Update Stock
            </button>
          )
        }
      />

      <div style={{ marginBottom: '20px' }}>
        <Panel title="Available Stock by Batch" noPadding>
          <DataTable
            columns={[
              { key: 'itemCode', label: 'Code' },
              { key: 'itemName', label: 'Supply / Kit', render: (r) => <strong>{r.itemName}</strong> },
              { key: 'facilityName', label: 'Health Centre' },
              { key: 'batchNumber', label: 'Batch' },
              { key: 'expiryDate', label: 'Expiry', render: (r) => fmtDate(r.expiryDate) },
              { key: 'quantityOnHand', label: 'Available', align: 'right', render: (r) => `${r.quantityOnHand} ${r.unit}` },
              {
                key: 'alerts',
                label: 'Stock Status',
                render: (r) => (
                  <div style={{ display: 'flex', gap: '4px', flexWrap: 'wrap' }}>
                    {r.isLowStock && <StatusBadge label="Low Stock" tone="red" />}
                    {r.isNearExpiry && <StatusBadge label="Expiring Soon" tone="amber" />}
                    {!r.isLowStock && !r.isNearExpiry && <StatusBadge label="In Stock" tone="green" />}
                  </div>
                ),
              },
            ]}
            rows={data.stock}
          />
        </Panel>
      </div>

      <Panel title="Stock Updates" noPadding>
        <DataTable
          columns={[
            { key: 'createdAt', label: 'Date & Time', render: (r) => fmtDateTime(r.createdAt) },
            {
              key: 'txType',
              label: 'Update Type',
              render: (r) => <StatusBadge label={TX_TYPE_LABELS[r.txType] || r.txType} tone="blue" />,
            },
            { key: 'itemName', label: 'Item' },
            { key: 'batchNumber', label: 'Batch' },
            { key: 'quantityDelta', label: 'Change', align: 'right' },
            { key: 'reason', label: 'Note' },
            { key: 'performedBy', label: 'Updated By' },
          ]}
          rows={data.ledger}
        />
      </Panel>

      <ModalDialog open={txOpen} title="Update Supplies & Kits Stock" onClose={() => setTxOpen(false)}>
        <form onSubmit={handleTx} style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(175px, 1fr))', gap: '10px' }}>
            <div>
              <label style={labelStyle}>Update Type *</label>
              <select value={form.txType} onChange={(e) => setForm({ ...form, txType: e.target.value })} style={touchInput}>
                <option value="RECEIPT">New Stock Received</option>
                <option value="ISSUE_TO_ASHA">Give to ASHA Worker</option>
                <option value="RETURN">Return to Store</option>
                <option value="ADJUSTMENT">Stock Count Correction</option>
                <option value="WRITE_OFF">Damaged / Expired Removed</option>
              </select>
            </div>
            <div>
              <label style={labelStyle}>Health Centre *</label>
              <select required value={form.facilityId} onChange={(e) => setForm({ ...form, facilityId: e.target.value })} style={touchInput}>
                <option value="">Select Health Centre</option>
                {facilities.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
              </select>
            </div>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(175px, 1fr))', gap: '10px' }}>
            <div>
              <label style={labelStyle}>Supply / Kit *</label>
              <select required value={form.itemId} onChange={(e) => setForm({ ...form, itemId: e.target.value })} style={touchInput}>
                <option value="">Select Item</option>
                {data.items.map((it) => <option key={it.id} value={it.id}>{it.name}</option>)}
              </select>
            </div>
            <div>
              <label style={labelStyle}>Quantity *</label>
              <input required type="number" min={1} value={form.quantity} onChange={(e) => setForm({ ...form, quantity: e.target.value })} style={touchInput} />
            </div>
          </div>
          {form.txType === 'RECEIPT' ? (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(175px, 1fr))', gap: '10px' }}>
              <div><label style={labelStyle}>Batch Number</label><input value={form.batchNumber} onChange={(e) => setForm({ ...form, batchNumber: e.target.value })} style={touchInput} /></div>
              <div><label style={labelStyle}>Expiry Date</label><input type="date" value={form.expiryDate} onChange={(e) => setForm({ ...form, expiryDate: e.target.value })} style={touchInput} /></div>
            </div>
          ) : (
            <div>
              <label style={labelStyle}>Select Batch *</label>
              <select required value={form.batchId} onChange={(e) => setForm({ ...form, batchId: e.target.value })} style={touchInput}>
                <option value="">Select Batch...</option>
                {data.stock.map((b) => (
                  <option key={b.batchId} value={b.batchId}>{b.itemName} · {b.batchNumber} ({b.quantityOnHand} available)</option>
                ))}
              </select>
            </div>
          )}
          <div>
            <label style={labelStyle}>Reason / Note *</label>
            <input required value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} placeholder="e.g. Monthly kit issue to ASHA team" style={touchInput} />
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', flexWrap: 'wrap' }}>
            <button type="button" onClick={() => setTxOpen(false)} style={touchBtn('secondary')}>Cancel</button>
            <button type="submit" style={touchBtn('primary')}>Save Stock Update</button>
          </div>
        </form>
      </ModalDialog>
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
        families: acc.families + Number(r.familyCount || 0),
        housesDue: acc.housesDue + Number(r.housesDue || 0),
        pregnant: acc.pregnant + Number(r.pregnantCount || 0),
        highRisk: acc.highRisk + Number(r.highRiskPregCount || 0),
        children: acc.children + Number(r.childUnder5Count || 0),
        confirmed: acc.confirmed + Number(r.visitsCompleted || 0) + Number(r.activitiesCompleted || 0),
        pending: acc.pending + Number(r.visitsPendingConfirm || 0) + Number(r.activitiesPending || 0),
        incentives: acc.incentives + Number(r.incentiveTotalInr || 0),
      }),
      { families: 0, housesDue: 0, pregnant: 0, highRisk: 0, children: 0, confirmed: 0, pending: 0, incentives: 0 },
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
      downloadFormattedMbmcPdf({
        title: `Master Summary Report (${dimension === 'asha' ? 'By ASHA Worker' : 'By Health Centre'})`,
        subtitle: 'Consolidated Coverage, Maternal & Child Care, Work Confirmation & Incentives',
        scopeLabel: master?.scope || 'All MBMC Health Centres',
        generatedAt: fmtDateTime(master?.generatedAt || new Date().toISOString()),
        summaryPairs: [
          { label: 'Total Families', value: masterTotals.families },
          { label: 'Due Visits', value: masterTotals.housesDue },
          { label: 'Pregnant Mothers', value: `${masterTotals.pregnant} (${masterTotals.highRisk} HR)` },
          { label: 'Incentive Due', value: `INR ${masterTotals.incentives.toLocaleString('en-IN')}` },
        ],
        columns: [
          { key: 'name', label: dimension === 'asha' ? 'ASHA Worker' : 'Health Centre', pdfRender: (r) => `${r.name}${r.secondaryLabel ? ` (${r.secondaryLabel})` : ''}` },
          { key: 'ashaCount', label: 'ASHAs', align: 'right' },
          { key: 'familyCount', label: 'Families', align: 'right' },
          { key: 'housesDue', label: 'Due Visits', align: 'right' },
          { key: 'pregnantCount', label: 'Pregnant (HR)', align: 'right', pdfRender: (r) => `${r.pregnantCount ?? 0} (${r.highRiskPregCount ?? 0} HR)` },
          { key: 'childUnder5Count', label: 'Children (<5)', align: 'right' },
          { key: 'visitsCompleted', label: 'Confirmed', align: 'right', pdfRender: (r) => Number(r.visitsCompleted || 0) + Number(r.activitiesCompleted || 0) },
          { key: 'visitsPendingConfirm', label: 'Pending Work', align: 'right', pdfRender: (r) => Number(r.visitsPendingConfirm || 0) + Number(r.activitiesPending || 0) },
          { key: 'incentiveTotalInr', label: 'Incentives (INR)', align: 'right', pdfRender: (r) => Number(r.incentiveTotalInr || 0).toLocaleString('en-IN') },
        ],
        rows: masterRows,
        filename: `mbmc_master_summary_${dimension}_${new Date().toISOString().slice(0, 10)}.pdf`,
      });
      toast.success('Formatted PDF downloaded');
      return;
    }
    const secRows = report?.rows || [];
    const secCols = secRows.length > 0 ? Object.keys(secRows[0]).map((k) => ({ key: k, label: k })) : [];
    downloadFormattedMbmcPdf({
      title: report?.metadata?.title || 'Operational Health Report',
      scopeLabel: report?.metadata?.scope || 'All MBMC Centres',
      generatedAt: fmtDateTime(report?.metadata?.generatedAt || new Date().toISOString()),
      summaryPairs: [{ label: 'Total Rows', value: secRows.length }],
      columns: secCols,
      rows: secRows,
      filename: `mbmc_${reportKey}_${new Date().toISOString().slice(0, 10)}.pdf`,
    });
    toast.success('Formatted PDF downloaded');
  }

  function handleDownloadDrilldownPdf() {
    if (!drillContext) return;
    const rows = drillData?.rows || [];
    const summaryPairs = Object.entries(drillData?.summary || {}).map(([k, v]) => ({
      label: formatSettingFieldLabel(k),
      value: typeof v === 'number' && k.toLowerCase().includes('inr') ? `INR ${v.toLocaleString('en-IN')}` : String(v ?? 0),
    }));
    const safeName = String(drillContext.rowTitle || 'report').toLowerCase().replace(/[^a-z0-9]+/g, '_');
    downloadFormattedMbmcPdf({
      title: drillData?.title || `${drillContext.rowTitle} — Detailed Report`,
      subtitle: drillData?.subtitle || '',
      scopeLabel: drillContext.rowTitle,
      generatedAt: fmtDateTime(new Date().toISOString()),
      summaryPairs,
      columns: drillColumns,
      rows,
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
            title="All-in-One Reports & PDF"
            subtitle="One complete health summary table. Click any row or number to open a detailed printable PDF report."
            actions={
              <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', width: '100%' }}>
                <button type="button" onClick={load} style={touchBtn('secondary')}>
                  <RefreshCw size={15} /> Refresh
                </button>
                <button type="button" onClick={handleDownloadMasterPdf} style={touchBtn('primary')}>
                  <Download size={15} /> Download PDF
                </button>
                <button
                  type="button"
                  onClick={reportKey === 'master_summary' ? handleExportMasterCsv : handleExportSecondaryCsv}
                  style={touchBtn('secondary')}
                >
                  <Download size={15} /> Download Excel (CSV)
                </button>
              </div>
            }
          />

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', marginBottom: '16px' }}>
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
            marginBottom: '16px',
            display: 'flex',
            flexWrap: 'wrap',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: '10px',
          }}
        >
          <div>
            <div style={{ fontSize: '11.5px', fontWeight: 700, color: '#0F766E', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
              Mira-Bhayandar Municipal Corporation (MBMC) · Public Health Department
            </div>
            <div style={{ fontSize: '17px', fontWeight: 800, color: '#0F172A', marginTop: '2px' }}>
              {reportKey === 'master_summary'
                ? `Master Summary Report (${dimension === 'asha' ? 'By ASHA Worker' : 'By Health Centre'})`
                : report?.metadata?.title || 'Operational Health Report'}
            </div>
            <div style={{ fontSize: '12px', color: '#64748B', marginTop: '2px' }}>
              Scope: <strong>{reportKey === 'master_summary' ? (master?.scope || 'All MBMC Centres') : (report?.metadata?.scope || 'All MBMC Centres')}</strong>
              {' · '}Generated: {fmtDateTime(reportKey === 'master_summary' ? master?.generatedAt : report?.metadata?.generatedAt)}
            </div>
          </div>

          {reportKey === 'master_summary' && (
            <div className="mbmc-no-print" style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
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
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(155px, 1fr))',
                gap: '10px',
                marginBottom: '16px',
              }}
            >
              <StatCard label="Total Families" value={masterTotals.families} hint={`${masterTotals.housesDue} due for visit`} tone="teal" />
              <StatCard
                label="Pregnant Mothers"
                value={masterTotals.pregnant}
                hint={masterTotals.highRisk > 0 ? `${masterTotals.highRisk} High Risk` : 'All monitored'}
                tone={masterTotals.highRisk > 0 ? 'red' : 'blue'}
              />
              <StatCard label="Children (<5 yrs)" value={masterTotals.children} tone="blue" />
              <StatCard
                label="Incentive Due (₹)"
                value={`₹${masterTotals.incentives.toLocaleString('en-IN')}`}
                hint={`${masterTotals.confirmed} confirmed · ${masterTotals.pending} pending`}
                tone="green"
              />
            </div>

            <Panel
              title={dimension === 'asha' ? 'ASHA-wise Complete Health Summary' : 'Health Centre-wise Complete Summary'}
              subtitle="Click any row or number cell to inspect & download its formatted PDF report"
              noPadding
            >
              {loading ? (
                <LoadingBlock />
              ) : (
                <DataTable
                  paginate={false}
                  onRowClick={(r) => openDrilldown(r, 'all')}
                  columns={[
                    {
                      key: 'name',
                      label: dimension === 'asha' ? 'ASHA Worker / Area' : 'Health Centre / Area',
                      render: (r) => (
                        <div>
                          <div style={{ fontWeight: 700, color: '#0F172A' }}>{r.name}</div>
                          <div style={{ fontSize: '12px', color: '#64748B' }}>{r.secondaryLabel || 'MBMC Health'}</div>
                        </div>
                      ),
                    },
                    {
                      key: 'ashaCount',
                      label: dimension === 'asha' ? 'Coverage' : 'ASHAs / Areas',
                      render: (r) =>
                        dimension === 'asha'
                          ? (r.secondaryLabel || `${r.areaCount ?? 1} Area`)
                          : `${r.ashaCount ?? 0} ASHAs · ${r.areaCount ?? 0} Areas`,
                    },
                    {
                      key: 'familyCount',
                      label: 'Families',
                      align: 'right',
                      render: (r) => (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            openDrilldown(r, 'families');
                          }}
                          style={metricBtnStyle}
                          title="Open Families PDF Report"
                        >
                          {r.familyCount ?? 0}
                        </button>
                      ),
                    },
                    {
                      key: 'housesDue',
                      label: 'Due Visits',
                      align: 'right',
                      render: (r) => (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            openDrilldown(r, 'families');
                          }}
                          style={{
                            ...metricBtnStyle,
                            backgroundColor: Number(r.housesDue || 0) > 0 ? '#FEF2F2' : '#F8FAFC',
                            borderColor: Number(r.housesDue || 0) > 0 ? '#FECACA' : '#E2E8F0',
                            color: Number(r.housesDue || 0) > 0 ? '#B91C1C' : '#475569',
                          }}
                          title="Open Due Families PDF Report"
                        >
                          {r.housesDue ?? 0}
                        </button>
                      ),
                    },
                    {
                      key: 'pregnantCount',
                      label: 'Pregnant Mothers',
                      align: 'right',
                      render: (r) => (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            openDrilldown(r, 'pregnant');
                          }}
                          style={metricBtnStyle}
                          title="Open Pregnant Mothers PDF Report"
                        >
                          <span>{r.pregnantCount ?? 0}</span>
                          {Number(r.highRiskPregCount || 0) > 0 && (
                            <span style={{ fontSize: '10.5px', color: '#B91C1C', fontWeight: 800 }}>
                              ({r.highRiskPregCount} HR)
                            </span>
                          )}
                        </button>
                      ),
                    },
                    {
                      key: 'childUnder5Count',
                      label: 'Children (<5)',
                      align: 'right',
                      render: (r) => (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            openDrilldown(r, 'children');
                          }}
                          style={metricBtnStyle}
                          title="Open Children (<5) PDF Report"
                        >
                          {r.childUnder5Count ?? 0}
                        </button>
                      ),
                    },
                    {
                      key: 'visitsCompleted',
                      label: 'Confirmed Work',
                      align: 'right',
                      render: (r) => (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            openDrilldown(r, 'visits');
                          }}
                          style={{ ...metricBtnStyle, backgroundColor: '#ECFDF5', borderColor: '#A7F3D0', color: '#065F46' }}
                          title="Open Confirmed Work PDF Report"
                        >
                          {Number(r.visitsCompleted || 0) + Number(r.activitiesCompleted || 0)}
                        </button>
                      ),
                    },
                    {
                      key: 'visitsPendingConfirm',
                      label: 'Pending Work',
                      align: 'right',
                      render: (r) => {
                        const pending = Number(r.visitsPendingConfirm || 0) + Number(r.activitiesPending || 0);
                        return (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              openDrilldown(r, 'activities');
                            }}
                            style={{
                              ...metricBtnStyle,
                              backgroundColor: pending > 0 ? '#FFFBEB' : '#F8FAFC',
                              borderColor: pending > 0 ? '#FDE68A' : '#E2E8F0',
                              color: pending > 0 ? '#92400E' : '#475569',
                            }}
                            title="Open Pending Work PDF Report"
                          >
                            {pending}
                          </button>
                        );
                      },
                    },
                    {
                      key: 'incentiveTotalInr',
                      label: 'Incentive Due (₹)',
                      align: 'right',
                      render: (r) => (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            openDrilldown(r, 'incentives');
                          }}
                          style={{ ...metricBtnStyle, backgroundColor: '#F0F9FF', borderColor: '#BAE6FD', color: '#075985' }}
                          title="Open Incentives PDF Report"
                        >
                          ₹{Number(r.incentiveTotalInr || 0).toLocaleString('en-IN')}
                        </button>
                      ),
                    },
                    {
                      key: 'actions',
                      label: 'PDF',
                      render: (r) => (
                        <button
                          type="button"
                          onClick={() => openDrilldown(r, 'all')}
                          style={touchBtn('secondary')}
                        >
                          <Printer size={14} /> PDF Report
                        </button>
                      ),
                    },
                  ]}
                  rows={masterRows}
                />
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
              <strong style={{ fontSize: '14px', color: '#0F172A' }}>Detailed PDF Report Preview</strong>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
                <button type="button" onClick={handleDownloadDrilldownPdf} disabled={drillLoading} style={touchBtn('primary')}>
                  <Download size={15} /> Download PDF
                </button>
                <button
                  type="button"
                  disabled={!drillData?.rows?.length}
                  onClick={handleExportDrilldownCsv}
                  style={touchBtn('secondary')}
                >
                  <Download size={15} /> Download Excel (CSV)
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
                <div>
                  <div style={{ fontSize: '12px', fontWeight: 800, color: '#0F766E', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                    Mira-Bhayandar Municipal Corporation · Public Health Department
                  </div>
                  <h2 style={{ margin: '4px 0 2px', fontSize: '19px', fontWeight: 800, color: '#0F172A' }}>
                    {drillData?.title || `${drillContext.rowTitle} — Report`}
                  </h2>
                  <div style={{ fontSize: '13px', color: '#475569' }}>
                    {drillData?.subtitle || `${drillContext.dimension === 'asha' ? 'ASHA Worker' : 'Health Centre'} Detailed Breakdown`}
                  </div>
                </div>
                <div style={{ textAlign: 'right', fontSize: '12px', color: '#475569' }}>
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
                      minHeight: '38px',
                      padding: '5px 11px',
                      fontSize: '12.5px',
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
                    <div
                      style={{
                        display: 'grid',
                        gridTemplateColumns: 'repeat(auto-fit, minmax(145px, 1fr))',
                        gap: '10px',
                        marginBottom: '16px',
                      }}
                    >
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
                          <div style={{ fontSize: '19px', fontWeight: 800, color: '#0F172A', marginTop: '2px' }}>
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
