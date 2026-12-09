import React, { useCallback, useEffect, useState } from 'react';
import { Check, ClipboardList, History, Plus, RefreshCw, X } from 'lucide-react';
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
  fmtDate,
  fmtDateTime,
  inputStyle,
  labelStyle,
  mbmcBtnStyle,
  useMbmc,
} from './mbmcUi';

export function MbmcAssignmentsPage() {
  const { selectedFacilityId, hasPerm } = useMbmc();
  const toast = useToast();

  const [assignments, setAssignments] = useState([]);
  const [workers, setWorkers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState('');
  const [search, setSearch] = useState('');
  const [createOpen, setCreateOpen] = useState(false);
  const [historyModal, setHistoryModal] = useState(null);

  const today = new Date().toISOString().split('T')[0];
  const nextWeek = new Date(Date.now() + 7 * 86400000).toISOString().split('T')[0];
  const [form, setForm] = useState({
    title: '',
    taskType: 'HOUSEHOLD_SURVEY',
    priority: 'HIGH',
    assignedToPhone: '',
    buildingName: '',
    wing: '',
    floor: '',
    flatUnitNumber: '',
    startDate: today,
    dueAt: nextWeek,
    instructions: '',
    publish: true,
    allowDuplicate: false,
  });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [aRows, wRows] = await Promise.all([
        mbmcApi.listAssignments({ facilityId: selectedFacilityId || undefined, status: statusFilter || undefined, search: search || undefined }),
        mbmcApi.listAshas({ facilityId: selectedFacilityId || undefined }),
      ]);
      setAssignments(aRows);
      setWorkers(wRows);
    } catch (e) {
      toast.error(e.message);
    } finally {
      setLoading(false);
    }
  }, [selectedFacilityId, statusFilter, search, toast]);

  useEffect(() => { load(); }, [load]);

  async function handleCreate(e) {
    e.preventDefault();
    try {
      const res = await mbmcApi.createAssignment({ ...form, facilityId: selectedFacilityId });
      toast.success(`Assignment ${res.assignmentCode} ${res.status === 'ASSIGNED' ? 'published to ASHA mobile sync' : 'saved as draft'}`);
      setCreateOpen(false);
      load();
    } catch (err) {
      toast.error(err.message);
    }
  }

  async function handlePublish(a) {
    try {
      await mbmcApi.publishAssignment(a.id);
      toast.success(`${a.assignmentCode} published to ASHA mobile sync`);
      load();
    } catch (e) {
      toast.error(e.message);
    }
  }

  async function handleCancel(a) {
    const reason = window.prompt(`Enter mandatory cancellation reason for ${a.assignmentCode}:`);
    if (!reason || !reason.trim()) return;
    try {
      await mbmcApi.cancelAssignment(a.id, reason.trim());
      toast.success('Assignment cancelled');
      load();
    } catch (e) {
      toast.error(e.message);
    }
  }

  async function openHistory(a) {
    try {
      const h = await mbmcApi.assignmentHistory(a.id);
      setHistoryModal({ assignment: a, rows: h });
    } catch (e) {
      toast.error(e.message);
    }
  }

  return (
    <div>
      <PageHeader
        title="Assignment Management"
        subtitle="Create, publish, monitor, reassign, and audit field assignments synced directly with the ASHA offline mobile application."
        actions={
          hasPerm('ASSIGNMENT_CREATE') && (
            <button type="button" onClick={() => setCreateOpen(true)} style={mbmcBtnStyle('primary')}>
              <Plus size={14} /> Create Assignment
            </button>
          )
        }
      />

      <Panel
        title="Field Assignments"
        subtitle={`${assignments.length} assignments`}
        right={
          <>
            <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} style={{ ...inputStyle, width: '170px' }}>
              <option value="">All Statuses</option>
              <option value="DRAFT">Draft</option>
              <option value="ASSIGNED">Assigned</option>
              <option value="IN_PROGRESS">In Progress</option>
              <option value="PENDING_VERIFICATION">Pending Verification</option>
              <option value="VERIFIED">Verified</option>
              <option value="OVERDUE">Overdue</option>
              <option value="CANCELLED">Cancelled</option>
            </select>
            <input type="search" placeholder="Search code, building, ASHA..." value={search} onChange={(e) => setSearch(e.target.value)} style={{ ...inputStyle, width: '210px' }} />
          </>
        }
        noPadding
      >
        {loading ? (
          <LoadingBlock />
        ) : (
          <DataTable
            columns={[
              { key: 'assignmentCode', label: 'Code', render: (r) => <strong>{r.assignmentCode}</strong> },
              {
                key: 'title',
                label: 'Assignment & Target',
                render: (r) => (
                  <div>
                    <div style={{ fontWeight: 700 }}>{r.title}</div>
                    <div style={{ fontSize: '11.5px', color: '#64748B' }}>
                      {r.taskType} {r.buildingName ? `· ${r.buildingName}` : ''}
                    </div>
                  </div>
                ),
              },
              { key: 'assignedToName', label: 'ASHA Worker', render: (r) => r.assignedToName || r.assignedToPhone },
              { key: 'priority', label: 'Priority', render: (r) => <StatusBadge label={r.priority} /> },
              { key: 'dueAt', label: 'Due Date', render: (r) => fmtDate(r.dueAt) },
              {
                key: 'status',
                label: 'Workflow Status',
                render: (r) => (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '3px' }}>
                    <StatusBadge label={r.status} />
                    {r.linkedFollowUpTaskId && (
                      <span style={{ fontSize: '10.5px', color: '#475569' }}>
                        Mobile Sync: {r.mobileSyncTaskStatus || 'QUEUED'}
                      </span>
                    )}
                  </div>
                ),
              },
              {
                key: 'actions',
                label: 'Actions',
                render: (r) => (
                  <div style={{ display: 'flex', gap: '5px', flexWrap: 'wrap' }}>
                    {r.status === 'DRAFT' && hasPerm('ASSIGNMENT_CREATE') && (
                      <button type="button" onClick={() => handlePublish(r)} style={mbmcBtnStyle('primary')}>Publish</button>
                    )}
                    {!['CANCELLED', 'VERIFIED'].includes(r.status) && hasPerm('ASSIGNMENT_CREATE') && (
                      <button type="button" onClick={() => handleCancel(r)} style={mbmcBtnStyle('danger')}>Cancel</button>
                    )}
                    <button type="button" onClick={() => openHistory(r)} style={mbmcBtnStyle('secondary')}>
                      <History size={12} /> Trail
                    </button>
                  </div>
                ),
              },
            ]}
            rows={assignments}
          />
        )}
      </Panel>

      <ModalDialog open={createOpen} title="Create & Publish Field Assignment" onClose={() => setCreateOpen(false)} width="620px">
        <form onSubmit={handleCreate} style={{ display: 'flex', flexDirection: 'column', gap: '11px' }}>
          <div>
            <label style={labelStyle}>Assignment Title *</label>
            <input required value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="e.g. ANC & Vector Surveillance Sweep - Building A" style={inputStyle} />
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
            <div>
              <label style={labelStyle}>Task Type *</label>
              <select value={form.taskType} onChange={(e) => setForm({ ...form, taskType: e.target.value })} style={inputStyle}>
                <option value="HOUSEHOLD_SURVEY">Household Survey</option>
                <option value="ANC_FOLLOWUP">ANC / Maternal Follow-up</option>
                <option value="IMMUNIZATION_DUE">Immunisation Mobilisation</option>
                <option value="NCD_SCREENING">NCD Screening</option>
                <option value="TB_REFERRAL_FOLLOWUP">TB Referral Follow-up</option>
                <option value="VECTOR_CONTROL">Vector-Borne Surveillance</option>
                <option value="OUTREACH_MOBILIZATION">Outreach Camp Mobilisation</option>
                <option value="GENERAL_VISIT">General Visit</option>
              </select>
            </div>
            <div>
              <label style={labelStyle}>Priority *</label>
              <select value={form.priority} onChange={(e) => setForm({ ...form, priority: e.target.value })} style={inputStyle}>
                <option value="ROUTINE">Routine</option>
                <option value="DUE_SOON">Due Soon</option>
                <option value="HIGH">High</option>
                <option value="URGENT">Urgent</option>
              </select>
            </div>
          </div>
          <div>
            <label style={labelStyle}>Assign to Active ASHA Worker *</label>
            <select required value={form.assignedToPhone} onChange={(e) => setForm({ ...form, assignedToPhone: e.target.value })} style={inputStyle}>
              <option value="">Select ASHA Worker...</option>
              {workers.filter((w) => w.isActive).map((w) => (
                <option key={w.phone} value={w.phone}>{w.name} ({w.villageName})</option>
              ))}
            </select>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr 1fr', gap: '8px' }}>
            <div><label style={labelStyle}>Target Building</label><input value={form.buildingName} onChange={(e) => setForm({ ...form, buildingName: e.target.value })} placeholder="e.g. Sai Residency" style={inputStyle} /></div>
            <div><label style={labelStyle}>Wing</label><input value={form.wing} onChange={(e) => setForm({ ...form, wing: e.target.value })} style={inputStyle} /></div>
            <div><label style={labelStyle}>Flat</label><input value={form.flatUnitNumber} onChange={(e) => setForm({ ...form, flatUnitNumber: e.target.value })} style={inputStyle} /></div>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
            <div><label style={labelStyle}>Start Date *</label><input type="date" required value={form.startDate} onChange={(e) => setForm({ ...form, startDate: e.target.value })} style={inputStyle} /></div>
            <div><label style={labelStyle}>Due Date *</label><input type="date" required value={form.dueAt} onChange={(e) => setForm({ ...form, dueAt: e.target.value })} style={inputStyle} /></div>
          </div>
          <div>
            <label style={labelStyle}>Supervisor Instructions</label>
            <textarea rows={2} value={form.instructions} onChange={(e) => setForm({ ...form, instructions: e.target.value })} style={inputStyle} />
          </div>
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', fontSize: '12.5px', fontWeight: 600 }}>
            <input type="checkbox" checked={form.publish} onChange={(e) => setForm({ ...form, publish: e.target.checked })} />
            Publish immediately to ASHA mobile sync queue
          </label>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', marginTop: '6px' }}>
            <button type="button" onClick={() => setCreateOpen(false)} style={mbmcBtnStyle('secondary')}>Cancel</button>
            <button type="submit" style={mbmcBtnStyle('primary')}>
              <ClipboardList size={14} /> {form.publish ? 'Create & Publish' : 'Save Draft'}
            </button>
          </div>
        </form>
      </ModalDialog>

      <ModalDialog
        open={Boolean(historyModal)}
        title={`Assignment Audit Trail — ${historyModal?.assignment?.assignmentCode}`}
        onClose={() => setHistoryModal(null)}
      >
        <DataTable
          columns={[
            { key: 'createdAt', label: 'Timestamp', render: (r) => fmtDateTime(r.createdAt) },
            { key: 'fromStatus', label: 'From' },
            { key: 'toStatus', label: 'To', render: (r) => <StatusBadge label={r.toStatus} /> },
            { key: 'actor', label: 'Actor' },
            { key: 'reason', label: 'Reason' },
          ]}
          rows={historyModal?.rows || []}
        />
      </ModalDialog>
    </div>
  );
}

