import React, { useCallback, useEffect, useState } from 'react';
import { Bug, CalendarCheck, HeartPulse, Plus, ShieldAlert, Syringe } from 'lucide-react';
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

const IMMUNISATION_LABELS = {
  DUE: 'Due',
  COMPLETED: 'Done',
  MISSED: 'Missed',
  DEFERRED: 'Deferred',
  TRANSFERRED_OUT: 'Moved Out',
  NOT_TRACEABLE: 'Not Found',
};

const LARVAL_LABELS = {
  NEGATIVE: 'No Breeding',
  BREEDING_DETECTED: 'Breeding Found',
  SOURCE_REDUCED: 'Spot Cleared',
};

const LARVAL_TONES = {
  NEGATIVE: 'green',
  BREEDING_DETECTED: 'red',
  SOURCE_REDUCED: 'blue',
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

export function MbmcMchPage() {
  const { selectedFacilityId, hasPerm } = useMbmc();
  const toast = useToast();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [hrpTarget, setHrpTarget] = useState(null);
  const [hrpReason, setHrpReason] = useState('');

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

  useEffect(() => {
    load();
  }, [load]);

  async function submitHrp(e) {
    e.preventDefault();
    if (!hasPerm('PROGRAMME_MCH_MANAGE') || !hrpTarget || !hrpReason.trim()) return;
    const nextHrp = !hrpTarget.isHrp;
    try {
      await mbmcApi.updateMchRiskFlag({ memberId: hrpTarget.id, isHrp: nextHrp, riskReason: hrpReason.trim() });
      toast.success('Risk status updated');
      setHrpTarget(null);
      setHrpReason('');
      load();
    } catch (err) {
      toast.error(err.message);
    }
  }

  if (loading && !data) return <LoadingBlock />;
  return (
    <div>
      <PageHeader
        title="Maternal & Child Care"
        subtitle="Pregnant mothers & high-risk tracking"
      />
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: '12px', marginBottom: '18px' }}>
        <StatCard label="Pregnant Mothers" value={data?.totalPregnant ?? 0} icon={HeartPulse} tone="teal" />
        <StatCard
          label="High-Risk Cases"
          value={data?.hrpCount ?? 0}
          icon={ShieldAlert}
          tone={Number(data?.hrpCount) > 0 ? 'red' : 'slate'}
        />
      </div>
      <Panel title="Pregnant Mothers" noPadding>
        <DataTable
          columns={[
            { key: 'name', label: 'Mother', render: (r) => <strong>{r.name}</strong> },
            { key: 'age', label: 'Age' },
            {
              key: 'risk',
              label: 'Risk',
              render: (r) => <StatusBadge label={r.isHrp ? 'High Risk' : 'Routine'} tone={r.isHrp ? 'red' : 'green'} />,
            },
            { key: 'expectedDeliveryDate', label: 'Due Date', render: (r) => fmtDate(r.expectedDeliveryDate) },
            { key: 'buildingName', label: 'Building / Area', render: (r) => `${r.buildingName || r.villageName || '—'}` },
            { key: 'facilityName', label: 'Health Centre' },
            { key: 'followUpReason', label: 'Care Note' },
            ...(hasPerm('PROGRAMME_MCH_MANAGE')
              ? [
                  {
                    key: 'actions',
                    label: 'Update',
                    render: (r) => (
                      <button
                        type="button"
                        onClick={() => {
                          setHrpTarget(r);
                          setHrpReason('');
                        }}
                        style={touchBtn(r.isHrp ? 'secondary' : 'danger')}
                      >
                        {r.isHrp ? 'Mark Routine' : 'Confirm Risk'}
                      </button>
                    ),
                  },
                ]
              : []),
          ]}
          rows={data?.pregnantQueue || []}
        />
      </Panel>

      <ModalDialog
        open={Boolean(hrpTarget)}
        title={hrpTarget?.isHrp ? `Mark ${hrpTarget?.name} as Routine` : `Confirm High Risk · ${hrpTarget?.name || ''}`}
        onClose={() => setHrpTarget(null)}
      >
        <form onSubmit={submitHrp} style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
          <div>
            <label style={labelStyle}>Care Note *</label>
            <input
              required
              value={hrpReason}
              onChange={(e) => setHrpReason(e.target.value)}
              placeholder="e.g. Low haemoglobin or high BP"
              style={touchInput}
            />
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
            <button type="button" onClick={() => setHrpTarget(null)} style={touchBtn('secondary')}>Cancel</button>
            <button type="submit" style={touchBtn(hrpTarget?.isHrp ? 'primary' : 'danger')}>Save</button>
          </div>
        </form>
      </ModalDialog>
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

  useEffect(() => {
    load();
  }, [load]);

  async function updateStatus(row, status) {
    if (!hasPerm('PROGRAMME_MCH_MANAGE')) return;
    try {
      await mbmcApi.updateImmunisationStatus(row.id, { status, reason: 'Updated in Child Vaccinations' });
      toast.success(`${row.name} marked ${IMMUNISATION_LABELS[status] || status}`);
      load();
    } catch (e) {
      toast.error(e.message);
    }
  }

  if (loading && !data) return <LoadingBlock />;
  return (
    <div>
      <PageHeader
        title="Child Vaccinations"
        subtitle="Children under 5 due for vaccines"
      />
      <Panel
        title={
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: '8px' }}>
            <Syringe size={16} color="#0F766E" />
            Children Under 5 ({data?.count ?? 0})
          </span>
        }
        noPadding
      >
        <DataTable
          columns={[
            { key: 'name', label: 'Child', render: (r) => <strong>{r.name}</strong> },
            { key: 'age', label: 'Age (yrs)' },
            { key: 'gender', label: 'Gender' },
            { key: 'familyHeadName', label: 'Parent' },
            { key: 'buildingName', label: 'Area', render: (r) => r.buildingName || r.villageName || '—' },
            {
              key: 'immunisationStatus',
              label: 'Status',
              render: (r) => <StatusBadge label={IMMUNISATION_LABELS[r.immunisationStatus] || r.immunisationStatus} />,
            },
            ...(hasPerm('PROGRAMME_MCH_MANAGE')
              ? [
                  {
                    key: 'actions',
                    label: 'Update',
                    render: (r) => (
                      <select
                        aria-label={`Vaccination status for ${r.name}`}
                        value={r.immunisationStatus}
                        onChange={(e) => updateStatus(r, e.target.value)}
                        style={{ ...touchInput, width: '155px', padding: '6px 10px', fontSize: '13px' }}
                      >
                        <option value="DUE">Due</option>
                        <option value="COMPLETED">Done</option>
                        <option value="MISSED">Missed</option>
                        <option value="DEFERRED">Deferred</option>
                        <option value="TRANSFERRED_OUT">Moved Out</option>
                        <option value="NOT_TRACEABLE">Not Found</option>
                      </select>
                    ),
                  },
                ]
              : []),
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
      <PageHeader
        title="BP & Sugar Care"
        subtitle="Blood pressure, diabetes & chronic care"
      />
      <Panel title={`Care Cases (${data?.count ?? 0})`} noPadding>
        <DataTable
          columns={[
            { key: 'name', label: 'Person', render: (r) => <strong>{r.name}</strong> },
            { key: 'age', label: 'Age' },
            {
              key: 'conditionType',
              label: 'Condition',
              render: (r) => <StatusBadge label={String(r.conditionType || 'BP / Sugar').replace(/_/g, ' ')} tone="amber" />,
            },
            { key: 'followUpDueDate', label: 'Next Checkup', render: (r) => fmtDate(r.followUpDueDate) },
            { key: 'buildingName', label: 'Area', render: (r) => r.buildingName || r.villageName || '—' },
            { key: 'facilityName', label: 'Health Centre' },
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
      <PageHeader
        title="TB Follow-up"
        subtitle="Referrals & home follow-ups"
      />
      <Panel title="TB Referrals" noPadding>
        <DataTable
          columns={[
            {
              key: 'taskType',
              label: 'Type',
              render: (r) => <StatusBadge label={String(r.taskType || '').replace(/_/g, ' ')} tone="slate" />,
            },
            { key: 'title', label: 'Referral', render: (r) => <strong>{r.title}</strong> },
            { key: 'status', label: 'Status', render: (r) => <StatusBadge label={String(r.status || '').replace(/_/g, ' ')} /> },
            { key: 'dueDate', label: 'Due Date', render: (r) => fmtDate(r.dueDate) },
            { key: 'ashaWorkerName', label: 'ASHA', render: (r) => r.ashaWorkerName || r.ashaWorkerPhone },
            { key: 'choNote', label: 'Care Note' },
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
  const [form, setForm] = useState({
    facilityId: '',
    buildingName: '',
    householdsInspected: 20,
    containersChecked: 50,
    larvalFinding: 'NEGATIVE',
    feverCasesFound: 0,
    referralCount: 0,
    actionTaken: '',
  });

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

  useEffect(() => {
    load();
  }, [load]);

  async function handleSave(e) {
    e.preventDefault();
    if (!hasPerm('PROGRAMME_OUTREACH_MANAGE')) return;
    try {
      await mbmcApi.recordVectorInspection({
        ...form,
        facilityId: form.facilityId ? Number(form.facilityId) : (selectedFacilityId || facilities[0]?.id),
      });
      toast.success('Check saved');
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
        title="Fever & Vector"
        subtitle="Water checks, breeding alerts & fever cases"
        actions={
          hasPerm('PROGRAMME_OUTREACH_MANAGE') && (
            <button
              type="button"
              onClick={() => {
                setForm((prev) => ({
                  ...prev,
                  facilityId: prev.facilityId || String(selectedFacilityId || facilities[0]?.id || ''),
                }));
                setOpen(true);
              }}
              style={touchBtn('primary')}
            >
              <Plus size={15} /> Log Check
            </button>
          )
        }
      />

      {(data?.clusterSignals || []).length > 0 && (
        <NoticeBanner
          tone="warning"
          title={`Breeding Alert (${data.thresholdConfig.thresholdCount}+ in ${data.thresholdConfig.windowDays} days)`}
        >
          Verify high-breeding buildings and schedule spot clearing.
        </NoticeBanner>
      )}

      <Panel
        title={
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: '8px' }}>
            <Bug size={16} color="#0F766E" />
            Inspection Records
          </span>
        }
        noPadding
      >
        <DataTable
          columns={[
            { key: 'inspectionDate', label: 'Date', render: (r) => fmtDate(r.inspectionDate) },
            { key: 'facilityName', label: 'Health Centre' },
            { key: 'buildingName', label: 'Building / Area', render: (r) => <strong>{r.buildingName}</strong> },
            { key: 'householdsInspected', label: 'Houses', align: 'right' },
            { key: 'containersChecked', label: 'Water Spots', align: 'right' },
            {
              key: 'larvalFinding',
              label: 'Finding',
              render: (r) => (
                <StatusBadge
                  label={LARVAL_LABELS[r.larvalFinding] || r.larvalFinding}
                  tone={LARVAL_TONES[r.larvalFinding] || 'slate'}
                />
              ),
            },
            { key: 'feverCasesFound', label: 'Fever', align: 'right' },
            { key: 'actionTaken', label: 'Action' },
          ]}
          rows={data?.inspections || []}
        />
      </Panel>

      <ModalDialog open={open} title="Record Fever & Vector Check" onClose={() => setOpen(false)}>
        <form onSubmit={handleSave} style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
          <div>
            <label style={labelStyle}>Health Centre *</label>
            <select required value={form.facilityId} onChange={(e) => setForm({ ...form, facilityId: e.target.value })} style={touchInput}>
              <option value="">Select Health Centre</option>
              {facilities.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
            </select>
          </div>
          <div>
            <label style={labelStyle}>Building / Area *</label>
            <input required value={form.buildingName} onChange={(e) => setForm({ ...form, buildingName: e.target.value })} placeholder="e.g. Navghar Nagar - Building A" style={touchInput} />
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: '10px' }}>
            <div>
              <label style={labelStyle}>Houses Checked</label>
              <input type="number" min={0} value={form.householdsInspected} onChange={(e) => setForm({ ...form, householdsInspected: Number(e.target.value) })} style={touchInput} />
            </div>
            <div>
              <label style={labelStyle}>Water Spots</label>
              <input type="number" min={0} value={form.containersChecked} onChange={(e) => setForm({ ...form, containersChecked: Number(e.target.value) })} style={touchInput} />
            </div>
            <div>
              <label style={labelStyle}>Fever Cases</label>
              <input type="number" min={0} value={form.feverCasesFound} onChange={(e) => setForm({ ...form, feverCasesFound: Number(e.target.value) })} style={touchInput} />
            </div>
          </div>
          <div>
            <label style={labelStyle}>Breeding Status</label>
            <select value={form.larvalFinding} onChange={(e) => setForm({ ...form, larvalFinding: e.target.value })} style={touchInput}>
              <option value="NEGATIVE">No Breeding</option>
              <option value="BREEDING_DETECTED">Breeding Found</option>
              <option value="SOURCE_REDUCED">Spot Cleared</option>
            </select>
          </div>
          <div>
            <label style={labelStyle}>Action Taken</label>
            <textarea rows={2} value={form.actionTaken} onChange={(e) => setForm({ ...form, actionTaken: e.target.value })} placeholder="e.g. Tank emptied & treated" style={{ ...touchInput, minHeight: '64px' }} />
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', flexWrap: 'wrap' }}>
            <button type="button" onClick={() => setOpen(false)} style={touchBtn('secondary')}>Cancel</button>
            <button type="submit" style={touchBtn('primary')}>Save</button>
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
  const [attTarget, setAttTarget] = useState(null);
  const [attCount, setAttCount] = useState('0');
  const [form, setForm] = useState({
    title: '',
    programme: 'MATERNAL_CHILD',
    facilityId: '',
    venue: '',
    campDate: new Date().toISOString().split('T')[0],
    targetPopulation: '',
    mobilizedCount: 0,
  });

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

  useEffect(() => {
    load();
  }, [load]);

  async function handleSave(e) {
    e.preventDefault();
    if (!hasPerm('PROGRAMME_OUTREACH_MANAGE')) return;
    try {
      await mbmcApi.createOutreachCamp({ ...form, facilityId: form.facilityId ? Number(form.facilityId) : selectedFacilityId });
      toast.success('Health camp scheduled');
      setOpen(false);
      load();
    } catch (err) {
      toast.error(err.message);
    }
  }

  async function submitAttendance(e) {
    e.preventDefault();
    if (!hasPerm('PROGRAMME_OUTREACH_MANAGE') || !attTarget) return;
    const att = Number(attCount);
    if (Number.isNaN(att) || att < 0) return;
    try {
      await mbmcApi.updateOutreachCamp(attTarget.id, { attendedCount: att, servicesDelivered: att, status: 'COMPLETED' });
      toast.success('Attendance saved');
      setAttTarget(null);
      load();
    } catch (err) {
      toast.error(err.message);
    }
  }

  if (loading) return <LoadingBlock />;
  return (
    <div>
      <PageHeader
        title="Health Camps"
        subtitle="Health drives & attendance"
        actions={
          hasPerm('PROGRAMME_OUTREACH_MANAGE') && (
            <button type="button" onClick={() => setOpen(true)} style={touchBtn('primary')}>
              <Plus size={15} /> Plan Drive
            </button>
          )
        }
      />
      <Panel
        title={
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: '8px' }}>
            <CalendarCheck size={16} color="#0F766E" />
            Health Camps &amp; Drives
          </span>
        }
        noPadding
      >
        <DataTable
          columns={[
            { key: 'campDate', label: 'Date', render: (r) => fmtDate(r.campDate) },
            { key: 'title', label: 'Camp', render: (r) => <strong>{r.title}</strong> },
            { key: 'venue', label: 'Venue' },
            { key: 'facilityName', label: 'Health Centre' },
            { key: 'mobilizedCount', label: 'Invited', align: 'right' },
            { key: 'attendedCount', label: 'Attended', align: 'right' },
            { key: 'status', label: 'Status', render: (r) => <StatusBadge label={String(r.status || '').replace(/_/g, ' ')} /> },
            ...(hasPerm('PROGRAMME_OUTREACH_MANAGE')
              ? [
                  {
                    key: 'actions',
                    label: 'Manage',
                    render: (r) =>
                      r.status !== 'COMPLETED' && (
                        <button
                          type="button"
                          onClick={() => {
                            setAttTarget(r);
                            setAttCount(String(r.attendedCount || r.mobilizedCount || 0));
                          }}
                          style={touchBtn('secondary')}
                        >
                          Attendance
                        </button>
                      ),
                  },
                ]
              : []),
          ]}
          rows={camps}
        />
      </Panel>

      <ModalDialog open={open} title="Plan Health Drive" onClose={() => setOpen(false)}>
        <form onSubmit={handleSave} style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
          <div>
            <label style={labelStyle}>Camp Name *</label>
            <input required value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="e.g. Navghar Maternal & Child Camp" style={touchInput} />
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(175px, 1fr))', gap: '10px' }}>
            <div>
              <label style={labelStyle}>Health Centre</label>
              <select value={form.facilityId} onChange={(e) => setForm({ ...form, facilityId: e.target.value })} style={touchInput}>
                <option value="">Selected Centre</option>
                {facilities.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
              </select>
            </div>
            <div>
              <label style={labelStyle}>Date *</label>
              <input type="date" required value={form.campDate} onChange={(e) => setForm({ ...form, campDate: e.target.value })} style={touchInput} />
            </div>
          </div>
          <div>
            <label style={labelStyle}>Venue *</label>
            <input required value={form.venue} onChange={(e) => setForm({ ...form, venue: e.target.value })} placeholder="e.g. Municipal School Hall" style={touchInput} />
          </div>
          <div>
            <label style={labelStyle}>Target Group</label>
            <input value={form.targetPopulation} onChange={(e) => setForm({ ...form, targetPopulation: e.target.value })} placeholder="e.g. Mothers & children <5" style={touchInput} />
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', flexWrap: 'wrap' }}>
            <button type="button" onClick={() => setOpen(false)} style={touchBtn('secondary')}>Cancel</button>
            <button type="submit" style={touchBtn('primary')}>Save</button>
          </div>
        </form>
      </ModalDialog>

      <ModalDialog open={Boolean(attTarget)} title={`Attendance — ${attTarget?.title || ''}`} onClose={() => setAttTarget(null)}>
        <form onSubmit={submitAttendance} style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
          <div>
            <label style={labelStyle}>People Attended *</label>
            <input type="number" min={0} required value={attCount} onChange={(e) => setAttCount(e.target.value)} style={touchInput} />
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
            <button type="button" onClick={() => setAttTarget(null)} style={touchBtn('secondary')}>Cancel</button>
            <button type="submit" style={touchBtn('primary')}>Mark Completed</button>
          </div>
        </form>
      </ModalDialog>
    </div>
  );
}
