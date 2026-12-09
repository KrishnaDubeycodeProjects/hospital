import React, { useCallback, useEffect, useState } from 'react';
import { Plus } from 'lucide-react';
import { mbmcApi } from '../../api/mbmcClient';
import { useToast } from '../../context/ToastContext';
import {
  DataTable,
  LoadingBlock,
  ModalDialog,
  NoticeBanner,
  PageHeader,
  Panel,
  StatCard,
  StatusBadge,
  fmtDate,
  inputStyle,
  labelStyle,
  mbmcBtnStyle,
  useMbmc,
} from './mbmcUi';

export function MbmcMchPage() {
  const { selectedFacilityId, hasPerm } = useMbmc();
  const toast = useToast();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setData(await mbmcApi.mchWorkspace(selectedFacilityId));
    } catch (e) {
      toast.error(e.message);
    } finally {
      setLoading(false);
    }
  }, [selectedFacilityId, toast]);

  useEffect(() => { load(); }, [load]);

  async function toggleHrp(row) {
    const nextHrp = !row.isHrp;
    const reason = window.prompt(`Enter clinician-approved reason to mark ${row.name} as ${nextHrp ? 'HIGH RISK (HRP)' : 'ROUTINE'}:`);
    if (!reason || !reason.trim()) return;
    try {
      await mbmcApi.updateMchRiskFlag({ memberId: row.id, isHrp: nextHrp, riskReason: reason.trim() });
      toast.success('Maternal risk flag updated');
      load();
    } catch (e) {
      toast.error(e.message);
    }
  }

  if (loading && !data) return <LoadingBlock />;
  return (
    <div>
      <PageHeader title="Maternal & Child Health (MCH)" subtitle="Restricted ANC cohort tracking, clinician-entered High-Risk Pregnancy (HRP) queue, and scheduled follow-ups." />
      <NoticeBanner tone="info">{data?.clinicalNote}</NoticeBanner>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '14px', marginBottom: '18px' }}>
        <StatCard label="Active Pregnant Cohort" value={data?.totalPregnant ?? 0} tone="teal" />
        <StatCard label="Clinician-Flagged HRP" value={data?.hrpCount ?? 0} tone={Number(data?.hrpCount) > 0 ? 'red' : 'slate'} />
      </div>
      <Panel title="ANC & High-Risk Pregnancy Follow-up Queue" noPadding>
        <DataTable
          columns={[
            { key: 'name', label: 'Beneficiary', render: (r) => <strong>{r.name}</strong> },
            { key: 'age', label: 'Age' },
            { key: 'risk', label: 'Risk Status', render: (r) => <StatusBadge label={r.isHrp ? 'HIGH_RISK' : 'ROUTINE'} /> },
            { key: 'expectedDeliveryDate', label: 'EDD', render: (r) => fmtDate(r.expectedDeliveryDate) },
            { key: 'buildingName', label: 'Building / Locality', render: (r) => `${r.buildingName || r.villageName || '—'}` },
            { key: 'facilityName', label: 'Facility' },
            { key: 'followUpReason', label: 'Clinical Flag / Reason' },
            {
              key: 'actions',
              label: 'Review',
              render: (r) =>
                hasPerm('PROGRAMME_MCH_MANAGE') && (
                  <button type="button" onClick={() => toggleHrp(r)} style={mbmcBtnStyle(r.isHrp ? 'secondary' : 'danger')}>
                    {r.isHrp ? 'Set Routine' : 'Flag HRP'}
                  </button>
                ),
            },
          ]}
          rows={data?.pregnantQueue || []}
        />
      </Panel>
    </div>
  );
}

