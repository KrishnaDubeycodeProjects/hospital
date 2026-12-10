import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Check,
  CheckCircle2,
  ClipboardList,
  History,
  MapPin,
  Plus,
  RefreshCw,
  Send,
  UserCheck,
  X,
} from 'lucide-react';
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

const TASK_TYPE_LABELS = {
  HOUSEHOLD_SURVEY: 'House Survey',
  ANC_FOLLOWUP: 'Pregnant Care (ANC)',
  IMMUNIZATION_DUE: 'Child Vaccine',
  NCD_SCREENING: 'BP & Sugar Check',
  TB_REFERRAL_FOLLOWUP: 'TB Follow-up',
  VECTOR_CONTROL: 'Mosquito & Fever Check',
  OUTREACH_MOBILIZATION: 'Health Camp',
  GENERAL_VISIT: 'General Visit',
};

const STATUS_LABELS = {
  DRAFT: 'Draft',
  ASSIGNED: 'Assigned',
  ACCEPTED: 'Accepted',
  IN_PROGRESS: 'In Progress',
  COMPLETED: 'Completed',
  PENDING_VERIFICATION: 'Waiting Confirm',
  VERIFIED: 'Confirmed',
  LOCATION_VERIFIED: 'Location Verified',
  OVERDUE: 'Overdue',
  CANCELLED: 'Cancelled',
  RETURNED: 'Sent Back',
  REJECTED: 'Declined',
  ESCALATED: 'Escalated',
  ROUTINE: 'Normal',
  DUE_SOON: 'Due Soon',
  HIGH: 'High',
  URGENT: 'Urgent',
  Completed: 'Completed',
};

function plainStatus(val) {
  if (!val) return '—';
  return STATUS_LABELS[val] || STATUS_LABELS[String(val).toUpperCase()] || String(val).replace(/_/g, ' ');
}

function statusToneFor(val) {
  const s = String(val || '').toUpperCase();
  if (['VERIFIED', 'LOCATION_VERIFIED', 'COMPLETED'].includes(s)) return 'green';
  if (['ASSIGNED', 'ACCEPTED', 'IN_PROGRESS', 'ROUTINE'].includes(s)) return 'blue';
  if (['DRAFT', 'PENDING_VERIFICATION', 'DUE_SOON', 'RETURNED'].includes(s)) return 'amber';
  if (['OVERDUE', 'CANCELLED', 'REJECTED', 'ESCALATED', 'HIGH', 'URGENT'].includes(s)) return 'red';
  return 'slate';
}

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