export function MbmcVisitsPage() {
  const { selectedFacilityId, hasPerm } = useMbmc();
  const toast = useToast();
  const [visits, setVisits] = useState([]);
  const [loading, setLoading] = useState(true);
  const [reviewFilter, setReviewFilter] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setVisits(await mbmcApi.listVisits({ facilityId: selectedFacilityId || undefined, reviewStatus: reviewFilter || undefined }));
    } catch (e) {
      toast.error(e.message);
    } finally {
      setLoading(false);
    }
  }, [selectedFacilityId, reviewFilter, toast]);

  useEffect(() => { load(); }, [load]);

  async function handleReview(visit, decision) {
    let reason = '';
    if (decision !== 'VERIFIED') {
      reason = window.prompt(`Enter mandatory reason for ${decision}:`) || '';
      if (!reason.trim()) return;
    }
    try {
      await mbmcApi.reviewVisit(visit.id, decision, reason.trim() || 'Verified by supervisor');
      toast.success(`Visit #${visit.id} marked ${decision}`);
      load();
    } catch (e) {
      toast.error(e.message);
    }
  }

  return (
    <div>
      <PageHeader
        title="Field Visit Monitoring & Verification Queue"
        subtitle="Distinguishes local mobile device event time from server receipt time, tracks offline sync status, and supports supervisor review."
        actions={
          <button type="button" onClick={load} style={mbmcBtnStyle('secondary')}>
            <RefreshCw size={14} /> Refresh
          </button>
        }
      />

      <NoticeBanner tone="info">
        Location or timestamp metadata indicates device sync telemetry only and never implies proof that a clinical service was delivered. Reviewers cannot verify their own field submissions.
      </NoticeBanner>

      <Panel
        title="Synced Field Visits"
        subtitle={`${visits.length} visits`}
        right={
          <select value={reviewFilter} onChange={(e) => setReviewFilter(e.target.value)} style={{ ...inputStyle, width: '200px' }}>
            <option value="">All Verification States</option>
            <option value="PENDING_VERIFICATION">Pending Verification</option>
            <option value="VERIFIED">Verified</option>
            <option value="RETURNED">Returned for Correction</option>
            <option value="REJECTED">Rejected</option>
            <option value="ESCALATED">Escalated</option>
          </select>
        }
        noPadding
      >
        {loading ? (
          <LoadingBlock />
        ) : (
          <DataTable
            columns={[
              {
                key: 'worker',
                label: 'ASHA & Building',
                render: (r) => (
                  <div>
                    <strong>{r.ashaWorkerName || r.ashaWorkerPhone}</strong>
                    <div style={{ fontSize: '11.5px', color: '#64748B' }}>
                      {r.buildingName || 'House'} {r.flatUnitNumber ? `· ${r.flatUnitNumber}` : ''} {r.familyHeadName ? `(${r.familyHeadName})` : ''}
                    </div>
                  </div>
                ),
              },
              { key: 'visitStatus', label: 'Visit Outcome', render: (r) => <StatusBadge label={r.visitStatus} /> },
              {
                key: 'timestamps',
                label: 'Local vs Server Time',
                render: (r) => (
                  <div style={{ fontSize: '11.5px' }}>
                    <div>Local: {fmtDateTime(r.localEndTime || r.localStartTime)}</div>
                    <div style={{ color: '#64748B' }}>Server: {fmtDateTime(r.serverReceivedTime)}</div>
                  </div>
                ),
              },
              { key: 'syncStatus', label: 'Sync', render: (r) => <StatusBadge label={r.syncStatus} tone="blue" /> },
              {
                key: 'reviewStatus',
                label: 'Verification',
                render: (r) => (
                  <div>
                    <StatusBadge label={r.reviewStatus} />
                    {r.decisionReason && <div style={{ fontSize: '11px', color: '#64748B', marginTop: '2px' }}>{r.decisionReason}</div>}
                  </div>
                ),
              },
              {
                key: 'actions',
                label: 'Supervisor Action',
                render: (r) =>
                  hasPerm('ASSIGNMENT_VERIFY') && (
                    <div style={{ display: 'flex', gap: '4px', flexWrap: 'wrap' }}>
                      <button type="button" onClick={() => handleReview(r, 'VERIFIED')} style={mbmcBtnStyle('primary')}>
                        <Check size={12} /> Verify
                      </button>
                      <button type="button" onClick={() => handleReview(r, 'RETURNED')} style={mbmcBtnStyle('secondary')}>
                        Return
                      </button>
                      <button type="button" onClick={() => handleReview(r, 'REJECTED')} style={mbmcBtnStyle('danger')}>
                        <X size={12} />
                      </button>
                    </div>
                  ),
              },
            ]}
            rows={visits}
          />
        )}
      </Panel>
    </div>
  );
}