export function MbmcImmunisationPage() {
  const { selectedFacilityId, hasPerm } = useMbmc();
  const toast = useToast();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setData(await mbmcApi.immunisationQueue(selectedFacilityId));
    } catch (e) {
      toast.error(e.message);
    } finally {
      setLoading(false);
    }
  }, [selectedFacilityId, toast]);

  useEffect(() => { load(); }, [load]);

  async function updateStatus(row, status) {
    const reason = window.prompt(`Audit note for marking ${row.name} as ${status}:`) || 'Updated in Immunisation due list';
    try {
      await mbmcApi.updateImmunisationStatus(row.id, { status, reason });
      toast.success('Immunisation status updated');
      load();
    } catch (e) {
      toast.error(e.message);
    }
  }

  if (loading && !data) return <LoadingBlock />;
  return (
    <div>
      <PageHeader title="Immunisation & Child Due List" subtitle="Age-eligible children (≤ 5 years) with controlled immunisation statuses and audited updates." />
      <Panel title={`Eligible Children (${data?.count ?? 0})`} noPadding>
        <DataTable
          columns={[
            { key: 'name', label: 'Child Name', render: (r) => <strong>{r.name}</strong> },
            { key: 'age', label: 'Age (yrs)' },
            { key: 'gender', label: 'Sex' },
            { key: 'familyHeadName', label: 'Parent / Head' },
            { key: 'buildingName', label: 'Area', render: (r) => r.buildingName || r.villageName },
            { key: 'immunisationStatus', label: 'Status', render: (r) => <StatusBadge label={r.immunisationStatus} /> },
            {
              key: 'actions',
              label: 'Update Status',
              render: (r) =>
                hasPerm('PROGRAMME_MCH_MANAGE') && (
                  <select
                    aria-label={`Immunisation status for ${r.name}`}
                    value={r.immunisationStatus}
                    onChange={(e) => updateStatus(r, e.target.value)}
                    style={{ ...inputStyle, width: '150px', padding: '5px 8px', fontSize: '12px' }}
                  >
                    <option value="DUE">DUE</option>
                    <option value="COMPLETED">COMPLETED</option>
                    <option value="MISSED">MISSED</option>
                    <option value="DEFERRED">DEFERRED</option>
                    <option value="TRANSFERRED_OUT">TRANSFERRED_OUT</option>
                    <option value="NOT_TRACEABLE">NOT_TRACEABLE</option>
                  </select>
                ),
            },
          ]}
          rows={data?.children || []}
        />
      </Panel>
    </div>
  );
}

export function MbmcNcdPage() {
  const { selectedFacilityId } = useMbmc();
  const toast = useToast();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    setLoading(true);
    mbmcApi.ncdQueue(selectedFacilityId).then(setData).catch((e) => toast.error(e.message)).finally(() => setLoading(false));
  }, [selectedFacilityId, toast]);

  if (loading && !data) return <LoadingBlock />;
  return (
    <div>
      <PageHeader title="NCD Screening & Follow-up" subtitle="Restricted non-communicable disease cohort tracking (Hypertension, Diabetes, Oncology follow-up)." />
      <Panel title={`Registered NCD Cases (${data?.count ?? 0})`} noPadding>
        <DataTable
          columns={[
            { key: 'name', label: 'Beneficiary', render: (r) => <strong>{r.name}</strong> },
            { key: 'age', label: 'Age' },
            { key: 'conditionType', label: 'Condition', render: (r) => <StatusBadge label={r.conditionType || 'CHRONIC_NCD'} tone="amber" /> },
            { key: 'followUpDueDate', label: 'Next Follow-up', render: (r) => fmtDate(r.followUpDueDate) },
            { key: 'buildingName', label: 'Area', render: (r) => r.buildingName || r.villageName },
            { key: 'facilityName', label: 'Facility' },
          ]}
          rows={data?.cases || []}
        />
      </Panel>
    </div>
  );
}

export function MbmcTbPage() {
  const { selectedFacilityId } = useMbmc();
  const toast = useToast();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    setLoading(true);
    mbmcApi.tbReferrals(selectedFacilityId).then(setData).catch((e) => toast.error(e.message)).finally(() => setLoading(false));
  }, [selectedFacilityId, toast]);

  if (loading && !data) return <LoadingBlock />;
  return (
    <div>
      <PageHeader title="TB & Clinical Referrals (Restricted)" subtitle="Narrow-scope referral acknowledgement and follow-up tracking." />
      <NoticeBanner tone="warning" title="External Portal Boundary">
        {data?.integrationNotice}
      </NoticeBanner>
      <Panel title="Referral Tracking Queue" noPadding>
        <DataTable
          columns={[
            { key: 'taskType', label: 'Type', render: (r) => <StatusBadge label={r.taskType} tone="slate" /> },
            { key: 'title', label: 'Referral Summary', render: (r) => <strong>{r.title}</strong> },
            { key: 'status', label: 'Status', render: (r) => <StatusBadge label={r.status} /> },
            { key: 'dueDate', label: 'Due Date', render: (r) => fmtDate(r.dueDate) },
            { key: 'ashaWorkerName', label: 'ASHA Worker', render: (r) => r.ashaWorkerName || r.ashaWorkerPhone },
            { key: 'choNote', label: 'Supervisor / CHO Note' },
          ]}
          rows={data?.referrals || []}
        />
      </Panel>
    </div>
  );
}

