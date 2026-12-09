import React, { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Check, ClipboardList, History, Plus, RefreshCw, X } from 'lucide-react';
import { mbmcApi } from '../../api/mbmcClient';
import { useToast } from '../../context/ToastContext';
import {
  DataTable,
  DetailDrawer,
  DetailSection,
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
  const [searchParams, setSearchParams] = useSearchParams();
  const toast = useToast();

  const [assignments, setAssignments] = useState([]);
  const [workers, setWorkers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [statusFilter, setStatusFilter] = useState(searchParams.get('status') || '');
  const [search, setSearch] = useState(searchParams.get('q') || '');
  const [selectedIds, setSelectedIds] = useState([]);
  const [createOpen, setCreateOpen] = useState(false);
  const [selectedAssignment, setSelectedAssignment] = useState(null);
  const [historyRows, setHistoryRows] = useState([]);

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
    setError('');
    try {
      const [aRows, wRows] = await Promise.all([
        mbmcApi.listAssignments({
          facilityId: selectedFacilityId || undefined,
          status: statusFilter || undefined,
          search: search || undefined,
        }),
        mbmcApi.listAshas({ facilityId: selectedFacilityId || undefined }),
      ]);
      setAssignments(aRows);
      setWorkers(wRows);
    } catch (e) {
      setError(e.message || 'Unable to load activities');
    } finally {
      setLoading(false);
    }
  }, [selectedFacilityId, statusFilter, search]);

  useEffect(() => {
    load();
  }, [load]);

  function updateFilter(key, val) {
    if (key === 'status') setStatusFilter(val);
    if (key === 'q') setSearch(val);
    const next = new URLSearchParams(searchParams);
    if (val) next.set(key, val);
    else next.delete(key);
    setSearchParams(next, { replace: true });
  }

  async function handleCreate(e) {
    e.preventDefault();
    try {
      const res = await mbmcApi.createAssignment({ ...form, facilityId: selectedFacilityId });
      toast.success(`Activity ${res.assignmentCode} ${res.status === 'ASSIGNED' ? 'sent to ASHA app' : 'saved as draft'}`);
      setCreateOpen(false);
      load();
    } catch (err) {
      toast.error(err.message);
    }
  }

  async function handlePublish(a) {
    try {
      await mbmcApi.publishAssignment(a.id);
      toast.success(`${a.assignmentCode} published to ASHA worker`);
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
      toast.success('Activity cancelled');
      load();
    } catch (e) {
      toast.error(e.message);
    }
  }

  async function openDetail(a) {
    setSelectedAssignment(a);
    try {
      setHistoryRows(await mbmcApi.assignmentHistory(a.id));
    } catch (e) {
      toast.error(e.message);
      setHistoryRows([]);
    }
  }

  return (
    <div>
      <PageHeader
        title="Healthcare Activities & Assignments"
        subtitle="Assign, publish, and track field health activities synced with ASHA workers."
        actions={
          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
            <button type="button" onClick={load} style={mbmcBtnStyle('secondary')}>
              <RefreshCw size={14} /> Refresh
            </button>
            {hasPerm('ASSIGNMENT_CREATE') && (
              <button type="button" onClick={() => setCreateOpen(true)} style={mbmcBtnStyle('primary')}>
                <Plus size={14} /> New Activity
              </button>
            )}
          </div>
        }
      />

      <Panel
        title="Assigned Healthcare Activities"
        subtitle={`${assignments.length} activities`}
        right={
          <>
            <select value={statusFilter} onChange={(e) => updateFilter('status', e.target.value)} style={{ ...inputStyle, width: '175px' }}>
              <option value="">All Statuses</option>
              <option value="DRAFT">Draft</option>
              <option value="ASSIGNED">Assigned</option>
              <option value="IN_PROGRESS">In Progress</option>
              <option value="PENDING_VERIFICATION">Pending Review</option>
              <option value="VERIFIED">Verified</option>
              <option value="OVERDUE">Overdue</option>
              <option value="CANCELLED">Cancelled</option>
            </select>
            <input
              type="search"
              placeholder="Search code, building, ASHA..."
              value={search}
              onChange={(e) => updateFilter('q', e.target.value)}
              style={{ ...inputStyle, width: '210px' }}
            />
          </>
        }
        noPadding
      >
        <DataTable
          loading={loading}
          error={error}
          onRetry={load}
          selectable
          selectedIds={selectedIds}
          onSelectionChange={setSelectedIds}
          onRowClick={openDetail}
          columns={[
            {
              key: 'title',
              label: 'Activity & Area',
              render: (r) => (
                <div>
                  <div style={{ fontWeight: 700 }}>{r.title}</div>
                  <div style={{ fontSize: '11.5px', color: '#64748B' }}>
                    {r.assignmentCode} {r.buildingName ? `· ${r.buildingName}` : ''}
                  </div>
                </div>
              ),
            },
            { key: 'assignedToName', label: 'ASHA Worker', render: (r) => r.assignedToName || r.assignedToPhone },
            { key: 'priority', label: 'Priority', render: (r) => <StatusBadge label={r.priority} /> },
            { key: 'dueAt', label: 'Due Date', render: (r) => fmtDate(r.dueAt) },
            { key: 'status', label: 'Status', render: (r) => <StatusBadge label={r.status} /> },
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
                  <button type="button" onClick={() => openDetail(r)} style={mbmcBtnStyle('secondary')}>
                    <History size={12} /> Details
                  </button>
                </div>
              ),
            },
          ]}
          rows={assignments}
        />
      </Panel>

      <ModalDialog open={createOpen} title="Create & Assign Healthcare Activity" onClose={() => setCreateOpen(false)} width="620px">
        <form onSubmit={handleCreate} style={{ display: 'flex', flexDirection: 'column', gap: '11px' }}>
          <div>
            <label style={labelStyle}>Activity Title *</label>
            <input required value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="e.g. ANC Follow-up Visit - Building A" style={inputStyle} />
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
            <div>
              <label style={labelStyle}>Activity Type *</label>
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
            Send immediately to ASHA mobile app
          </label>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', marginTop: '6px' }}>
            <button type="button" onClick={() => setCreateOpen(false)} style={mbmcBtnStyle('secondary')}>Cancel</button>
            <button type="submit" style={mbmcBtnStyle('primary')}>
              <ClipboardList size={14} /> {form.publish ? 'Create & Send' : 'Save Draft'}
            </button>
          </div>
        </form>
      </ModalDialog>

      <DetailDrawer
        open={Boolean(selectedAssignment)}
        breadcrumbs={['MBMC Health Admin', 'Healthcare Activities', selectedAssignment?.assignmentCode || 'Activity']}
        title={selectedAssignment?.title || 'Activity Details'}
        subtitle={`${selectedAssignment?.assignmentCode || ''} · Assigned to ${selectedAssignment?.assignedToName || selectedAssignment?.assignedToPhone || '—'}`}
        backLabel="Back to Activities"
        onClose={() => setSelectedAssignment(null)}
      >
        {selectedAssignment && (
          <div>
            <DetailSection title="Activity Summary">
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '10px', fontSize: '13px' }}>
                <div><strong>Status:</strong> <StatusBadge label={selectedAssignment.status} /></div>
                <div><strong>Priority:</strong> <StatusBadge label={selectedAssignment.priority} /></div>
                <div><strong>Type:</strong> {selectedAssignment.taskType}</div>
                <div><strong>Target Location:</strong> {selectedAssignment.buildingName || 'General Area'} {selectedAssignment.flatUnitNumber || ''}</div>
                <div><strong>Due Date:</strong> {fmtDate(selectedAssignment.dueAt)}</div>
                <div><strong>App Update Status:</strong> {selectedAssignment.mobileSyncTaskStatus || 'Pending'}</div>
              </div>
              {selectedAssignment.instructions && (
                <div style={{ marginTop: '10px', padding: '10px', backgroundColor: '#F8FAFC', borderRadius: '6px', fontSize: '12.5px' }}>
                  <strong>Instructions:</strong> {selectedAssignment.instructions}
                </div>
              )}
            </DetailSection>

            <DetailSection title={`Review & Status History (${historyRows.length})`}>
              <DataTable
                pageSize={8}
                columns={[
                  { key: 'createdAt', label: 'Timestamp', render: (r) => fmtDateTime(r.createdAt) },
                  { key: 'fromStatus', label: 'From' },
                  { key: 'toStatus', label: 'To', render: (r) => <StatusBadge label={r.toStatus} /> },
                  { key: 'actor', label: 'Staff' },
                  { key: 'reason', label: 'Reason' },
                ]}
                rows={historyRows}
              />
            </DetailSection>
          </div>
        )}
      </DetailDrawer>
    </div>
  );
}

