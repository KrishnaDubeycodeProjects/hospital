import React, { useCallback, useEffect, useState } from 'react';
import { Award, Download, Plus } from 'lucide-react';
import { mbmcApi } from '../../api/mbmcClient';
import { useToast } from '../../context/ToastContext';
import {
  DataTable,
  LoadingBlock,
  ModalDialog,
  NoticeBanner,
  PageHeader,
  Panel,
  StatusBadge,
  exportRowsToCsv,
  fmtDate,
  fmtDateTime,
  inputStyle,
  labelStyle,
  mbmcBtnStyle,
  useMbmc,
} from './mbmcUi';

export function MbmcIncentivesPage() {
  const { selectedFacilityId, hasPerm } = useMbmc();
  const toast = useToast();
  const [rates, setRates] = useState([]);
  const [claims, setClaims] = useState([]);
  const [workers, setWorkers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState('claims');
  const [rateModal, setRateModal] = useState(false);
  const [calcModal, setCalcModal] = useState(false);
  const [claimDetail, setClaimDetail] = useState(null);

  const curMonth = new Date().toISOString().slice(0, 7);
  const [calcForm, setCalcForm] = useState({ ashaWorkerPhone: '', claimPeriod: curMonth, includeMonthlyMeeting: true });
  const [rateForm, setRateForm] = useState({
    taskCode: 'ANC_FOLLOWUP_VERIFIED',
    taskName: '',
    scheme: 'NHM / MBMC Urban ASHA',
    amount: '100',
    effectiveFrom: new Date().toISOString().split('T')[0],
    sourceDocument: '',
    approvingAuthority: '',
    isDemoRate: true,
  });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [rRows, cRows, wRows] = await Promise.all([
        mbmcApi.listRates(false),
        mbmcApi.listClaims({ facilityId: selectedFacilityId || undefined }),
        hasPerm('ASHA_VIEW') ? mbmcApi.listAshas({ facilityId: selectedFacilityId || undefined }) : Promise.resolve([]),
      ]);
      setRates(rRows);
      setClaims(cRows);
      setWorkers(wRows);
    } catch (e) {
      toast.error(e.message);
    } finally {
      setLoading(false);
    }
  }, [selectedFacilityId, hasPerm, toast]);

  useEffect(() => { load(); }, [load]);

  async function handleCreateRate(e) {
    e.preventDefault();
    try {
      await mbmcApi.createRateVersion({ ...rateForm, amount: Number(rateForm.amount) });
      toast.success('New effective-dated rate version saved');
      setRateModal(false);
      load();
    } catch (err) {
      toast.error(err.message);
    }
  }

  async function handleCalculate(e) {
    e.preventDefault();
    try {
      const res = await mbmcApi.calculateClaim(calcForm);
      toast.success(`Claim ${res.claimNumber} calculated from ${res.verifiedVisitsEligible} verified visits (₹${res.grossAmount})`);
      setCalcModal(false);
      load();
    } catch (err) {
      toast.error(err.message);
    }
  }

  async function transition(claim, targetStatus) {
    let reason = null;
    if (targetStatus === 'REJECTED') {
      reason = window.prompt('Enter mandatory rejection reason:');
      if (!reason || !reason.trim()) return;
    }
    try {
      await mbmcApi.transitionClaim(claim.id, targetStatus, reason);
      toast.success(`Claim ${claim.claimNumber} → ${targetStatus}`);
      load();
    } catch (e) {
      toast.error(e.message);
    }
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
      <PageHeader
        title="Incentive Workbench & Rate Catalogue"
        subtitle="Versioned, effective-dated incentive rules. Claims are calculated strictly from supervisor-verified events — never unverified mobile entries."
        actions={
          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
            {hasPerm('INCENTIVE_VERIFY') && (
              <button type="button" onClick={() => setCalcModal(true)} style={mbmcBtnStyle('primary')}>
                <Award size={14} /> Calculate Claim
              </button>
            )}
            {hasPerm('INCENTIVE_RATE_MANAGE') && (
              <button type="button" onClick={() => setRateModal(true)} style={mbmcBtnStyle('secondary')}>
                <Plus size={14} /> New Rate Version
              </button>
            )}
          </div>
        }
      />

      <NoticeBanner tone="warning" title="Rate Verification Required">
        Preloaded rates are explicitly marked <strong>DEMO RATE — NOT AN OFFICIAL MBMC/NHM RATE</strong>. Load approved Maharashtra PIP / MBMC orders with source document and effective dates before authorizing disbursements.
      </NoticeBanner>

      <div style={{ display: 'flex', gap: '8px', marginBottom: '14px' }}>
        <button type="button" onClick={() => setTab('claims')} style={mbmcBtnStyle(tab === 'claims' ? 'primary' : 'secondary')}>
          Claims &amp; Approvals ({claims.length})
        </button>
        <button type="button" onClick={() => setTab('rates')} style={mbmcBtnStyle(tab === 'rates' ? 'primary' : 'secondary')}>
          Rate Versions ({rates.length})
        </button>
      </div>

      {tab === 'claims' ? (
        <Panel title="Incentive Claims Workflow" subtitle="DRAFT → VERIFIED → MO_APPROVED → ACCOUNTS_APPROVED → EXPORTED → PAID" noPadding>
          <DataTable
            columns={[
              { key: 'claimNumber', label: 'Claim No', render: (r) => <strong>{r.claimNumber}</strong> },
              { key: 'ashaWorkerName', label: 'Worker', render: (r) => `${r.ashaWorkerName || 'ASHA'} (${r.employeeCode || r.ashaWorkerPhone})` },
              { key: 'claimPeriod', label: 'Period' },
              { key: 'netAmount', label: 'Net (INR)', align: 'right', render: (r) => `₹${Number(r.netAmount || 0).toFixed(2)}` },
              { key: 'status', label: 'Stage', render: (r) => <StatusBadge label={r.status} /> },
              {
                key: 'actions',
                label: 'Workflow Actions',
                render: (r) => (
                  <div style={{ display: 'flex', gap: '5px', flexWrap: 'wrap' }}>
                    <button type="button" onClick={() => openDetail(r.id)} style={mbmcBtnStyle('secondary')}>Formula</button>
                    {r.status === 'DRAFT' && hasPerm('INCENTIVE_VERIFY') && (
                      <button type="button" onClick={() => transition(r, 'VERIFIED')} style={mbmcBtnStyle('primary')}>Verify</button>
                    )}
                    {r.status === 'VERIFIED' && hasPerm('INCENTIVE_APPROVE') && (
                      <button type="button" onClick={() => transition(r, 'MO_APPROVED')} style={mbmcBtnStyle('primary')}>MO Approve</button>
                    )}
                    {r.status === 'MO_APPROVED' && hasPerm('INCENTIVE_ACCOUNTS_APPROVE') && (
                      <button type="button" onClick={() => transition(r, 'ACCOUNTS_APPROVED')} style={mbmcBtnStyle('primary')}>Accounts Approve</button>
                    )}
                    {r.status === 'ACCOUNTS_APPROVED' && hasPerm('INCENTIVE_ACCOUNTS_APPROVE') && (
                      <button type="button" onClick={() => transition(r, 'EXPORTED')} style={mbmcBtnStyle('secondary')}>Mark Exported</button>
                    )}
                    {r.status === 'EXPORTED' && hasPerm('INCENTIVE_ACCOUNTS_APPROVE') && (
                      <button type="button" onClick={() => transition(r, 'PAID')} style={mbmcBtnStyle('primary')}>Reconcile Paid</button>
                    )}
                    {!['PAID', 'REJECTED'].includes(r.status) && hasPerm('INCENTIVE_VERIFY') && (
                      <button type="button" onClick={() => transition(r, 'REJECTED')} style={mbmcBtnStyle('danger')}>Reject</button>
                    )}
                  </div>
                ),
              },
            ]}
            rows={claims}
          />
        </Panel>
      ) : (
        <Panel title="Effective-Dated Rate Catalogue" noPadding>
          <DataTable
            columns={[
              { key: 'taskCode', label: 'Task Code', render: (r) => <strong>{r.taskCode}</strong> },
              { key: 'taskName', label: 'Description' },
              { key: 'amount', label: 'Rate (INR)', align: 'right', render: (r) => `₹${Number(r.amount).toFixed(2)}` },
              { key: 'effectiveFrom', label: 'Effective From', render: (r) => fmtDate(r.effectiveFrom) },
              { key: 'sourceDocument', label: 'Source Order / Reference' },
              { key: 'isDemoRate', label: 'Classification', render: (r) => <StatusBadge label={r.isDemoRate ? 'DEMO_RATE' : 'APPROVED_ORDER'} tone={r.isDemoRate ? 'amber' : 'green'} /> },
              { key: 'isActive', label: 'Active', render: (r) => <StatusBadge label={r.isActive ? 'ACTIVE' : 'HISTORICAL'} /> },
            ]}
            rows={rates}
          />
        </Panel>
      )}

      <ModalDialog open={calcModal} title="Calculate Claim from Verified Events" onClose={() => setCalcModal(false)}>
        <form onSubmit={handleCalculate} style={{ display: 'flex', flexDirection: 'column', gap: '11px' }}>
          <div>
            <label style={labelStyle}>ASHA Worker *</label>
            <select required value={calcForm.ashaWorkerPhone} onChange={(e) => setCalcForm({ ...calcForm, ashaWorkerPhone: e.target.value })} style={inputStyle}>
              <option value="">Select ASHA...</option>
              {workers.map((w) => <option key={w.phone} value={w.phone}>{w.name} ({w.phone})</option>)}
            </select>
          </div>
          <div>
            <label style={labelStyle}>Claim Period (YYYY-MM) *</label>
            <input required pattern="\d{4}-\d{2}" value={calcForm.claimPeriod} onChange={(e) => setCalcForm({ ...calcForm, claimPeriod: e.target.value })} style={inputStyle} />
          </div>
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', fontSize: '13px' }}>
            <input type="checkbox" checked={calcForm.includeMonthlyMeeting} onChange={(e) => setCalcForm({ ...calcForm, includeMonthlyMeeting: e.target.checked })} />
            Include Monthly UHC Review Meeting if attendance recorded
          </label>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
            <button type="button" onClick={() => setCalcModal(false)} style={mbmcBtnStyle('secondary')}>Cancel</button>
            <button type="submit" style={mbmcBtnStyle('primary')}>Calculate Draft Claim</button>
          </div>
        </form>
      </ModalDialog>

      <ModalDialog open={rateModal} title="Create Effective-Dated Rate Version" onClose={() => setRateModal(false)}>
        <form onSubmit={handleCreateRate} style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
            <div><label style={labelStyle}>Task Code *</label><input required value={rateForm.taskCode} onChange={(e) => setRateForm({ ...rateForm, taskCode: e.target.value })} style={inputStyle} /></div>
            <div><label style={labelStyle}>Amount (INR) *</label><input required type="number" step="0.01" value={rateForm.amount} onChange={(e) => setRateForm({ ...rateForm, amount: e.target.value })} style={inputStyle} /></div>
          </div>
          <div><label style={labelStyle}>Task Name *</label><input required value={rateForm.taskName} onChange={(e) => setRateForm({ ...rateForm, taskName: e.target.value })} style={inputStyle} /></div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
            <div><label style={labelStyle}>Effective From *</label><input required type="date" value={rateForm.effectiveFrom} onChange={(e) => setRateForm({ ...rateForm, effectiveFrom: e.target.value })} style={inputStyle} /></div>
            <div><label style={labelStyle}>Approving Authority *</label><input required value={rateForm.approvingAuthority} onChange={(e) => setRateForm({ ...rateForm, approvingAuthority: e.target.value })} style={inputStyle} /></div>
          </div>
          <div><label style={labelStyle}>Source Order / Document Reference *</label><input required value={rateForm.sourceDocument} onChange={(e) => setRateForm({ ...rateForm, sourceDocument: e.target.value })} placeholder="e.g. Maharashtra PIP 2026-27 Ref #..." style={inputStyle} /></div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
            <button type="button" onClick={() => setRateModal(false)} style={mbmcBtnStyle('secondary')}>Cancel</button>
            <button type="submit" style={mbmcBtnStyle('primary')}>Publish Rate Version</button>
          </div>
        </form>
      </ModalDialog>

      <ModalDialog open={Boolean(claimDetail)} title={`Claim Breakdown — ${claimDetail?.claim?.claim_number}`} onClose={() => setClaimDetail(null)} width="720px">
        {claimDetail && (
          <DataTable
            columns={[
              { key: 'taskCode', label: 'Task Code' },
              { key: 'quantity', label: 'Qty', align: 'right' },
              { key: 'unitRate', label: 'Unit Rate', align: 'right', render: (r) => `₹${Number(r.unitRate).toFixed(2)}` },
              { key: 'lineAmount', label: 'Amount', align: 'right', render: (r) => <strong>₹{Number(r.lineAmount).toFixed(2)}</strong> },
              { key: 'formulaExplanation', label: 'Formula & Evidence' },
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
  const [form, setForm] = useState({ itemId: '', facilityId: '', batchId: '', txType: 'RECEIPT', quantity: 10, batchNumber: '', expiryDate: '', recipientWorkerPhone: '', reason: '' });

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

  useEffect(() => { load(); }, [load]);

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
      toast.success('Inventory ledger transaction posted');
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
        title="Inventory & ASHA Kit Ledger"
        subtitle="Batch-level stock balances, low-stock & near-expiry alerts, and immutable ledger movements."
        actions={
          hasPerm('INVENTORY_MANAGE') && (
            <button type="button" onClick={() => setTxOpen(true)} style={mbmcBtnStyle('primary')}>
              <Plus size={14} /> Record Stock Transaction
            </button>
          )
        }
      />

      <div style={{ marginBottom: '20px' }}>
        <Panel title="Facility Stock by Batch" noPadding>
          <DataTable
            columns={[
              { key: 'itemCode', label: 'Code' },
              { key: 'itemName', label: 'Item', render: (r) => <strong>{r.itemName}</strong> },
              { key: 'facilityName', label: 'Facility' },
              { key: 'batchNumber', label: 'Batch' },
              { key: 'expiryDate', label: 'Expiry', render: (r) => fmtDate(r.expiryDate) },
              { key: 'quantityOnHand', label: 'On Hand', align: 'right', render: (r) => `${r.quantityOnHand} ${r.unit}` },
              {
                key: 'alerts',
                label: 'Alerts',
                render: (r) => (
                  <div style={{ display: 'flex', gap: '4px' }}>
                    {r.isLowStock && <StatusBadge label="LOW_STOCK" tone="red" />}
                    {r.isNearExpiry && <StatusBadge label="NEAR_EXPIRY" tone="amber" />}
                    {!r.isLowStock && !r.isNearExpiry && <StatusBadge label="OK" tone="green" />}
                  </div>
                ),
              },
            ]}
            rows={data.stock}
          />
        </Panel>
      </div>

      <Panel title="Immutable Stock Movement Ledger" noPadding>
        <DataTable
          columns={[
            { key: 'createdAt', label: 'Time', render: (r) => fmtDateTime(r.createdAt) },
            { key: 'txType', label: 'Type', render: (r) => <StatusBadge label={r.txType} tone="blue" /> },
            { key: 'itemName', label: 'Item' },
            { key: 'batchNumber', label: 'Batch' },
            { key: 'quantityDelta', label: 'Delta', align: 'right' },
            { key: 'reason', label: 'Reason' },
            { key: 'performedBy', label: 'Actor' },
          ]}
          rows={data.ledger}
        />
      </Panel>

      <ModalDialog open={txOpen} title="Post Stock Receipt / Issue / Adjustment" onClose={() => setTxOpen(false)}>
        <form onSubmit={handleTx} style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
            <div>
              <label style={labelStyle}>Transaction Type *</label>
              <select value={form.txType} onChange={(e) => setForm({ ...form, txType: e.target.value })} style={inputStyle}>
                <option value="RECEIPT">Stock Receipt</option>
                <option value="ISSUE_TO_ASHA">Issue to ASHA</option>
                <option value="RETURN">Return to Store</option>
                <option value="ADJUSTMENT">Physical Audit Adjustment</option>
                <option value="WRITE_OFF">Damaged / Expired Write-off</option>
              </select>
            </div>
            <div>
              <label style={labelStyle}>Facility *</label>
              <select required value={form.facilityId} onChange={(e) => setForm({ ...form, facilityId: e.target.value })} style={inputStyle}>
                <option value="">Select Facility</option>
                {facilities.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
              </select>
            </div>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
            <div>
              <label style={labelStyle}>Item *</label>
              <select required value={form.itemId} onChange={(e) => setForm({ ...form, itemId: e.target.value })} style={inputStyle}>
                <option value="">Select Item</option>
                {data.items.map((it) => <option key={it.id} value={it.id}>{it.name}</option>)}
              </select>
            </div>
            <div><label style={labelStyle}>Quantity *</label><input required type="number" min={1} value={form.quantity} onChange={(e) => setForm({ ...form, quantity: e.target.value })} style={inputStyle} /></div>
          </div>
          {form.txType === 'RECEIPT' ? (
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
              <div><label style={labelStyle}>Batch Number</label><input value={form.batchNumber} onChange={(e) => setForm({ ...form, batchNumber: e.target.value })} style={inputStyle} /></div>
              <div><label style={labelStyle}>Expiry Date</label><input type="date" value={form.expiryDate} onChange={(e) => setForm({ ...form, expiryDate: e.target.value })} style={inputStyle} /></div>
            </div>
          ) : (
            <div>
              <label style={labelStyle}>Existing Batch *</label>
              <select required value={form.batchId} onChange={(e) => setForm({ ...form, batchId: e.target.value })} style={inputStyle}>
                <option value="">Select Batch...</option>
                {data.stock.map((b) => <option key={b.batchId} value={b.batchId}>{b.itemName} · {b.batchNumber} ({b.quantityOnHand} on hand)</option>)}
              </select>
            </div>
          )}
          <div><label style={labelStyle}>Mandatory Reason / Reference *</label><input required value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} style={inputStyle} /></div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
            <button type="button" onClick={() => setTxOpen(false)} style={mbmcBtnStyle('secondary')}>Cancel</button>
            <button type="submit" style={mbmcBtnStyle('primary')}>Post Ledger Entry</button>
          </div>
        </form>
      </ModalDialog>
    </div>
  );
}

const REPORT_TYPES = [
  { key: 'daily_activity', label: 'Daily ASHA Field Activity' },
  { key: 'household_coverage', label: 'Building & Household Coverage' },
  { key: 'incentive_register', label: 'Incentive Claim Register' },
  { key: 'inventory_ledger', label: 'Inventory Stock Summary' },
  { key: 'data_quality', label: 'Data Quality & Incomplete Records' },
  { key: 'programme_performance', label: 'Programme Performance Summary' },
];

export function MbmcReportsPage() {
  const { selectedFacilityId, hasPerm } = useMbmc();
  const toast = useToast();
  const [reportKey, setReportKey] = useState('daily_activity');
  const [report, setReport] = useState(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setReport(await mbmcApi.report(reportKey, selectedFacilityId));
    } catch (e) {
      toast.error(e.message);
    } finally {
      setLoading(false);
    }
  }, [reportKey, selectedFacilityId, toast]);

  useEffect(() => { load(); }, [load]);

  async function handleExport() {
    try {
      const res = await mbmcApi.exportReport(reportKey, selectedFacilityId);
      exportRowsToCsv(`mbmc_${reportKey}_${new Date().toISOString().slice(0, 10)}.csv`, res.rows || []);
      toast.success(`Exported & audited (SHA-256: ${res.exportReceipt?.sha256?.slice(0, 12)}...)`);
    } catch (e) {
      toast.error(e.message);
    }
  }

  const cols = report?.rows?.length > 0
    ? Object.keys(report.rows[0]).map((k) => ({ key: k, label: k }))
    : [];

  return (
    <div>
      <PageHeader
        title="Reports & Analytics"
        subtitle="Permission-scoped operational reports with stamped scope, exclusions, and audited CSV exports."
        actions={
          hasPerm('REPORT_EXPORT') && (
            <button type="button" onClick={handleExport} style={mbmcBtnStyle('primary')}>
              <Download size={14} /> Audited CSV Export
            </button>
          )
        }
      />

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', marginBottom: '16px' }}>
        {REPORT_TYPES.map((rt) => (
          <button
            key={rt.key}
            type="button"
            onClick={() => setReportKey(rt.key)}
            style={mbmcBtnStyle(reportKey === rt.key ? 'primary' : 'secondary')}
          >
            {rt.label}
          </button>
        ))}
      </div>

      {report?.metadata && (
        <NoticeBanner tone="info" title={report.metadata.title}>
          Scope: <strong>{report.metadata.scope}</strong> · Generated: {fmtDateTime(report.metadata.generatedAt)} · Exclusions: {report.metadata.exclusions}
        </NoticeBanner>
      )}

      <Panel title="Report Preview" noPadding>
        {loading ? <LoadingBlock /> : <DataTable columns={cols} rows={report?.rows || []} />}
      </Panel>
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

  useEffect(() => { load(); }, [load]);

  return (
    <div>
      <PageHeader title="Audit Logs" subtitle="Append-only operational, sensitive-access, approval, and export audit trail." />
      <Panel
        title="Audit Events"
        right={
          <>
            <input type="search" placeholder="Filter by actor..." value={actor} onChange={(e) => setActor(e.target.value)} style={{ ...inputStyle, width: '170px' }} />
            <input type="search" placeholder="Filter by action..." value={action} onChange={(e) => setAction(e.target.value)} style={{ ...inputStyle, width: '170px' }} />
          </>
        }
        noPadding
      >
        {loading ? (
          <LoadingBlock />
        ) : (
          <DataTable
            columns={[
              { key: 'createdAt', label: 'Timestamp', render: (r) => fmtDateTime(r.createdAt) },
              { key: 'actorId', label: 'Actor', render: (r) => `${r.actorId} (${r.actorRole})` },
              { key: 'action', label: 'Action', render: (r) => <StatusBadge label={r.action} tone="slate" /> },
              { key: 'entityType', label: 'Entity', render: (r) => `${r.entityType} #${r.entityId || '—'}` },
              { key: 'afterSummary', label: 'Summary' },
              { key: 'reason', label: 'Reason' },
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
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await mbmcApi.settings();
      setSettings(res.settings || []);
    } catch (e) {
      toast.error(e.message);
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => { load(); }, [load]);

  async function handleUpdate(s) {
    const updated = window.prompt(`Update JSON config for ${s.settingKey}:`, s.valueJson);
    if (!updated || updated === s.valueJson) return;
    try {
      JSON.parse(updated);
      await mbmcApi.updateSetting(s.settingKey, updated, 'Updated via Settings UI');
      toast.success('Setting saved & audited');
      load();
    } catch (e) {
      toast.error(e.message || 'Invalid JSON');
    }
  }

  if (loading) return <LoadingBlock />;
  return (
    <div>
      <PageHeader title="System & Governance Settings" subtitle="Configurable thresholds, language constraints (Admin English · ASHA App EN/MR), retention, and integration boundaries." />
      <Panel title="Configuration Keys" noPadding>
        <DataTable
          columns={[
            { key: 'settingKey', label: 'Key', render: (r) => <strong>{r.settingKey}</strong> },
            { key: 'valueJson', label: 'JSON Value', render: (r) => <code style={{ fontSize: '12px' }}>{r.valueJson}</code> },
            { key: 'updatedBy', label: 'Updated By' },
            { key: 'updatedAt', label: 'Updated At', render: (r) => fmtDateTime(r.updatedAt) },
            {
              key: 'actions',
              label: 'Edit',
              render: (r) =>
                hasPerm('SETTINGS_MANAGE') && (
                  <button type="button" onClick={() => handleUpdate(r)} style={mbmcBtnStyle('secondary')}>Edit JSON</button>
                ),
            },
          ]}
          rows={settings}
        />
      </Panel>
    </div>
  );
}