export function MbmcVectorPage() {
  const { selectedFacilityId, facilities, hasPerm } = useMbmc();
  const toast = useToast();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ facilityId: '', buildingName: '', householdsInspected: 20, containersChecked: 50, larvalFinding: 'NEGATIVE', feverCasesFound: 0, referralCount: 0, actionTaken: '' });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setData(await mbmcApi.vectorSurveillance(selectedFacilityId));
    } catch (e) {
      toast.error(e.message);
    } finally {
      setLoading(false);
    }
  }, [selectedFacilityId, toast]);

  useEffect(() => { load(); }, [load]);

  async function handleSave(e) {
    e.preventDefault();
    try {
      await mbmcApi.recordVectorInspection({ ...form, facilityId: form.facilityId ? Number(form.facilityId) : (selectedFacilityId || facilities[0]?.id) });
      toast.success('Vector surveillance inspection logged');
      setOpen(false);
      load();
    } catch (err) {
      toast.error(err.message);
    }
  }

  if (loading && !data) return <LoadingBlock />;
  return (
    <div>
      <PageHeader
        title="Vector-Borne Disease & Monsoon Surveillance"
        subtitle="Building-level container inspections, larval findings, source reduction actions, and threshold-based cluster signals."
        actions={
          hasPerm('PROGRAMME_OUTREACH_MANAGE') && (
            <button type="button" onClick={() => setOpen(true)} style={mbmcBtnStyle('primary')}>
              <Plus size={14} /> Log Inspection
            </button>
          )
        }
      />

      {(data?.clusterSignals || []).length > 0 && (
        <NoticeBanner tone="warning" title={`Cluster Signal Threshold Met (≥ ${data.thresholdConfig.thresholdCount} findings in ${data.thresholdConfig.windowDays} days)`}>
          {data.thresholdConfig.note}
        </NoticeBanner>
      )}

      <Panel title="Inspection Ledger" noPadding>
        <DataTable
          columns={[
            { key: 'inspectionDate', label: 'Date', render: (r) => fmtDate(r.inspectionDate) },
            { key: 'facilityName', label: 'Facility' },
            { key: 'buildingName', label: 'Building / Area', render: (r) => <strong>{r.buildingName}</strong> },
            { key: 'householdsInspected', label: 'Houses', align: 'right' },
            { key: 'containersChecked', label: 'Containers', align: 'right' },
            { key: 'larvalFinding', label: 'Larval Finding', render: (r) => <StatusBadge label={r.larvalFinding} /> },
            { key: 'feverCasesFound', label: 'Fever Cases', align: 'right' },
            { key: 'actionTaken', label: 'Source Reduction / Action' },
          ]}
          rows={data?.inspections || []}
        />
      </Panel>

      <ModalDialog open={open} title="Record Vector Surveillance Inspection" onClose={() => setOpen(false)}>
        <form onSubmit={handleSave} style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
          <div>
            <label style={labelStyle}>Facility *</label>
            <select required value={form.facilityId} onChange={(e) => setForm({ ...form, facilityId: e.target.value })} style={inputStyle}>
              <option value="">Select Facility</option>
              {facilities.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
            </select>
          </div>
          <div><label style={labelStyle}>Building / Locality *</label><input required value={form.buildingName} onChange={(e) => setForm({ ...form, buildingName: e.target.value })} style={inputStyle} /></div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '8px' }}>
            <div><label style={labelStyle}>Houses</label><input type="number" min={0} value={form.householdsInspected} onChange={(e) => setForm({ ...form, householdsInspected: Number(e.target.value) })} style={inputStyle} /></div>
            <div><label style={labelStyle}>Containers</label><input type="number" min={0} value={form.containersChecked} onChange={(e) => setForm({ ...form, containersChecked: Number(e.target.value) })} style={inputStyle} /></div>
            <div><label style={labelStyle}>Fever Cases</label><input type="number" min={0} value={form.feverCasesFound} onChange={(e) => setForm({ ...form, feverCasesFound: Number(e.target.value) })} style={inputStyle} /></div>
          </div>
          <div>
            <label style={labelStyle}>Larval Finding</label>
            <select value={form.larvalFinding} onChange={(e) => setForm({ ...form, larvalFinding: e.target.value })} style={inputStyle}>
              <option value="NEGATIVE">NEGATIVE</option>
              <option value="BREEDING_DETECTED">BREEDING_DETECTED</option>
              <option value="SOURCE_REDUCED">SOURCE_REDUCED</option>
            </select>
          </div>
          <div><label style={labelStyle}>Action Taken</label><textarea rows={2} value={form.actionTaken} onChange={(e) => setForm({ ...form, actionTaken: e.target.value })} style={inputStyle} /></div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
            <button type="button" onClick={() => setOpen(false)} style={mbmcBtnStyle('secondary')}>Cancel</button>
            <button type="submit" style={mbmcBtnStyle('primary')}>Save Inspection</button>
          </div>
        </form>
      </ModalDialog>
    </div>
  );
}

