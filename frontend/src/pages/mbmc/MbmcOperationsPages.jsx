import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Check,
  CheckCircle2,
  ClipboardList,
  History,
  Plus,
  RefreshCw,
  Send,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import { mbmcApi } from '../../api/mbmcClient';
import { useToast } from '../../context/ToastContext';
import {
  DataTable,
  DetailDrawer,
  DetailSection,
  ModalDialog,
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
  PENDING_VERIFICATION: 'Pending',
  VERIFIED: 'Confirmed',
  LOCATION_VERIFIED: 'Confirmed',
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

/**
 * Unified ASHA Work & Confirmation workspace:
 * - Officers select ASHA worker(s) to confirm all their pending field work in one action
 * - Manage assigned healthcare tasks and inspect submitted home visits in one place
 */
export function MbmcAssignmentsPage({ initialView = 'tasks' }) {
  const { selectedFacilityId, hasPerm } = useMbmc();
  const [searchParams, setSearchParams] = useSearchParams();
  const toast = useToast();

  const [viewTab, setViewTab] = useState(() => {
    if (!hasPerm('ASSIGNMENT_VIEW') && hasPerm('VISIT_MONITOR_VIEW')) return 'visits';
    return searchParams.get('tab') === 'visits' ? 'visits' : initialView;
  });
  const [assignments, setAssignments] = useState([]);
  const [visits, setVisits] = useState([]);
  const [workers, setWorkers] = useState([]);
  const [ashaWorkSummary, setAshaWorkSummary] = useState([]);
  const [selectedAshaPhones, setSelectedAshaPhones] = useState([]);

  const [loading, setLoading] = useState(true);
  const [busyAction, setBusyAction] = useState(false);
  const [error, setError] = useState('');
  const [statusFilter, setStatusFilter] = useState(searchParams.get('status') || '');
  const [workerFilter, setWorkerFilter] = useState(searchParams.get('worker') || '');
  const [search, setSearch] = useState(searchParams.get('q') || '');

  const [selectedIds, setSelectedIds] = useState([]);
  const [selectedVisitIds, setSelectedVisitIds] = useState([]);
  const [createOpen, setCreateOpen] = useState(false);
  const [selectedAssignment, setSelectedAssignment] = useState(null);
  const [historyRows, setHistoryRows] = useState([]);
  const [selectedVisit, setSelectedVisit] = useState(null);

  const [reassignTarget, setReassignTarget] = useState(null);
  const [reassignForm, setReassignForm] = useState({ assignedToPhone: '', reason: '' });

  const [cancelTarget, setCancelTarget] = useState(null);
  const [cancelReason, setCancelReason] = useState('');

  const [decisionTarget, setDecisionTarget] = useState(null);
  const [decisionNote, setDecisionNote] = useState('');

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
      const [aRes, wRes, pRes, vRes] = await Promise.allSettled([
        hasPerm('ASSIGNMENT_VIEW')
          ? mbmcApi.listAssignments({
              facilityId: selectedFacilityId || undefined,
              status: statusFilter || undefined,
              workerPhone: workerFilter || undefined,
              search: search || undefined,
            })
          : Promise.resolve([]),
        hasPerm('ASHA_VIEW')
          ? mbmcApi.listAshas({ facilityId: selectedFacilityId || undefined })
          : Promise.resolve([]),
        hasPerm('ASSIGNMENT_VIEW')
          ? mbmcApi.pendingWorkByAsha(selectedFacilityId || undefined)
          : Promise.resolve([]),
        hasPerm('VISIT_MONITOR_VIEW')
          ? mbmcApi.listVisits({
              facilityId: selectedFacilityId || undefined,
              workerPhone: workerFilter || undefined,
            })
          : Promise.resolve([]),
      ]);
      if (aRes.status === 'fulfilled') {
        setAssignments(Array.isArray(aRes.value) ? aRes.value : []);
      } else {
        setError(aRes.reason?.message || 'Unable to load ASHA work');
      }
      if (vRes.status !== 'fulfilled' && !hasPerm('ASSIGNMENT_VIEW')) {
        setError(vRes.reason?.message || 'Unable to load visits');
      }
      setWorkers(wRes.status === 'fulfilled' && Array.isArray(wRes.value) ? wRes.value : []);
      setAshaWorkSummary(pRes.status === 'fulfilled' && Array.isArray(pRes.value) ? pRes.value : []);
      setVisits(vRes.status === 'fulfilled' && Array.isArray(vRes.value) ? vRes.value : []);
    } finally {
      setLoading(false);
    }
  }, [selectedFacilityId, statusFilter, workerFilter, search, hasPerm]);

  useEffect(() => {
    load();
  }, [load]);

  const counts = useMemo(() => {
    const drafts = assignments.filter((a) => a.status === 'DRAFT').length;
    const openTasks = assignments.filter((a) => !['DRAFT', 'VERIFIED', 'CANCELLED'].includes(a.status)).length;
    const confirmedTasks = assignments.filter((a) => a.status === 'VERIFIED').length;
    const pendingVisits = visits.filter((v) => v.reviewStatus === 'PENDING_VERIFICATION' || !v.reviewStatus).length;
    const confirmedVisits = visits.filter((v) => ['VERIFIED', 'LOCATION_VERIFIED'].includes(v.reviewStatus)).length;
    return { drafts, openTasks, confirmedTasks, pendingVisits, confirmedVisits };
  }, [assignments, visits]);

  const workersWithWork = useMemo(
    () =>
      ashaWorkSummary
        .map((w) => ({
          ...w,
          pendingVisits: Number(w.pendingVisits || 0),
          openTasks: Number(w.openTasks || 0),
          pendingTotal: Number(w.pendingVisits || 0) + Number(w.openTasks || 0),
          confirmedTotal: Number(w.confirmedVisits || 0) + Number(w.confirmedTasks || 0),
        }))
        .sort((a, b) => b.pendingTotal - a.pendingTotal || a.name.localeCompare(b.name, 'en-IN')),
    [ashaWorkSummary],
  );

  const selectedPendingTotal = useMemo(
    () =>
      workersWithWork
        .filter((w) => selectedAshaPhones.includes(w.phone))
        .reduce((s, w) => s + w.pendingTotal, 0),
    [workersWithWork, selectedAshaPhones],
  );

  function updateFilter(key, val) {
    if (key === 'status') setStatusFilter(val);
    if (key === 'q') setSearch(val);
    if (key === 'worker') setWorkerFilter(val);
    const next = new URLSearchParams(searchParams);
    if (val) next.set(key, val);
    else next.delete(key);
    setSearchParams(next, { replace: true });
  }

  function toggleAshaSelect(phone) {
    setSelectedAshaPhones((prev) =>
      prev.includes(phone) ? prev.filter((p) => p !== phone) : [...prev, phone],
    );
  }

  function toggleSelectAllPendingAshas() {
    const pendingList = workersWithWork.filter((w) => w.pendingTotal > 0).map((w) => w.phone);
    if (pendingList.length === 0) return;
    const allSelected = pendingList.every((p) => selectedAshaPhones.includes(p));
    setSelectedAshaPhones(allSelected ? [] : pendingList);
  }

  async function handleConfirmBySelectedAshas(phonesToConfirm = null) {
    if (!hasPerm('ASSIGNMENT_VERIFY')) return;
    const targets = phonesToConfirm || selectedAshaPhones;
    setBusyAction(true);
    try {
      const res = await mbmcApi.confirmWorkByAsha({
        workerPhones: targets && targets.length > 0 ? targets : undefined,
        facilityId: selectedFacilityId || undefined,
      });
      const count = res?.confirmedCount ?? 0;
      toast.success(
        count > 0
          ? `Confirmed ${count} items (${res.confirmedVisits ?? 0} visits, ${res.confirmedActivities ?? 0} tasks)`
          : 'All work already confirmed',
      );
      setSelectedAshaPhones([]);
      load();
    } catch (e) {
      toast.error(e.message || 'Could not confirm ASHA work');
    } finally {
      setBusyAction(false);
    }
  }

  async function handleCreate(e) {
    e.preventDefault();
    if (!hasPerm('ASSIGNMENT_CREATE')) return;
    try {
      const res = await mbmcApi.createAssignment({ ...form, facilityId: selectedFacilityId });
      toast.success(`Activity ${res.assignmentCode} ${res.status === 'ASSIGNED' ? 'sent' : 'saved as draft'}`);
      setCreateOpen(false);
      setForm((prev) => ({ ...prev, title: '', buildingName: '', wing: '', floor: '', flatUnitNumber: '', instructions: '' }));
      load();
    } catch (err) {
      toast.error(err.message);
    }
  }

  async function handlePublish(a) {
    if (!hasPerm('ASSIGNMENT_CREATE')) return;
    try {
      await mbmcApi.publishAssignment(a.id);
      toast.success(`${a.assignmentCode} sent`);
      load();
    } catch (e) {
      toast.error(e.message);
    }
  }

  async function handlePublishAllDrafts() {
    if (!hasPerm('ASSIGNMENT_CREATE')) return;
    setBusyAction(true);
    try {
      const res = await mbmcApi.confirmAllAssignments({
        action: 'PUBLISH_ALL',
        facilityId: selectedFacilityId || undefined,
      });
      const count = res?.publishedCount ?? res?.confirmedCount ?? 0;
      toast.success(count > 0 ? `Sent ${count} draft${count === 1 ? '' : 's'}` : 'No drafts to send');
      load();
    } catch (e) {
      toast.error(e.message);
    } finally {
      setBusyAction(false);
    }
  }

  async function handleConfirmSelectedTasks() {
    if (!hasPerm('ASSIGNMENT_VERIFY')) return;
    setBusyAction(true);
    try {
      const res = await mbmcApi.confirmAllAssignments({
        assignmentIds: selectedIds,
        action: 'CONFIRM_WORK',
        facilityId: selectedFacilityId || undefined,
      });
      const count = res?.confirmedCount ?? 0;
      toast.success(count > 0 ? `Confirmed ${count} task${count === 1 ? '' : 's'}` : 'Already confirmed');
      setSelectedIds([]);
      load();
    } catch (e) {
      toast.error(e.message);
    } finally {
      setBusyAction(false);
    }
  }

  async function handleConfirmSelectedVisits() {
    if (!hasPerm('ASSIGNMENT_VERIFY')) return;
    setBusyAction(true);
    try {
      const res = await mbmcApi.confirmAllVisits({
        visitIds: selectedVisitIds,
        facilityId: selectedFacilityId || undefined,
      });
      const count = res?.confirmedCount ?? 0;
      toast.success(count > 0 ? `Confirmed ${count} visit${count === 1 ? '' : 's'}` : 'Already confirmed');
      setSelectedVisitIds([]);
      load();
    } catch (e) {
      toast.error(e.message);
    } finally {
      setBusyAction(false);
    }
  }

  async function submitReassign(e) {
    e.preventDefault();
    if (!hasPerm('ASSIGNMENT_CREATE') || !reassignTarget || !reassignForm.assignedToPhone) return;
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
    if (!hasPerm('ASSIGNMENT_CREATE') || !cancelTarget || !cancelReason.trim()) return;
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

  async function submitDecision(e) {
    e.preventDefault();
    if (!hasPerm('ASSIGNMENT_VERIFY') || !decisionTarget || !decisionNote.trim()) return;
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
  const totalPendingAll = workersWithWork.reduce((s, w) => s + w.pendingTotal, 0);

  return (
    <div>
      <PageHeader
        title="ASHA Work & Confirmation"
        subtitle="Assign work & confirm completed visits"
        actions={
          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', width: '100%' }}>
            <button type="button" onClick={load} style={touchBtn('secondary')}>
              <RefreshCw size={15} /> Refresh
            </button>
            {hasPerm('ASSIGNMENT_CREATE') && counts.drafts > 0 && (
              <button type="button" disabled={busyAction} onClick={handlePublishAllDrafts} style={touchBtn('secondary')}>
                <Send size={15} /> Publish Drafts ({counts.drafts})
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

      {/* Batch Confirmation by ASHA Worker Selection */}
      {hasPerm('ASSIGNMENT_VERIFY') && hasPerm('ASSIGNMENT_VIEW') && (
        <div style={{ marginBottom: '16px' }}>
          <Panel
            title="Confirm Work by ASHA"
            subtitle="Select ASHAs to confirm pending work"
            right={
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
                <button type="button" onClick={toggleSelectAllPendingAshas} style={touchBtn('secondary')}>
                  <Users size={14} /> Select All Pending
                </button>
                {selectedAshaPhones.length > 0 && (
                  <button
                    type="button"
                    disabled={busyAction}
                    onClick={() => handleConfirmBySelectedAshas(selectedAshaPhones)}
                    style={touchBtn('primary', { backgroundColor: '#047857', borderColor: '#047857' })}
                  >
                    <CheckCircle2 size={15} /> Confirm Selected ASHAs ({selectedAshaPhones.length} · {selectedPendingTotal})
                  </button>
                )}
                {totalPendingAll > 0 && (
                  <button
                    type="button"
                    disabled={busyAction}
                    onClick={() => handleConfirmBySelectedAshas([])}
                    style={touchBtn('primary')}
                  >
                    <CheckCircle2 size={15} /> Confirm All ASHAs ({totalPendingAll})
                  </button>
                )}
              </div>
            }
          >
            {workersWithWork.length === 0 ? (
              <div style={{ fontSize: '13px', color: '#64748B' }}>No ASHA workers found</div>
            ) : (
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: '10px' }}>
                {workersWithWork.map((w) => {
                  const selected = selectedAshaPhones.includes(w.phone);
                  const hasPending = w.pendingTotal > 0;
                  return (
                    <div
                      key={w.phone}
                      role="button"
                      tabIndex={0}
                      onClick={() => toggleAshaSelect(w.phone)}
                      onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && toggleAshaSelect(w.phone)}
                      style={{
                        border: selected ? '2px solid #0F766E' : '1px solid #E2E8F0',
                        backgroundColor: selected ? '#F0FDFA' : hasPending ? '#FFFBEB' : '#FFFFFF',
                        borderRadius: '10px',
                        padding: '10px 12px',
                        cursor: 'pointer',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: '6px',
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
                        <strong style={{ fontSize: '13.5px', color: '#0F172A' }}>{w.name}</strong>
                        <input
                          type="checkbox"
                          checked={selected}
                          onChange={() => {}}
                          aria-label={`Select ${w.name}`}
                        />
                      </div>
                      <div style={{ fontSize: '11.5px', color: '#64748B' }}>
                        {w.villageName || w.facilityName}
                      </div>
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', marginTop: '2px' }}>
                        <StatusBadge
                          label={hasPending ? `${w.pendingTotal} Pending` : 'All Confirmed'}
                          tone={hasPending ? 'amber' : 'green'}
                          raw
                        />
                        {w.confirmedTotal > 0 && (
                          <StatusBadge label={`${w.confirmedTotal} Done`} tone="slate" raw />
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </Panel>
        </div>
      )}

      {/* Single-View Switcher: Assigned Tasks | Home Visits */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', marginBottom: '14px' }}>
        {hasPerm('ASSIGNMENT_VIEW') && (
          <button
            type="button"
            onClick={() => setViewTab('tasks')}
            style={touchBtn(viewTab === 'tasks' ? 'primary' : 'secondary')}
          >
            <ClipboardList size={15} /> Assigned Work ({assignments.length})
          </button>
        )}
        {hasPerm('VISIT_MONITOR_VIEW') && (
          <button
            type="button"
            onClick={() => setViewTab('visits')}
            style={touchBtn(viewTab === 'visits' ? 'primary' : 'secondary')}
          >
            <Check size={15} /> Submitted Visits ({visits.length})
          </button>
        )}
      </div>

      {viewTab === 'tasks' && hasPerm('ASSIGNMENT_VIEW') ? (
        <Panel
          title="Assigned Work"
          subtitle={`${assignments.length} tasks · ${counts.confirmedTasks} confirmed · ${counts.openTasks} open`}
          right={
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', width: '100%', maxWidth: '580px' }}>
              {hasPerm('ASHA_VIEW') && (
                <select
                  aria-label="Filter by ASHA worker"
                  value={workerFilter}
                  onChange={(e) => updateFilter('worker', e.target.value)}
                  style={{ ...touchInput, flex: '1 1 170px' }}
                >
                  <option value="">All ASHAs</option>
                  {activeWorkers.map((w) => (
                    <option key={w.phone} value={w.phone}>{w.name}</option>
                  ))}
                </select>
              )}
              <select
                aria-label="Filter by status"
                value={statusFilter}
                onChange={(e) => updateFilter('status', e.target.value)}
                style={{ ...touchInput, flex: '1 1 155px' }}
              >
                <option value="">All Statuses</option>
                <option value="DRAFT">Draft</option>
                <option value="ASSIGNED">Assigned</option>
                <option value="IN_PROGRESS">In Progress</option>
                <option value="COMPLETED">Completed</option>
                <option value="VERIFIED">Confirmed</option>
                <option value="OVERDUE">Overdue</option>
                <option value="CANCELLED">Cancelled</option>
              </select>
              <input
                type="search"
                placeholder="Search task, building, ASHA..."
                value={search}
                onChange={(e) => updateFilter('q', e.target.value)}
                style={{ ...touchInput, flex: '1 1 180px' }}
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
                <button type="button" disabled={busyAction} onClick={handleConfirmSelectedTasks} style={touchBtn('primary')}>
                  <CheckCircle2 size={14} /> Confirm Selected ({selectedIds.length})
                </button>
              )
            }
            columns={[
              {
                key: 'title',
                label: 'Work & Area',
                render: (r) => (
                  <div>
                    <div style={{ fontWeight: 700, color: '#0F172A' }}>{r.title}</div>
                    <div style={{ fontSize: '12px', color: '#64748B' }}>
                      {TASK_TYPE_LABELS[r.taskType] || plainStatus(r.taskType)}
                      {r.buildingName ? ` · ${r.buildingName}` : ''}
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
                        Send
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
      ) : hasPerm('VISIT_MONITOR_VIEW') ? (
        <Panel
          title="Submitted Visits"
          subtitle={`${visits.length} visits · ${counts.confirmedVisits} confirmed · ${counts.pendingVisits} pending`}
          right={
            hasPerm('ASHA_VIEW') ? (
              <select
                aria-label="Filter visits by ASHA"
                value={workerFilter}
                onChange={(e) => updateFilter('worker', e.target.value)}
                style={{ ...touchInput, width: '100%', maxWidth: '240px' }}
              >
                <option value="">All ASHAs</option>
                {activeWorkers.map((w) => (
                  <option key={w.phone} value={w.phone}>{w.name}</option>
                ))}
              </select>
            ) : null
          }
          noPadding
        >
          <DataTable
            loading={loading}
            error={error}
            onRetry={load}
            selectable={hasPerm('ASSIGNMENT_VERIFY')}
            selectedIds={selectedVisitIds}
            onSelectionChange={setSelectedVisitIds}
            onRowClick={setSelectedVisit}
            bulkActions={
              hasPerm('ASSIGNMENT_VERIFY') && (
                <button type="button" disabled={busyAction} onClick={handleConfirmSelectedVisits} style={touchBtn('primary')}>
                  <CheckCircle2 size={14} /> Confirm Selected ({selectedVisitIds.length})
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
                label: 'Outcome',
                render: (r) => <StatusBadge label={plainStatus(r.visitStatus)} tone={statusToneFor(r.visitStatus)} />,
              },
              {
                key: 'visitDate',
                label: 'Visit Time',
                render: (r) => fmtDateTime(r.localEndTime || r.localStartTime || r.visitDate),
              },
              {
                key: 'reviewStatus',
                label: 'Status',
                render: (r) => <StatusBadge label={plainStatus(r.reviewStatus || 'PENDING_VERIFICATION')} tone={statusToneFor(r.reviewStatus)} />,
              },
              ...(hasPerm('ASSIGNMENT_VERIFY')
                ? [
                    {
                      key: 'actions',
                      label: 'Action',
                      render: (r) => (
                        <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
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
                  ]
                : []),
            ]}
            rows={visits}
          />
        </Panel>
      ) : null}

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
            <textarea rows={2} value={form.instructions} onChange={(e) => setForm({ ...form, instructions: e.target.value })} style={touchInput} />
          </div>
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: '10px', fontSize: '13.5px', fontWeight: 600, minHeight: '44px' }}>
            <input type="checkbox" checked={form.publish} onChange={(e) => setForm({ ...form, publish: e.target.checked })} />
            Send to ASHA app
          </label>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', flexWrap: 'wrap', marginTop: '6px' }}>
            <button type="button" onClick={() => setCreateOpen(false)} style={touchBtn('secondary')}>Cancel</button>
            <button type="submit" style={touchBtn('primary')}>
              <ClipboardList size={15} /> {form.publish ? 'Create & Send' : 'Save Draft'}
            </button>
          </div>
        </form>
      </ModalDialog>

      <ModalDialog open={Boolean(reassignTarget)} title={`Assign Work · ${reassignTarget?.assignmentCode || ''}`} onClose={() => setReassignTarget(null)}>
        <form onSubmit={submitReassign} style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
          <div>
            <label style={labelStyle}>Assign to ASHA Worker *</label>
            <select required value={reassignForm.assignedToPhone} onChange={(e) => setReassignForm({ ...reassignForm, assignedToPhone: e.target.value })} style={touchInput}>
              <option value="">Select ASHA Worker...</option>
              {activeWorkers.map((w) => (
                <option key={w.phone} value={w.phone}>{w.name} ({w.villageName || 'MBMC'})</option>
              ))}
            </select>
          </div>
          <div>
            <label style={labelStyle}>Reason *</label>
            <input required value={reassignForm.reason} onChange={(e) => setReassignForm({ ...reassignForm, reason: e.target.value })} placeholder="e.g. Area reassigned for today" style={touchInput} />
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
            <button type="button" onClick={() => setReassignTarget(null)} style={touchBtn('secondary')}>Cancel</button>
            <button type="submit" style={touchBtn('primary')}>Confirm Reassign</button>
          </div>
        </form>
      </ModalDialog>

      <ModalDialog open={Boolean(cancelTarget)} title={`Cancel Work · ${cancelTarget?.assignmentCode || ''}`} onClose={() => setCancelTarget(null)}>
        <form onSubmit={submitCancel} style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
          <div>
            <label style={labelStyle}>Cancellation Reason *</label>
            <input required value={cancelReason} onChange={(e) => setCancelReason(e.target.value)} placeholder="e.g. Family already visited" style={touchInput} />
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
            <button type="button" onClick={() => setCancelTarget(null)} style={touchBtn('secondary')}>Back</button>
            <button type="submit" style={touchBtn('danger')}>Cancel Work</button>
          </div>
        </form>
      </ModalDialog>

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
        open={Boolean(selectedAssignment)}
        breadcrumbs={['Health Control', 'ASHA Work', selectedAssignment?.assignmentCode || 'Work']}
        title={selectedAssignment?.title || 'Activity Details'}
        subtitle={`${selectedAssignment?.assignmentCode || ''} · ${selectedAssignment?.assignedToName || selectedAssignment?.assignedToPhone || '—'}`}
        backLabel="Back"
        onClose={() => setSelectedAssignment(null)}
      >
        {selectedAssignment && (
          <div>
            <DetailSection title="Activity Summary">
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: '10px', fontSize: '13px' }}>
                <div><strong>Status:</strong> <StatusBadge label={plainStatus(selectedAssignment.status)} tone={statusToneFor(selectedAssignment.status)} /></div>
                <div><strong>Priority:</strong> <StatusBadge label={plainStatus(selectedAssignment.priority)} tone={statusToneFor(selectedAssignment.priority)} /></div>
                <div><strong>Work Type:</strong> {TASK_TYPE_LABELS[selectedAssignment.taskType] || plainStatus(selectedAssignment.taskType)}</div>
                <div><strong>Target Place:</strong> {selectedAssignment.buildingName || 'General Area'} {selectedAssignment.flatUnitNumber || ''}</div>
                <div><strong>Due Date:</strong> {fmtDate(selectedAssignment.dueAt)}</div>
                <div><strong>App Sync:</strong> {plainStatus(selectedAssignment.mobileSyncTaskStatus || 'Pending')}</div>
              </div>
              {selectedAssignment.instructions && (
                <div style={{ marginTop: '10px', padding: '10px', backgroundColor: '#F8FAFC', borderRadius: '8px', fontSize: '13px' }}>
                  <strong>Instructions:</strong> {selectedAssignment.instructions}
                </div>
              )}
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

      <DetailDrawer
        open={Boolean(selectedVisit)}
        breadcrumbs={['Health Control', 'ASHA Work', `Visit #${selectedVisit?.id || ''}`]}
        title={`Field Visit #${selectedVisit?.id || ''}`}
        subtitle={`${selectedVisit?.ashaWorkerName || selectedVisit?.ashaWorkerPhone || ''} · ${selectedVisit?.facilityName || 'MBMC'}`}
        backLabel="Back"
        onClose={() => setSelectedVisit(null)}
      >
        {selectedVisit && (
          <div>
            <DetailSection title="Visit Details">
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: '10px', fontSize: '13px' }}>
                <div><strong>Outcome:</strong> <StatusBadge label={plainStatus(selectedVisit.visitStatus)} tone={statusToneFor(selectedVisit.visitStatus)} /></div>
                <div><strong>Status:</strong> <StatusBadge label={plainStatus(selectedVisit.reviewStatus || 'PENDING_VERIFICATION')} tone={statusToneFor(selectedVisit.reviewStatus)} /></div>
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
            </DetailSection>
          </div>
        )}
      </DetailDrawer>
    </div>
  );
}

export function MbmcVisitsPage() {
  return <MbmcAssignmentsPage initialView="visits" />;
}