export function MbmcVisitsPage() {
  const { selectedFacilityId, hasPerm } = useMbmc();
  const [searchParams, setSearchParams] = useSearchParams();
  const toast = useToast();
  const [visits, setVisits] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [reviewFilter, setReviewFilter] = useState(searchParams.get('reviewStatus') || '');
  const [selectedVisit, setSelectedVisit] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      setVisits(await mbmcApi.listVisits({
        facilityId: selectedFacilityId || undefined,
        reviewStatus: reviewFilter || undefined,
      }));
    } catch (e) {
      setError(e.message || 'Unable to load field visit records');
    } finally {
      setLoading(false);
    }
  }, [selectedFacilityId, reviewFilter]);

  useEffect(() => {
    load();
  }, [load]);

  function updateReviewFilter(val) {
    setReviewFilter(val);
    const next = new URLSearchParams(searchParams);
    if (val) next.set('reviewStatus', val);
    else next.delete('reviewStatus');
    setSearchParams(next, { replace: true });
  }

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
        title="Field Sync & Review Queue"
        subtitle="Track field visit updates received from ASHA mobile devices and verify submissions."
        actions={
          <button type="button" onClick={load} style={mbmcBtnStyle('secondary')}>
            <RefreshCw size={14} /> Refresh
          </button>
        }
      />

      <NoticeBanner tone="info">
        Device timestamps show when the visit was saved on the phone versus received by the server. Supervisors cannot verify their own submissions.
      </NoticeBanner>

      <Panel
        title="Received Field Visits"
        subtitle={`${visits.length} visits`}
        right={
          <select value={reviewFilter} onChange={(e) => updateReviewFilter(e.target.value)} style={{ ...inputStyle, width: '210px' }}>
            <option value="">All Review States</option>
            <option value="PENDING_VERIFICATION">Needs Review</option>
            <option value="VERIFIED">Verified</option>
            <option value="RETURNED">Returned for Correction</option>
            <option value="REJECTED">Rejected</option>
            <option value="ESCALATED">Escalated</option>
          </select>
        }
        noPadding
      >
        <DataTable
          loading={loading}
          error={error}
          onRetry={load}
          onRowClick={setSelectedVisit}
          columns={[
            {
              key: 'ashaWorkerName',
              label: 'ASHA & Family',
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
              key: 'serverReceivedTime',
              label: 'Recorded / Received',
              render: (r) => (
                <div style={{ fontSize: '11.5px' }}>
                  <div>Phone: {fmtDateTime(r.localEndTime || r.localStartTime)}</div>
                  <div style={{ color: '#64748B' }}>Server: {fmtDateTime(r.serverReceivedTime)}</div>
                </div>
              ),
            },
            {
              key: 'reviewStatus',
              label: 'Review',
              render: (r) => <StatusBadge label={r.reviewStatus} />,
            },
            {
              key: 'actions',
              label: 'Action',
              render: (r) =>
                hasPerm('ASSIGNMENT_VERIFY') && (
                  <div style={{ display: 'flex', gap: '4px', flexWrap: 'wrap' }}>
                    <button type="button" onClick={() => handleReview(r, 'VERIFIED')} style={mbmcBtnStyle('primary')}>
                      <Check size={12} /> Verify
                    </button>
                    <button type="button" onClick={() => handleReview(r, 'RETURNED')} style={mbmcBtnStyle('secondary')}>
                      Return
                    </button>
                    <button type="button" onClick={() => handleReview(r, 'REJECTED')} style={mbmcBtnStyle('danger')} aria-label={`Reject visit ${r.id}`}>
                      <X size={12} />
                    </button>
                  </div>
                ),
            },
          ]}
          rows={visits}
        />
      </Panel>

      <DetailDrawer
        open={Boolean(selectedVisit)}
        breadcrumbs={['MBMC Health Admin', 'Sync & Field Issues', `Visit #${selectedVisit?.id || ''}`]}
        title={`Visit Record #${selectedVisit?.id || ''}`}
        subtitle={`${selectedVisit?.ashaWorkerName || selectedVisit?.ashaWorkerPhone || ''} · ${selectedVisit?.facilityName || 'MBMC'}`}
        backLabel="Back to Field Visits"
        onClose={() => setSelectedVisit(null)}
      >
        {selectedVisit && (
          <div>
            <DetailSection title="Visit & Sync Details">
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '10px', fontSize: '13px' }}>
                <div><strong>Visit Status:</strong> <StatusBadge label={selectedVisit.visitStatus} /></div>
                <div><strong>Review Status:</strong> <StatusBadge label={selectedVisit.reviewStatus} /></div>
                <div><strong>Upload Source:</strong> <StatusBadge label={selectedVisit.syncStatus} tone="blue" /></div>
                <div><strong>Family / Member:</strong> {selectedVisit.familyHeadName || '—'} {selectedVisit.memberName ? `(${selectedVisit.memberName})` : ''}</div>
                <div><strong>Phone Time:</strong> {fmtDateTime(selectedVisit.localEndTime || selectedVisit.localStartTime)}</div>
                <div><strong>Server Received:</strong> {fmtDateTime(selectedVisit.serverReceivedTime)}</div>
              </div>
              {selectedVisit.notes && (
                <div style={{ marginTop: '10px', padding: '10px', backgroundColor: '#F8FAFC', borderRadius: '6px', fontSize: '12.5px' }}>
                  <strong>Field Notes:</strong> {selectedVisit.notes}
                </div>
              )}
              {selectedVisit.decisionReason && (
                <div style={{ marginTop: '8px', padding: '10px', backgroundColor: '#FFFBEB', borderRadius: '6px', fontSize: '12.5px' }}>
                  <strong>Reviewer Note:</strong> {selectedVisit.decisionReason}
                </div>
              )}
            </DetailSection>
          </div>
        )}
      </DetailDrawer>
    </div>
  );
}