export function MbmcAssignmentsPage() {
  const { selectedFacilityId, hasPerm } = useMbmc();
  const [searchParams, setSearchParams] = useSearchParams();
  const toast = useToast();

  const [assignments, setAssignments] = useState([]);
  const [workers, setWorkers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busyAction, setBusyAction] = useState(false);
  const [error, setError] = useState('');
  const [statusFilter, setStatusFilter] = useState(searchParams.get('status') || '');
  const [search, setSearch] = useState(searchParams.get('q') || '');
  const [selectedIds, setSelectedIds] = useState([]);
  const [createOpen, setCreateOpen] = useState(false);
  const [selectedAssignment, setSelectedAssignment] = useState(null);
  const [historyRows, setHistoryRows] = useState([]);

  const [reassignTarget, setReassignTarget] = useState(null);
  const [reassignForm, setReassignForm] = useState({ assignedToPhone: '', reason: '' });

  const [cancelTarget, setCancelTarget] = useState(null);
  const [cancelReason, setCancelReason] = useState('');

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
      setAssignments(Array.isArray(aRows) ? aRows : []);
      setWorkers(Array.isArray(wRows) ? wRows : []);
    } catch (e) {
      setError(e.message || 'Unable to load activities');
    } finally {
      setLoading(false);
    }
  }, [selectedFacilityId, statusFilter, search]);

  useEffect(() => {
    load();
  }, [load]);

  const counts = useMemo(() => {
    const drafts = assignments.filter((a) => a.status === 'DRAFT').length;
    const confirmable = assignments.filter((a) => !['DRAFT', 'VERIFIED', 'CANCELLED'].includes(a.status)).length;
    const confirmed = assignments.filter((a) => a.status === 'VERIFIED').length;
    return { drafts, confirmable, confirmed };
  }, [assignments]);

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
      setForm((prev) => ({ ...prev, title: '', buildingName: '', wing: '', floor: '', flatUnitNumber: '', instructions: '' }));
      load();
    } catch (err) {
      toast.error(err.message);
    }
  }

  async function handlePublish(a) {
    try {
      await mbmcApi.publishAssignment(a.id);
      toast.success(`${a.assignmentCode} sent to ASHA worker`);
      load();
    } catch (e) {
      toast.error(e.message);
    }
  }

  async function handleVerifySingle(a) {
    try {
      await mbmcApi.verifyAssignment(a.id, 'Confirmed by health officer');
      toast.success(`${a.assignmentCode} confirmed`);
      load();
    } catch (e) {
      toast.error(e.message);
    }
  }

  async function handleConfirmAll(idsOnly = null) {
    setBusyAction(true);
    try {
      const res = await mbmcApi.confirmAllAssignments({
        assignmentIds: idsOnly && idsOnly.length > 0 ? idsOnly : undefined,
        action: 'CONFIRM_WORK',
        facilityId: selectedFacilityId || undefined,
      });
      const count = res?.confirmedCount ?? res?.updatedCount ?? 0;
      toast.success(count > 0 ? `Confirmed ${count} activit${count === 1 ? 'y' : 'ies'}` : 'All eligible activities are already confirmed');
      setSelectedIds([]);
      load();
    } catch (e) {
      toast.error(e.message);
    } finally {
      setBusyAction(false);
    }
  }

  async function handlePublishAllDrafts() {
    setBusyAction(true);
    try {
      const res = await mbmcApi.confirmAllAssignments({
        action: 'PUBLISH_ALL',
        facilityId: selectedFacilityId || undefined,
      });
      const count = res?.publishedCount ?? res?.confirmedCount ?? res?.updatedCount ?? 0;
      toast.success(count > 0 ? `Published ${count} draft${count === 1 ? '' : 's'} to ASHA workers` : 'No draft activities waiting to publish');
      load();
    } catch (e) {
      toast.error(e.message);
    } finally {
      setBusyAction(false);
    }
  }

  async function submitReassign(e) {
    e.preventDefault();
    if (!reassignTarget || !reassignForm.assignedToPhone) return;
    try {
      await mbmcApi.reassignAssignment(reassignTarget.id, {
        assignedToPhone: reassignForm.assignedToPhone,
        reason: reassignForm.reason.trim() || 'Reassigned by officer',
      });
      toast.success(`${reassignTarget.assignmentCode} reassigned`);
      setReassignTarget(null);
      setReassignForm({ assignedToPhone: '', reason: '' });
      load();
    } catch (err) {
      toast.error(err.message);
    }
  }

  async function submitCancel(e) {
    e.preventDefault();
    if (!cancelTarget || !cancelReason.trim()) return;
    try {
      await mbmcApi.cancelAssignment(cancelTarget.id, cancelReason.trim());
      toast.success('Activity cancelled');
      setCancelTarget(null);
      setCancelReason('');
      load();
    } catch (err) {
      toast.error(err.message);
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

  const activeWorkers = useMemo(() => workers.filter((w) => w.isActive !== false), [workers]);

  return (
    <div>
      <PageHeader
        title="ASHA Healthcare Work"
        subtitle="Assign field health tasks, publish drafts to ASHA workers, and confirm completed work in one tap."
        actions={
          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', width: '100%' }}>
            <button type="button" onClick={load} style={touchBtn('secondary')}>
              <RefreshCw size={15} /> Refresh
            </button>
            {hasPerm('ASSIGNMENT_CREATE') && counts.drafts > 0 && (
              <button type="button" disabled={busyAction} onClick={handlePublishAllDrafts} style={touchBtn('secondary')}>
                <Send size={15} /> Publish All Drafts ({counts.drafts})
              </button>
            )}
            {hasPerm('ASSIGNMENT_VERIFY') && selectedIds.length > 0 && (
              <button type="button" disabled={busyAction} onClick={() => handleConfirmAll(selectedIds)} style={touchBtn('primary')}>
                <CheckCircle2 size={15} /> Confirm Selected ({selectedIds.length})
              </button>
            )}
            {hasPerm('ASSIGNMENT_VERIFY') && (
              <button
                type="button"
                disabled={busyAction}
                onClick={() => handleConfirmAll(null)}
                style={touchBtn('primary', { backgroundColor: '#047857', borderColor: '#047857' })}
              >
                <CheckCircle2 size={15} /> Confirm All Pending ({counts.confirmable})
              </button>
            )}
            {hasPerm('ASSIGNMENT_CREATE') && (
              <button type="button" onClick={() => setCreateOpen(true)} style={touchBtn('primary')}>
                <Plus size={15} /> New Activity
              </button>
            )}
          </div>
        }
      />

      <NoticeBanner tone="success" title="Auto-Confirmed by 50m Location Lock">
        GPS-bound ASHA field visits are verified automatically on site. Use <strong>Confirm All Pending</strong> to close any remaining tasks in one tap.
      </NoticeBanner>

      <Panel
        title="Field Activities"
        subtitle={`${assignments.length} total · ${counts.confirmed} confirmed · ${counts.confirmable} open`}
        right={
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', width: '100%', maxWidth: '460px' }}>
            <select
              aria-label="Filter by status"
              value={statusFilter}
              onChange={(e) => updateFilter('status', e.target.value)}
              style={{ ...touchInput, flex: '1 1 165px' }}
            >
              <option value="">All Statuses</option>
              <option value="DRAFT">Draft</option>
              <option value="ASSIGNED">Assigned</option>
              <option value="IN_PROGRESS">In Progress</option>
              <option value="COMPLETED">Completed</option>
              <option value="PENDING_VERIFICATION">Waiting Confirm</option>
              <option value="VERIFIED">Confirmed</option>
              <option value="OVERDUE">Overdue</option>
              <option value="CANCELLED">Cancelled</option>
            </select>
            <input
              type="search"
              placeholder="Search task, building, ASHA..."
              value={search}
              onChange={(e) => updateFilter('q', e.target.value)}
              style={{ ...touchInput, flex: '1 1 190px' }}
            />
          </div>
        }
        noPadding
      >
        <DataTable
          loading={loading}
          error={error}
          onRetry={load}
          selectable={hasPerm('ASSIGNMENT_VERIFY')}
          selectedIds={selectedIds}
          onSelectionChange={setSelectedIds}
          onRowClick={openDetail}
          bulkActions={
            hasPerm('ASSIGNMENT_VERIFY') && (
              <button type="button" disabled={busyAction} onClick={() => handleConfirmAll(selectedIds)} style={touchBtn('primary')}>
                <CheckCircle2 size={14} /> Confirm Selected ({selectedIds.length})
              </button>
            )
          }
          columns={[
            {
              key: 'title',
              label: 'Activity & Area',
              render: (r) => (
                <div>
                  <div style={{ fontWeight: 700, color: '#0F172A' }}>{r.title}</div>
                  <div style={{ fontSize: '12px', color: '#64748B' }}>
                    {TASK_TYPE_LABELS[r.taskType] || r.taskType}
                    {r.buildingName ? ` · ${r.buildingName}` : ''}
                    {r.assignmentCode ? ` · ${r.assignmentCode}` : ''}
                  </div>
                </div>
              ),
            },
            { key: 'assignedToName', label: 'ASHA Worker', render: (r) => r.assignedToName || r.assignedToPhone },
            {
              key: 'priority',
              label: 'Priority',
              render: (r) => <StatusBadge label={plainStatus(r.priority)} tone={statusToneFor(r.priority)} />,
            },
            { key: 'dueAt', label: 'Due Date', render: (r) => fmtDate(r.dueAt) },
            {
              key: 'status',
              label: 'Status',
              render: (r) => <StatusBadge label={plainStatus(r.status)} tone={statusToneFor(r.status)} />,
            },
            {
              key: 'actions',
              label: 'Actions',
              render: (r) => (
                <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                  {r.status === 'DRAFT' && hasPerm('ASSIGNMENT_CREATE') && (
                    <button type="button" onClick={() => handlePublish(r)} style={touchBtn('primary')}>
                      <Send size={13} /> Publish
                    </button>
                  )}
                  {['ASSIGNED', 'ACCEPTED', 'IN_PROGRESS', 'COMPLETED', 'PENDING_VERIFICATION', 'OVERDUE'].includes(r.status) &&
                    hasPerm('ASSIGNMENT_VERIFY') && (
                      <button type="button" onClick={() => handleVerifySingle(r)} style={touchBtn('primary')}>
                        <Check size={13} /> Confirm
                      </button>
                    )}
                  {!['CANCELLED', 'VERIFIED'].includes(r.status) && hasPerm('ASSIGNMENT_CREATE') && (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          setReassignTarget(r);
                          setReassignForm({ assignedToPhone: r.assignedToPhone || '', reason: '' });
                        }}
                        style={touchBtn('secondary')}
                      >
                        <UserCheck size={13} /> Assign
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setCancelTarget(r);
                          setCancelReason('');
                        }}
                        style={touchBtn('danger')}
                      >
                        Cancel
                      </button>
                    </>
                  )}
                  <button type="button" onClick={() => openDetail(r)} style={touchBtn('secondary')}>
                    <History size={13} /> Details
                  </button>
                </div>
              ),
            },
          ]}
          rows={assignments}
        />
      </Panel>

      <ModalDialog open={createOpen} title="Assign New Healthcare Work" onClose={() => setCreateOpen(false)} width="620px">
        <form onSubmit={handleCreate} style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
          <div>
            <label style={labelStyle}>Activity Title *</label>
            <input
              required
              value={form.title}
              onChange={(e) => setForm({ ...form, title: e.target.value })}
              placeholder="e.g. Pregnant Mother Follow-up - Building A"
              style={touchInput}
            />
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '10px' }}>
            <div>
              <label style={labelStyle}>Work Type *</label>
              <select value={form.taskType} onChange={(e) => setForm({ ...form, taskType: e.target.value })} style={touchInput}>
                {Object.entries(TASK_TYPE_LABELS).map(([k, v]) => (
                  <option key={k} value={k}>{v}</option>
                ))}
              </select>
            </div>
            <div>
              <label style={labelStyle}>Priority *</label>
              <select value={form.priority} onChange={(e) => setForm({ ...form, priority: e.target.value })} style={touchInput}>
                <option value="ROUTINE">Normal</option>
                <option value="DUE_SOON">Due Soon</option>
                <option value="HIGH">High</option>
                <option value="URGENT">Urgent</option>
              </select>
            </div>
          </div>
          <div>
            <label style={labelStyle}>Assign to ASHA Worker *</label>
            <select required value={form.assignedToPhone} onChange={(e) => setForm({ ...form, assignedToPhone: e.target.value })} style={touchInput}>
              <option value="">Select ASHA Worker...</option>
              {activeWorkers.map((w) => (
                <option key={w.phone} value={w.phone}>
                  {w.name} ({w.villageName || w.facilityName || 'MBMC'})
                </option>
              ))}
            </select>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))', gap: '8px' }}>
            <div>
              <label style={labelStyle}>Building / Area</label>
              <input value={form.buildingName} onChange={(e) => setForm({ ...form, buildingName: e.target.value })} placeholder="e.g. Sai Residency" style={touchInput} />
            </div>
            <div>
              <label style={labelStyle}>Wing</label>
              <input value={form.wing} onChange={(e) => setForm({ ...form, wing: e.target.value })} style={touchInput} />
            </div>
            <div>
              <label style={labelStyle}>Flat / House</label>
              <input value={form.flatUnitNumber} onChange={(e) => setForm({ ...form, flatUnitNumber: e.target.value })} style={touchInput} />
            </div>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '10px' }}>
            <div>
              <label style={labelStyle}>Start Date *</label>
              <input type="date" required value={form.startDate} onChange={(e) => setForm({ ...form, startDate: e.target.value })} style={touchInput} />
            </div>
            <div>
              <label style={labelStyle}>Due Date *</label>
              <input type="date" required value={form.dueAt} onChange={(e) => setForm({ ...form, dueAt: e.target.value })} style={touchInput} />
            </div>
          </div>
          <div>
            <label style={labelStyle}>Officer Instructions</label>
            <textarea rows={2} value={form.instructions} onChange={(e) => setForm({ ...form, instructions: e.target.value })} style={{ ...touchInput, minHeight: '64px' }} />
          </div>
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: '10px', minHeight: '44px', fontSize: '13px', fontWeight: 600, cursor: 'pointer' }}>
            <input type="checkbox" style={{ width: '18px', height: '18px' }} checked={form.publish} onChange={(e) => setForm({ ...form, publish: e.target.checked })} />
            Send directly to ASHA phone app
          </label>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', flexWrap: 'wrap', marginTop: '4px' }}>
            <button type="button" onClick={() => setCreateOpen(false)} style={touchBtn('secondary')}>Cancel</button>
            <button type="submit" style={touchBtn('primary')}>
              <ClipboardList size={15} /> {form.publish ? 'Create & Send' : 'Save Draft'}
            </button>
          </div>
        </form>
      </ModalDialog>

      <ModalDialog open={Boolean(reassignTarget)} title={`Reassign ${reassignTarget?.assignmentCode || 'Activity'}`} onClose={() => setReassignTarget(null)}>
        <form onSubmit={submitReassign} style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
          <div>
            <label style={labelStyle}>New ASHA Worker *</label>
            <select
              required
              value={reassignForm.assignedToPhone}
              onChange={(e) => setReassignForm({ ...reassignForm, assignedToPhone: e.target.value })}
              style={touchInput}
            >
              <option value="">Select ASHA Worker...</option>
              {activeWorkers.map((w) => (
                <option key={w.phone} value={w.phone}>
                  {w.name} ({w.villageName || w.phone})
                </option>
              ))}
            </select>
          </div>
          <div>
            <label style={labelStyle}>Short Note</label>
            <input
              value={reassignForm.reason}
              onChange={(e) => setReassignForm({ ...reassignForm, reason: e.target.value })}
              placeholder="e.g. Worker on leave, reassigned to area ASHA"
              style={touchInput}
            />
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
            <button type="button" onClick={() => setReassignTarget(null)} style={touchBtn('secondary')}>Close</button>
            <button type="submit" style={touchBtn('primary')}>Update Worker</button>
          </div>
        </form>
      </ModalDialog>

      <ModalDialog open={Boolean(cancelTarget)} title={`Cancel ${cancelTarget?.assignmentCode || 'Activity'}`} onClose={() => setCancelTarget(null)}>
        <form onSubmit={submitCancel} style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
          <div>
            <label style={labelStyle}>Reason for Cancellation *</label>
            <input
              required
              value={cancelReason}
              onChange={(e) => setCancelReason(e.target.value)}
              placeholder="e.g. Duplicate task or family moved out"
              style={touchInput}
            />
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
            <button type="button" onClick={() => setCancelTarget(null)} style={touchBtn('secondary')}>Back</button>
            <button type="submit" style={touchBtn('danger')}>Confirm Cancel</button>
          </div>
        </form>
      </ModalDialog>

      <DetailDrawer
        open={Boolean(selectedAssignment)}
        breadcrumbs={['MBMC Health Control', 'ASHA Healthcare Work', selectedAssignment?.assignmentCode || 'Activity']}
        title={selectedAssignment?.title || 'Activity Details'}
        subtitle={`${selectedAssignment?.assignmentCode || ''} · Assigned to ${selectedAssignment?.assignedToName || selectedAssignment?.assignedToPhone || '—'}`}
        backLabel="Back to Work List"
        onClose={() => setSelectedAssignment(null)}
      >
        {selectedAssignment && (
          <div>
            <DetailSection title="Activity Summary">
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: '10px', fontSize: '13px' }}>
                <div><strong>Status:</strong> <StatusBadge label={plainStatus(selectedAssignment.status)} tone={statusToneFor(selectedAssignment.status)} /></div>
                <div><strong>Priority:</strong> <StatusBadge label={plainStatus(selectedAssignment.priority)} tone={statusToneFor(selectedAssignment.priority)} /></div>
                <div><strong>Work Type:</strong> {TASK_TYPE_LABELS[selectedAssignment.taskType] || selectedAssignment.taskType}</div>
                <div><strong>Location:</strong> {selectedAssignment.buildingName || 'General Area'} {selectedAssignment.flatUnitNumber || ''}</div>
                <div><strong>Due Date:</strong> {fmtDate(selectedAssignment.dueAt)}</div>
                <div><strong>Field Progress:</strong> {selectedAssignment.mobileCompletedAt ? `Completed ${fmtDateTime(selectedAssignment.mobileCompletedAt)}` : plainStatus(selectedAssignment.status)}</div>
              </div>
              {selectedAssignment.instructions && (
                <div style={{ marginTop: '10px', padding: '10px', backgroundColor: '#F8FAFC', borderRadius: '8px', fontSize: '13px' }}>
                  <strong>Instructions:</strong> {selectedAssignment.instructions}
                </div>
              )}
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', marginTop: '12px' }}>
                {selectedAssignment.status === 'DRAFT' && hasPerm('ASSIGNMENT_CREATE') && (
                  <button type="button" onClick={() => handlePublish(selectedAssignment)} style={touchBtn('primary')}>
                    <Send size={14} /> Publish to ASHA
                  </button>
                )}
                {['ASSIGNED', 'ACCEPTED', 'IN_PROGRESS', 'COMPLETED', 'PENDING_VERIFICATION', 'OVERDUE'].includes(selectedAssignment.status) &&
                  hasPerm('ASSIGNMENT_VERIFY') && (
                    <button type="button" onClick={() => handleVerifySingle(selectedAssignment)} style={touchBtn('primary')}>
                      <Check size={14} /> Confirm Work
                    </button>
                  )}
              </div>
            </DetailSection>

            <DetailSection title={`Activity Timeline (${historyRows.length})`}>
              <DataTable
                pageSize={8}
                columns={[
                  { key: 'createdAt', label: 'When', render: (r) => fmtDateTime(r.createdAt) },
                  { key: 'fromStatus', label: 'From', render: (r) => plainStatus(r.fromStatus) },
                  { key: 'toStatus', label: 'To', render: (r) => <StatusBadge label={plainStatus(r.toStatus)} tone={statusToneFor(r.toStatus)} /> },
                  { key: 'actor', label: 'Officer' },
                  { key: 'reason', label: 'Note' },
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
  const [busyConfirm, setBusyConfirm] = useState(false);
  const [error, setError] = useState('');
  const [reviewFilter, setReviewFilter] = useState(searchParams.get('reviewStatus') || '');
  const [selectedIds, setSelectedIds] = useState([]);
  const [selectedVisit, setSelectedVisit] = useState(null);

  const [decisionTarget, setDecisionTarget] = useState(null);
  const [decisionNote, setDecisionNote] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const rows = await mbmcApi.listVisits({
        facilityId: selectedFacilityId || undefined,
        reviewStatus: reviewFilter || undefined,
      });
      setVisits(Array.isArray(rows) ? rows : []);
    } catch (e) {
      setError(e.message || 'Unable to load field visit records');
    } finally {
      setLoading(false);
    }
  }, [selectedFacilityId, reviewFilter]);

  useEffect(() => {
    load();
  }, [load]);

  const counts = useMemo(() => {
    const locationVerified = visits.filter(
      (v) => v.gpsAutoConfirmed || v.reviewStatus === 'LOCATION_VERIFIED' || v.syncStatus === 'SYNCED_FROM_MOBILE',
    ).length;
    const pending = visits.filter((v) => !v.gpsAutoConfirmed && (!v.reviewStatus || v.reviewStatus === 'PENDING_VERIFICATION')).length;
    return { locationVerified, pending };
  }, [visits]);

  function updateReviewFilter(val) {
    setReviewFilter(val);
    const next = new URLSearchParams(searchParams);
    if (val) next.set('reviewStatus', val);
    else next.delete('reviewStatus');
    setSearchParams(next, { replace: true });
  }

  async function handleConfirmVisit(visit) {
    try {
      await mbmcApi.reviewVisit(visit.id, 'VERIFIED', 'Confirmed by health officer');
      toast.success(`Visit #${visit.id} confirmed`);
      load();
    } catch (e) {
      toast.error(e.message);
    }
  }

  async function submitDecision(e) {
    e.preventDefault();
    if (!decisionTarget || !decisionNote.trim()) return;
    try {
      await mbmcApi.reviewVisit(decisionTarget.visit.id, decisionTarget.decision, decisionNote.trim());
      toast.success(`Visit #${decisionTarget.visit.id} updated`);
      setDecisionTarget(null);
      setDecisionNote('');
      load();
    } catch (err) {
      toast.error(err.message);
    }
  }

  async function handleConfirmAll(idsOnly = null) {
    setBusyConfirm(true);
    try {
      const res = await mbmcApi.confirmAllVisits({
        visitIds: idsOnly && idsOnly.length > 0 ? idsOnly : undefined,
        facilityId: selectedFacilityId || undefined,
      });
      const count = res?.confirmedCount ?? 0;
      toast.success(count > 0 ? `Confirmed ${count} field visit${count === 1 ? '' : 's'}` : 'All visits are already confirmed');
      setSelectedIds([]);
      load();
    } catch (e) {
      toast.error(e.message);
    } finally {
      setBusyConfirm(false);
    }
  }

  function isGpsBound(row) {
    return Boolean(row?.gpsAutoConfirmed || row?.reviewStatus === 'LOCATION_VERIFIED' || row?.syncStatus === 'SYNCED_FROM_MOBILE');
  }

  return (
    <div>
      <PageHeader
        title="Confirm Field Work"
        subtitle="Review ASHA house visits. Visits completed within 50m of the family home are auto-confirmed."
        actions={
          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', width: '100%' }}>
            <button type="button" onClick={load} style={touchBtn('secondary')}>
              <RefreshCw size={15} /> Refresh
            </button>
            {hasPerm('ASSIGNMENT_VERIFY') && selectedIds.length > 0 && (
              <button type="button" disabled={busyConfirm} onClick={() => handleConfirmAll(selectedIds)} style={touchBtn('primary')}>
                <CheckCircle2 size={15} /> Confirm Selected ({selectedIds.length})
              </button>
            )}
            {hasPerm('ASSIGNMENT_VERIFY') && (
              <button
                type="button"
                disabled={busyConfirm}
                onClick={() => handleConfirmAll(null)}
                style={touchBtn('primary', { backgroundColor: '#047857', borderColor: '#047857' })}
              >
                <CheckCircle2 size={15} /> Confirm All Pending{counts.pending > 0 ? ` (${counts.pending})` : ''}
              </button>
            )}
          </div>
        }
      />

      <NoticeBanner tone="success" title="Auto-Confirmed by 50m Location Lock">
        Manual confirmation is not required for GPS-bound visits. Officers can still send back or decline any visit if a correction is needed.
      </NoticeBanner>

      <Panel
        title="Home Visits"
        subtitle={`${visits.length} visits · ${counts.locationVerified} location verified`}
        right={
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', width: '100%', maxWidth: '280px' }}>
            <select
              aria-label="Filter visits by status"
              value={reviewFilter}
              onChange={(e) => updateReviewFilter(e.target.value)}
              style={{ ...touchInput, flex: '1 1 200px' }}
            >
              <option value="">All Visits</option>
              <option value="PENDING_VERIFICATION">Waiting Confirm</option>
              <option value="VERIFIED">Confirmed</option>
              <option value="RETURNED">Sent Back</option>
              <option value="REJECTED">Declined</option>
              <option value="ESCALATED">Escalated</option>
            </select>
          </div>
        }
        noPadding
      >
        <DataTable
          loading={loading}
          error={error}
          onRetry={load}
          selectable={hasPerm('ASSIGNMENT_VERIFY')}
          selectedIds={selectedIds}
          onSelectionChange={setSelectedIds}
          onRowClick={setSelectedVisit}
          bulkActions={
            hasPerm('ASSIGNMENT_VERIFY') && (
              <button type="button" disabled={busyConfirm} onClick={() => handleConfirmAll(selectedIds)} style={touchBtn('primary')}>
                <CheckCircle2 size={14} /> Confirm Selected ({selectedIds.length})
              </button>
            )
          }
          columns={[
            {
              key: 'ashaWorkerName',
              label: 'ASHA & Family',
              render: (r) => (
                <div>
                  <strong>{r.ashaWorkerName || r.ashaWorkerPhone}</strong>
                  <div style={{ fontSize: '12px', color: '#64748B' }}>
                    {r.buildingName || 'House'} {r.flatUnitNumber ? `· ${r.flatUnitNumber}` : ''} {r.familyHeadName ? `(${r.familyHeadName})` : ''}
                  </div>
                </div>
              ),
            },
            {
              key: 'visitStatus',
              label: 'Visit Outcome',
              render: (r) => <StatusBadge label={plainStatus(r.visitStatus)} tone={statusToneFor(r.visitStatus)} />,
            },
            {
              key: 'locationCheck',
              label: 'Location Check',
              render: (r) =>
                isGpsBound(r) ? (
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                    <StatusBadge label="Location Verified" tone="green" />
                  </span>
                ) : (
                  <StatusBadge label="Health Centre Entry" tone="blue" />
                ),
            },
            {
              key: 'visitDate',
              label: 'Visit Time',
              render: (r) => fmtDateTime(r.localEndTime || r.localStartTime || r.visitDate),
            },
            {
              key: 'reviewStatus',
              label: 'Confirmation',
              render: (r) => {
                if (isGpsBound(r) && (!r.reviewStatus || r.reviewStatus === 'PENDING_VERIFICATION' || r.reviewStatus === 'LOCATION_VERIFIED')) {
                  return <StatusBadge label="Location Verified" tone="green" />;
                }
                return <StatusBadge label={plainStatus(r.reviewStatus)} tone={statusToneFor(r.reviewStatus)} />;
              },
            },
            {
              key: 'actions',
              label: 'Action',
              render: (r) =>
                hasPerm('ASSIGNMENT_VERIFY') && (
                  <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                    {r.reviewStatus !== 'VERIFIED' && (
                      <button type="button" onClick={() => handleConfirmVisit(r)} style={touchBtn('primary')}>
                        <Check size={13} /> Confirm
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setDecisionTarget({ visit: r, decision: 'RETURNED' });
                        setDecisionNote('');
                      }}
                      style={touchBtn('secondary')}
                    >
                      Send Back
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setDecisionTarget({ visit: r, decision: 'REJECTED' });
                        setDecisionNote('');
                      }}
                      style={touchBtn('danger')}
                      aria-label={`Decline visit ${r.id}`}
                    >
                      <X size={13} /> Decline
                    </button>
                  </div>
                ),
            },
          ]}
          rows={visits}
        />
      </Panel>

      <ModalDialog
        open={Boolean(decisionTarget)}
        title={decisionTarget?.decision === 'RETURNED' ? 'Send Visit Back for Correction' : 'Decline Field Visit'}
        onClose={() => setDecisionTarget(null)}
      >
        <form onSubmit={submitDecision} style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
          <div>
            <label style={labelStyle}>Note for ASHA Worker *</label>
            <input
              required
              value={decisionNote}
              onChange={(e) => setDecisionNote(e.target.value)}
              placeholder="e.g. Please re-check family count or add visit note"
              style={touchInput}
            />
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
            <button type="button" onClick={() => setDecisionTarget(null)} style={touchBtn('secondary')}>Cancel</button>
            <button type="submit" style={touchBtn(decisionTarget?.decision === 'REJECTED' ? 'danger' : 'primary')}>
              Save Decision
            </button>
          </div>
        </form>
      </ModalDialog>

      <DetailDrawer
        open={Boolean(selectedVisit)}
        breadcrumbs={['MBMC Health Control', 'Confirm Field Work', `Visit #${selectedVisit?.id || ''}`]}
        title={`Field Visit #${selectedVisit?.id || ''}`}
        subtitle={`${selectedVisit?.ashaWorkerName || selectedVisit?.ashaWorkerPhone || ''} · ${selectedVisit?.facilityName || 'MBMC'}`}
        backLabel="Back to Field Work"
        onClose={() => setSelectedVisit(null)}
      >
        {selectedVisit && (
          <div>
            <DetailSection title="Visit Details">
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: '10px', fontSize: '13px' }}>
                <div><strong>Visit Outcome:</strong> <StatusBadge label={plainStatus(selectedVisit.visitStatus)} tone={statusToneFor(selectedVisit.visitStatus)} /></div>
                <div>
                  <strong>Confirmation:</strong>{' '}
                  <StatusBadge
                    label={
                      isGpsBound(selectedVisit) && (!selectedVisit.reviewStatus || selectedVisit.reviewStatus === 'PENDING_VERIFICATION')
                        ? 'Location Verified'
                        : plainStatus(selectedVisit.reviewStatus)
                    }
                    tone={isGpsBound(selectedVisit) ? 'green' : statusToneFor(selectedVisit.reviewStatus)}
                  />
                </div>
                <div>
                  <strong>Location Lock:</strong>{' '}
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', color: isGpsBound(selectedVisit) ? '#047857' : '#0369A1', fontWeight: 700 }}>
                    <MapPin size={14} /> {isGpsBound(selectedVisit) ? 'Verified within 50m' : 'Health Centre Entry'}
                  </span>
                </div>
                <div><strong>Family / Member:</strong> {selectedVisit.familyHeadName || '—'} {selectedVisit.memberName ? `(${selectedVisit.memberName})` : ''}</div>
                <div><strong>Building / Flat:</strong> {selectedVisit.buildingName || '—'} {selectedVisit.flatUnitNumber || ''}</div>
                <div><strong>Visit Time:</strong> {fmtDateTime(selectedVisit.localEndTime || selectedVisit.localStartTime || selectedVisit.visitDate)}</div>
              </div>
              {selectedVisit.notes && (
                <div style={{ marginTop: '10px', padding: '10px', backgroundColor: '#F8FAFC', borderRadius: '8px', fontSize: '13px' }}>
                  <strong>Field Notes:</strong> {selectedVisit.notes}
                </div>
              )}
              {selectedVisit.decisionReason && (
                <div style={{ marginTop: '8px', padding: '10px', backgroundColor: '#FFFBEB', borderRadius: '8px', fontSize: '13px' }}>
                  <strong>Officer Note:</strong> {selectedVisit.decisionReason}
                </div>
              )}
              {hasPerm('ASSIGNMENT_VERIFY') && (
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', marginTop: '12px' }}>
                  {selectedVisit.reviewStatus !== 'VERIFIED' && (
                    <button type="button" onClick={() => handleConfirmVisit(selectedVisit)} style={touchBtn('primary')}>
                      <Check size={14} /> Confirm Visit
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setDecisionTarget({ visit: selectedVisit, decision: 'RETURNED' });
                      setDecisionNote('');
                    }}
                    style={touchBtn('secondary')}
                  >
                    Send Back
                  </button>
                </div>
              )}
            </DetailSection>
          </div>
        )}
      </DetailDrawer>
    </div>
  );
}