export function MbmcOutreachPage() {
  const { selectedFacilityId, facilities, hasPerm } = useMbmc();
  const toast = useToast();
  const [camps, setCamps] = useState([]);
  const [loading, setLoading] = useState(true);
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ title: '', programme: 'MATERNAL_CHILD', facilityId: '', venue: '', campDate: new Date().toISOString().split('T')[0], targetPopulation: '', mobilizedCount: 0 });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setCamps(await mbmcApi.listOutreachCamps(selectedFacilityId));
    } catch (e) {
      toast.error(e.message);
    } finally {
      setLoading(false);
    }
  }, [selectedFacilityId, toast]);

  useEffect(() => { load(); }, [load]);

  async function handleSave(e) {
    e.preventDefault();
    try {
      await mbmcApi.createOutreachCamp({ ...form, facilityId: form.facilityId ? Number(form.facilityId) : selectedFacilityId });
      toast.success('Outreach camp scheduled');
      setOpen(false);
      load();
    } catch (err) {
      toast.error(err.message);
    }
  }

  async function markCompleted(camp) {
    const att = Number(window.prompt('Attended count:', String(camp.attendedCount || camp.mobilizedCount || 0)));
    if (Number.isNaN(att)) return;
    try {
      await mbmcApi.updateOutreachCamp(camp.id, { attendedCount: att, servicesDelivered: att, status: 'COMPLETED' });
      toast.success('Camp outputs recorded');
      load();
    } catch (e) {
      toast.error(e.message);
    }
  }

  if (loading) return <LoadingBlock />;
  return (
    <div>
      <PageHeader
        title="Outreach, UHND & Health Camps"
        subtitle="Plan municipal health camps, track ASHA mobilisation, attendance, services delivered, and referrals."
        actions={
          hasPerm('PROGRAMME_OUTREACH_MANAGE') && (
            <button type="button" onClick={() => setOpen(true)} style={mbmcBtnStyle('primary')}>
              <Plus size={14} /> Schedule Outreach Camp
            </button>
          )
        }
      />
      <Panel title="Scheduled & Completed Outreach Events" noPadding>
        <DataTable
          columns={[
            { key: 'campDate', label: 'Date', render: (r) => fmtDate(r.campDate) },
            { key: 'title', label: 'Camp Title', render: (r) => <strong>{r.title}</strong> },
            { key: 'venue', label: 'Venue' },
            { key: 'facilityName', label: 'Facility' },
            { key: 'mobilizedCount', label: 'Mobilised', align: 'right' },
            { key: 'attendedCount', label: 'Attended', align: 'right' },
            { key: 'status', label: 'Status', render: (r) => <StatusBadge label={r.status} /> },
            {
              key: 'actions',
              label: 'Action',
              render: (r) =>
                r.status !== 'COMPLETED' && hasPerm('PROGRAMME_OUTREACH_MANAGE') && (
                  <button type="button" onClick={() => markCompleted(r)} style={mbmcBtnStyle('secondary')}>Record Attendance</button>
                ),
            },
          ]}
          rows={camps}
        />
      </Panel>
      <ModalDialog open={open} title="Schedule Outreach / UHND Camp" onClose={() => setOpen(false)}>
        <form onSubmit={handleSave} style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
          <div><label style={labelStyle}>Camp Title *</label><input required value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} style={inputStyle} /></div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
            <div>
              <label style={labelStyle}>Facility</label>
              <select value={form.facilityId} onChange={(e) => setForm({ ...form, facilityId: e.target.value })} style={inputStyle}>
                <option value="">Default</option>
                {facilities.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
              </select>
            </div>
            <div><label style={labelStyle}>Camp Date *</label><input type="date" required value={form.campDate} onChange={(e) => setForm({ ...form, campDate: e.target.value })} style={inputStyle} /></div>
          </div>
          <div><label style={labelStyle}>Venue *</label><input required value={form.venue} onChange={(e) => setForm({ ...form, venue: e.target.value })} style={inputStyle} /></div>
          <div><label style={labelStyle}>Target Population</label><input value={form.targetPopulation} onChange={(e) => setForm({ ...form, targetPopulation: e.target.value })} style={inputStyle} /></div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
            <button type="button" onClick={() => setOpen(false)} style={mbmcBtnStyle('secondary')}>Cancel</button>
            <button type="submit" style={mbmcBtnStyle('primary')}>Save Camp</button>
          </div>
        </form>
      </ModalDialog>
    </div>
  );
}
