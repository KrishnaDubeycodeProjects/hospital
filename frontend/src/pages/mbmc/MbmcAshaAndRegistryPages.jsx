import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Building2,
  CalendarClock,
  Eye,
  EyeOff,
  FileText,
  Home,
  MapPin,
  Plus,
  RefreshCw,
  SlidersHorizontal,
  UserCheck,
  Users,
} from 'lucide-react';
import { mbmcApi } from '../../api/mbmcClient';
import { useToast } from '../../context/ToastContext';
import DocumentPreviewModal from './DocumentPreviewModal';
import { DOC_TYPE_LABELS, formatFileSize, humanStatusLabel } from './mbmcHelpers';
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

const ATTENDANCE_OPTIONS = [
  { key: 'ACTIVE', label: 'Present', tone: 'green', dot: '#16A34A', bg: '#ECFDF5', border: '#A7F3D0', text: '#065F46' },
  { key: 'TRAINING', label: 'On Duty', tone: 'blue', dot: '#2563EB', bg: '#EFF6FF', border: '#BFDBFE', text: '#1E40AF' },
  { key: 'ON_LEAVE', label: 'On Leave', tone: 'amber', dot: '#D97706', bg: '#FFFBEB', border: '#FDE68A', text: '#92400E' },
  { key: 'INACTIVE', label: 'Inactive', tone: 'red', dot: '#DC2626', bg: '#FEF2F2', border: '#FECACA', text: '#991B1B' },
];

function normalizeAttendanceKey(status, todayAttendance) {
  const att = String(todayAttendance || '').toUpperCase();
  const s = String(status || 'ACTIVE').toUpperCase();
  if (s === 'INACTIVE' || s === 'OFF_DUTY') return 'INACTIVE';
  if (s === 'ON_LEAVE' || att === 'ABSENT') return 'ON_LEAVE';
  if (s === 'TRAINING' || s === 'ON_DUTY' || s === 'OD' || att === 'OD') return 'TRAINING';
  return 'ACTIVE';
}

function getAttendanceMeta(status, todayAttendance) {
  const key = normalizeAttendanceKey(status, todayAttendance);
  return ATTENDANCE_OPTIONS.find((o) => o.key === key) || ATTENDANCE_OPTIONS[0];
}

const touchBtnStyle = (variant = 'secondary') => ({
  ...mbmcBtnStyle(variant),
  minHeight: '44px',
  padding: '8px 14px',
});

const touchInputStyle = {
  ...inputStyle,
  minHeight: '44px',
};

function isHouseholdVisitDue(row) {
  if (row?.nextVisitDate) {
    const d = new Date(row.nextVisitDate);
    if (!Number.isNaN(d.getTime())) {
      const endOfToday = new Date();
      endOfToday.setHours(23, 59, 59, 999);
      return d <= endOfToday;
    }
  }
  return !row?.lastVisitedAt;
}

function normLabelPart(value, fallback) {
  const cleaned = String(value || '').trim().replace(/\s+/g, ' ');
  return cleaned || fallback;
}

function groupHierarchyByBuilding(rows) {
  const map = new Map();
  (rows || []).forEach((r) => {
    const facilityName = normLabelPart(r.facilityName, 'Unassigned Facility');
    const locality = normLabelPart(r.locality, 'Unspecified Locality');
    const buildingName = normLabelPart(r.buildingName, 'Independent Houses');
    const key = `${facilityName.toLowerCase()}::${locality.toLowerCase()}::${buildingName.toLowerCase()}`;
    const hh = Number(r.householdCount || 0);
    const od = Number(r.overdueCount || 0);
    const v30 = Number(r.visited30d || 0);
    const existing = map.get(key);
    if (existing) {
      existing.householdCount += hh;
      existing.overdueCount += od;
      existing.visited30d += v30;
    } else {
      map.set(key, {
        id: key,
        facilityName,
        locality,
        buildingName,
        householdCount: hh,
        overdueCount: od,
        visited30d: v30,
      });
    }
  });
  return Array.from(map.values()).sort(
    (a, b) =>
      a.facilityName.localeCompare(b.facilityName, 'en-IN') ||
      a.locality.localeCompare(b.locality, 'en-IN') ||
      a.buildingName.localeCompare(b.buildingName, 'en-IN'),
  );
}

export function MbmcAshaManagementPage() {
  const { selectedFacilityId, facilities, hasPerm } = useMbmc();
  const [searchParams, setSearchParams] = useSearchParams();
  const toast = useToast();

  const [workers, setWorkers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [search, setSearch] = useState(searchParams.get('q') || '');
  const [statusFilter, setStatusFilter] = useState(searchParams.get('status') || '');
  const [selectedIds, setSelectedIds] = useState([]);
  const [addOpen, setAddOpen] = useState(false);
  const [availabilityModalOpen, setAvailabilityModalOpen] = useState(false);
  const [availabilityDraft, setAvailabilityDraft] = useState({ phone: '', status: 'ACTIVE' });
  const [profile, setProfile] = useState(null);
  const [workerDocs, setWorkerDocs] = useState([]);
  const [previewDoc, setPreviewDoc] = useState(null);
  const [form, setForm] = useState({
    name: '',
    phone: '',
    employeeCode: '',
    villageName: '',
    facilityId: '',
    role: 'ASHA',
    availabilityStatus: 'ACTIVE',
  });

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      setWorkers(
        await mbmcApi.listAshas({
          facilityId: selectedFacilityId || undefined,
          search: search || undefined,
        }),
      );
    } catch (e) {
      setError(e.message || 'Unable to load ASHA workers');
    } finally {
      setLoading(false);
    }
  }, [selectedFacilityId, search]);

  useEffect(() => {
    load();
  }, [load]);

  function updateFilter(key, val) {
    if (key === 'q') setSearch(val);
    if (key === 'status') setStatusFilter(val);
    const next = new URLSearchParams(searchParams);
    if (val) next.set(key, val);
    else next.delete(key);
    setSearchParams(next, { replace: true });
  }

  const attendanceCounts = useMemo(() => {
    const counts = { ACTIVE: 0, TRAINING: 0, ON_LEAVE: 0, INACTIVE: 0 };
    workers.forEach((w) => {
      counts[normalizeAttendanceKey(w.availabilityStatus, w.todayAttendance)] += 1;
    });
    return counts;
  }, [workers]);

  const visibleWorkers = useMemo(() => {
    if (!statusFilter) return workers;
    const target = normalizeAttendanceKey(statusFilter);
    return workers.filter((w) => normalizeAttendanceKey(w.availabilityStatus, w.todayAttendance) === target);
  }, [workers, statusFilter]);

  async function openProfile(row) {
    const digits = String(row?.phone || '').replace(/\D/g, '');
    if (digits.length !== 10) {
      setProfile({
        readOnlyMasked: true,
        worker: {
          name: row.name,
          phone: row.phone,
          employee_code: row.employeeCode,
          facility_name: row.facilityName,
          village_name: row.villageName,
          availability_status: row.availabilityStatus,
          householdCount: row.householdCount,
          openAssignments: row.openAssignments,
          visits30d: row.visits30d,
        },
        households: [],
        assignments: [],
        visits: [],
        auditHistory: [],
      });
      setWorkerDocs([]);
      return;
    }
    try {
      const [data, docsRes] = await Promise.allSettled([
        mbmcApi.ashaProfile(row.phone),
        hasPerm('DOCUMENT_VIEW')
          ? mbmcApi.listDocuments({ facilityId: row.facilityId || undefined, size: 10 })
          : Promise.resolve({ items: [] }),
      ]);
      if (data.status !== 'fulfilled') throw data.reason;
      setProfile(data.value);
      setWorkerDocs(docsRes.status === 'fulfilled' ? (docsRes.value.items || []) : []);
    } catch (e) {
      toast.error(e.message);
    }
  }

  async function handleCreate(e) {
    e.preventDefault();
    try {
      await mbmcApi.createAsha({
        ...form,
        facilityId: form.facilityId ? Number(form.facilityId) : selectedFacilityId,
      });
      toast.success('Worker registered');
      setAddOpen(false);
      setForm({ name: '', phone: '', employeeCode: '', villageName: '', facilityId: '', role: 'ASHA', availabilityStatus: 'ACTIVE' });
      load();
    } catch (err) {
      toast.error(err.message);
    }
  }

  async function changeAvailability(worker, nextStatus) {
    try {
      await mbmcApi.updateAsha(worker.phone, { availabilityStatus: nextStatus, reason: 'Availability updated in admin panel' });
      const meta = getAttendanceMeta(nextStatus);
      toast.success(`${worker.name} marked ${meta.label}`);
      if (profile?.worker?.phone === worker.phone) {
        setProfile((prev) => (prev ? { ...prev, worker: { ...prev.worker, availability_status: nextStatus } } : prev));
      }
      load();
    } catch (err) {
      toast.error(err.message);
    }
  }

  function openQuickAvailability() {
    const firstSelected = workers.find((w) => selectedIds.includes(w.phone)) || visibleWorkers[0] || workers[0];
    setAvailabilityDraft({
      phone: firstSelected?.phone || '',
      status: normalizeAttendanceKey(firstSelected?.availabilityStatus),
    });
    setAvailabilityModalOpen(true);
  }

  async function handleQuickAvailabilitySubmit(e) {
    e.preventDefault();
    const target = workers.find((w) => w.phone === availabilityDraft.phone);
    if (!target) return;
    await changeAvailability(target, availabilityDraft.status);
    setAvailabilityModalOpen(false);
  }

  function inspectFirstSelected() {
    const target =
      workers.find((w) => selectedIds.includes(w.id != null ? String(w.id) : w.phone)) || visibleWorkers[0];
    if (target) openProfile(target);
  }

  return (
    <div>
      <PageHeader
        title="ASHA Workers"
        subtitle="Attendance, areas & assigned families"
        actions={
          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
            <button type="button" onClick={load} style={touchBtnStyle('secondary')}>
              <RefreshCw size={15} /> Refresh
            </button>
            {visibleWorkers.length > 0 && (
              <button type="button" onClick={inspectFirstSelected} style={touchBtnStyle('secondary')}>
                <UserCheck size={15} /> Inspect
              </button>
            )}
            {hasPerm('ASHA_MANAGE') && workers.length > 0 && (
              <button type="button" onClick={openQuickAvailability} style={touchBtnStyle('secondary')}>
                <SlidersHorizontal size={15} /> Availability
              </button>
            )}
            {hasPerm('ASHA_MANAGE') && (
              <button type="button" onClick={() => setAddOpen(true)} style={touchBtnStyle('primary')}>
                <Plus size={15} /> Add ASHA
              </button>
            )}
          </div>
        }
      />

      {/* Compact Attendance Strip */}
      <div
        role="region"
        aria-label="Worker attendance summary"
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          gap: '8px',
          padding: '10px 12px',
          marginBottom: '16px',
          backgroundColor: '#FFFFFF',
          border: '1px solid #E2E8F0',
          borderRadius: '12px',
        }}
      >
        <button
          type="button"
          onClick={() => updateFilter('status', '')}
          style={{
            minHeight: '44px',
            padding: '8px 14px',
            borderRadius: '9999px',
            border: !statusFilter ? '1.5px solid #0F766E' : '1px solid #CBD5E1',
            backgroundColor: !statusFilter ? '#F0FDFA' : '#F8FAFC',
            color: !statusFilter ? '#0F766E' : '#334155',
            fontSize: '13px',
            fontWeight: 700,
            cursor: 'pointer',
            display: 'inline-flex',
            alignItems: 'center',
            gap: '6px',
          }}
        >
          <Users size={14} />
          <span>All ({workers.length})</span>
        </button>

        {ATTENDANCE_OPTIONS.map((opt) => {
          const active = normalizeAttendanceKey(statusFilter) === opt.key && Boolean(statusFilter);
          return (
            <button
              key={opt.key}
              type="button"
              onClick={() => updateFilter('status', active ? '' : opt.key)}
              style={{
                minHeight: '44px',
                padding: '8px 14px',
                borderRadius: '9999px',
                border: active ? `1.5px solid ${opt.dot}` : `1px solid ${opt.border}`,
                backgroundColor: opt.bg,
                color: opt.text,
                fontSize: '13px',
                fontWeight: 700,
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '8px',
                boxShadow: active ? `0 0 0 2px ${opt.border}` : 'none',
              }}
            >
              <span
                aria-hidden="true"
                style={{
                  width: '9px',
                  height: '9px',
                  borderRadius: '50%',
                  backgroundColor: opt.dot,
                  flexShrink: 0,
                }}
              />
              <span>{opt.label}</span>
              <span style={{ fontWeight: 800 }}>({attendanceCounts[opt.key]})</span>
            </button>
          );
        })}
      </div>

      <Panel
        title="Field Workers"
        subtitle={`${visibleWorkers.length} workers`}
        right={
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', alignItems: 'center', width: '100%', maxWidth: '420px' }}>
            <input
              type="search"
              placeholder="Search name, code, area..."
              value={search}
              onChange={(e) => updateFilter('q', e.target.value)}
              style={{ ...touchInputStyle, flex: '1 1 180px', minWidth: '160px' }}
            />
            <select
              aria-label="Filter by availability"
              value={statusFilter}
              onChange={(e) => updateFilter('status', e.target.value)}
              style={{ ...touchInputStyle, flex: '0 1 155px', minWidth: '140px' }}
            >
              <option value="">All Statuses</option>
              <option value="ACTIVE">Present</option>
              <option value="TRAINING">On Duty</option>
              <option value="ON_LEAVE">On Leave</option>
              <option value="INACTIVE">Inactive</option>
            </select>
          </div>
        }
        noPadding
      >
        <DataTable
          loading={loading}
          error={error}
          onRetry={load}
          selectable={hasPerm('ASHA_MANAGE')}
          selectedIds={selectedIds}
          onSelectionChange={setSelectedIds}
          getRowId={(r) => (r.id != null ? String(r.id) : r.phone)}
          onRowClick={openProfile}
          columns={[
            {
              key: 'name',
              label: 'Worker',
              render: (r) => (
                <div>
                  <strong>{r.name}</strong>
                  <div style={{ fontSize: '11.5px', color: '#64748B' }}>
                    {r.employeeCode || r.role} · {r.phone}
                  </div>
                </div>
              ),
            },
            { key: 'facilityName', label: 'Centre & Area', render: (r) => `${r.facilityName || 'Unassigned'} · ${r.villageName || '—'}` },
            { key: 'householdCount', label: 'Families', align: 'right' },
            { key: 'openAssignments', label: 'Open Tasks', align: 'right' },
            {
              key: 'availabilityStatus',
              label: 'Availability',
              render: (r) => {
                const meta = getAttendanceMeta(r.availabilityStatus, r.todayAttendance);
                return <StatusBadge label={meta.label} tone={meta.tone} />;
              },
            },
            {
              key: 'actions',
              label: 'Action',
              render: (r) => (
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', alignItems: 'center' }}>
                  <button type="button" onClick={() => openProfile(r)} style={touchBtnStyle('secondary')}>
                    <UserCheck size={14} /> Inspect
                  </button>
                  {hasPerm('ASHA_MANAGE') && (
                    <select
                      aria-label={`Change availability for ${r.name}`}
                      value={normalizeAttendanceKey(r.availabilityStatus)}
                      onChange={(e) => changeAvailability(r, e.target.value)}
                      style={{ ...touchInputStyle, width: 'auto', minWidth: '124px', padding: '6px 10px', fontSize: '12.5px', fontWeight: 600 }}
                    >
                      <option value="ACTIVE">Present</option>
                      <option value="TRAINING">On Duty</option>
                      <option value="ON_LEAVE">On Leave</option>
                      <option value="INACTIVE">Inactive</option>
                    </select>
                  )}
                </div>
              ),
            },
          ]}
          rows={visibleWorkers}
        />
      </Panel>

      <ModalDialog open={addOpen} title="Add ASHA Worker" onClose={() => setAddOpen(false)}>
        <form onSubmit={handleCreate} style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '10px' }}>
            <div>
              <label style={labelStyle}>Full Name *</label>
              <input required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} style={touchInputStyle} />
            </div>
            <div>
              <label style={labelStyle}>10-Digit Phone Number *</label>
              <input required value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} style={touchInputStyle} />
            </div>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '10px' }}>
            <div>
              <label style={labelStyle}>Staff Code</label>
              <input value={form.employeeCode} onChange={(e) => setForm({ ...form, employeeCode: e.target.value })} placeholder="e.g. MBMC-ASHA-014" style={touchInputStyle} />
            </div>
            <div>
              <label style={labelStyle}>Role</label>
              <select value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })} style={touchInputStyle}>
                <option value="ASHA">ASHA Worker</option>
                <option value="ANM">ANM</option>
              </select>
            </div>
          </div>
          <div>
            <label style={labelStyle}>Health Centre</label>
            <select value={form.facilityId} onChange={(e) => setForm({ ...form, facilityId: e.target.value })} style={touchInputStyle}>
              <option value="">Select Health Centre</option>
              {facilities.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
            </select>
          </div>
          <div>
            <label style={labelStyle}>Assigned Area *</label>
            <input required value={form.villageName} onChange={(e) => setForm({ ...form, villageName: e.target.value })} style={touchInputStyle} />
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', marginTop: '6px', flexWrap: 'wrap' }}>
            <button type="button" onClick={() => setAddOpen(false)} style={touchBtnStyle('secondary')}>Cancel</button>
            <button type="submit" style={touchBtnStyle('primary')}>Save Worker</button>
          </div>
        </form>
      </ModalDialog>

      <ModalDialog open={availabilityModalOpen} title="Change Availability" onClose={() => setAvailabilityModalOpen(false)}>
        <form onSubmit={handleQuickAvailabilitySubmit} style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
          <div>
            <label style={labelStyle}>Worker</label>
            <select
              value={availabilityDraft.phone}
              onChange={(e) => {
                const picked = workers.find((w) => w.phone === e.target.value);
                setAvailabilityDraft({
                  phone: e.target.value,
                  status: normalizeAttendanceKey(picked?.availabilityStatus),
                });
              }}
              style={touchInputStyle}
            >
              {workers.map((w) => (
                <option key={w.phone} value={w.phone}>
                  {w.name} ({w.villageName || '—'})
                </option>
              ))}
            </select>
          </div>
          <div>
            <label style={labelStyle}>Availability Status</label>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(120px, 1fr))', gap: '8px' }}>
              {ATTENDANCE_OPTIONS.map((opt) => {
                const selected = availabilityDraft.status === opt.key;
                return (
                  <button
                    key={opt.key}
                    type="button"
                    onClick={() => setAvailabilityDraft((prev) => ({ ...prev, status: opt.key }))}
                    style={{
                      minHeight: '44px',
                      padding: '8px 10px',
                      borderRadius: '10px',
                      border: selected ? `2px solid ${opt.dot}` : `1px solid ${opt.border}`,
                      backgroundColor: opt.bg,
                      color: opt.text,
                      fontWeight: 700,
                      fontSize: '13px',
                      cursor: 'pointer',
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: '7px',
                    }}
                  >
                    <span style={{ width: '8px', height: '8px', borderRadius: '50%', backgroundColor: opt.dot }} />
                    <span>{opt.label}</span>
                  </button>
                );
              })}
            </div>
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', marginTop: '6px' }}>
            <button type="button" onClick={() => setAvailabilityModalOpen(false)} style={touchBtnStyle('secondary')}>Cancel</button>
            <button type="submit" style={touchBtnStyle('primary')}>Update Status</button>
          </div>
        </form>
      </ModalDialog>

      <DetailDrawer
        open={Boolean(profile)}
        breadcrumbs={['Health Control', 'ASHA Workers', profile?.worker?.name || 'Worker']}
        title={profile?.worker?.name || 'ASHA Worker'}
        subtitle={`${profile?.worker?.employee_code || '—'} · ${profile?.worker?.facility_name || 'Unassigned Centre'}`}
        backLabel="Back"
        onClose={() => setProfile(null)}
      >
        {profile && (
          <div>
            <DetailSection title="Worker Details">
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '10px', fontSize: '13px' }}>
                <div><strong>Phone:</strong> {profile.worker.phone}</div>
                <div>
                  <strong>Availability:</strong>{' '}
                  <StatusBadge
                    label={getAttendanceMeta(profile.worker.availability_status).label}
                    tone={getAttendanceMeta(profile.worker.availability_status).tone}
                  />
                </div>
                <div><strong>Area:</strong> {profile.worker.village_name || '—'}</div>
                {!profile.readOnlyMasked && (
                  <div><strong>Supervisor:</strong> {profile.worker.supervisor_phone || profile.worker.anm_phone || '—'}</div>
                )}
                {profile.readOnlyMasked && (
                  <>
                    <div><strong>Families:</strong> {profile.worker.householdCount ?? 0}</div>
                    <div><strong>Open Tasks:</strong> {profile.worker.openAssignments ?? 0}</div>
                    <div><strong>Visits (30d):</strong> {profile.worker.visits30d ?? 0}</div>
                  </>
                )}
              </div>
              {hasPerm('ASHA_MANAGE') && !profile.readOnlyMasked && (
                <div style={{ marginTop: '12px', display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
                  {ATTENDANCE_OPTIONS.map((opt) => {
                    const current = normalizeAttendanceKey(profile.worker.availability_status) === opt.key;
                    return (
                      <button
                        key={opt.key}
                        type="button"
                        onClick={() => changeAvailability({ phone: profile.worker.phone, name: profile.worker.name }, opt.key)}
                        style={{
                          minHeight: '44px',
                          padding: '8px 12px',
                          borderRadius: '9999px',
                          border: current ? `2px solid ${opt.dot}` : `1px solid ${opt.border}`,
                          backgroundColor: opt.bg,
                          color: opt.text,
                          fontSize: '12.5px',
                          fontWeight: 700,
                          cursor: 'pointer',
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '7px',
                        }}
                      >
                        <span style={{ width: '8px', height: '8px', borderRadius: '50%', backgroundColor: opt.dot }} />
                        <span>{opt.label}</span>
                      </button>
                    );
                  })}
                </div>
              )}
            </DetailSection>

            {!profile.readOnlyMasked && (
              <>
                <DetailSection title={`Assigned Families (${profile.households.length})`}>
                  <DataTable
                    pageSize={5}
                    columns={[
                      { key: 'headName', label: 'Head' },
                      { key: 'buildingName', label: 'Building' },
                      { key: 'flatUnitNumber', label: 'Flat / House', render: (r) => r.flatUnitNumber || r.houseNumber },
                      { key: 'lastVisitedAt', label: 'Last Visit', render: (r) => fmtDate(r.lastVisitedAt) },
                    ]}
                    rows={profile.households}
                  />
                </DetailSection>

                <DetailSection title={`Tasks & Visits (${profile.assignments.length} tasks · ${profile.visits.length} visits)`}>
                  <DataTable
                    pageSize={5}
                    columns={[
                      { key: 'assignmentCode', label: 'Code' },
                      { key: 'title', label: 'Task' },
                      { key: 'priority', label: 'Priority', render: (r) => <StatusBadge label={r.priority} /> },
                      { key: 'status', label: 'Status', render: (r) => <StatusBadge label={r.status} /> },
                      { key: 'dueAt', label: 'Due', render: (r) => fmtDate(r.dueAt) },
                    ]}
                    rows={profile.assignments}
                  />
                </DetailSection>
              </>
            )}

            {hasPerm('DOCUMENT_VIEW') && !profile.readOnlyMasked && (
              <DetailSection title={`Centre Documents (${workerDocs.length})`}>
                <DataTable
                  pageSize={5}
                  emptyText="No documents found"
                  columns={[
                    { key: 'title', label: 'Document', render: (r) => <strong>{r.title}</strong> },
                    { key: 'docType', label: 'Category', render: (r) => DOC_TYPE_LABELS[r.docType] || r.docType },
                    { key: 'fileSize', label: 'Size', render: (r) => formatFileSize(r.fileSize) },
                    {
                      key: 'actions',
                      label: 'Open',
                      render: (r) => (
                        <button type="button" onClick={() => setPreviewDoc(r)} style={touchBtnStyle('secondary')}>
                          <FileText size={14} /> Open
                        </button>
                      ),
                    },
                  ]}
                  rows={workerDocs}
                />
              </DetailSection>
            )}
          </div>
        )}
      </DetailDrawer>

      <DocumentPreviewModal doc={previewDoc} onClose={() => setPreviewDoc(null)} canDownload={hasPerm('DOCUMENT_VIEW')} />
    </div>
  );
}

export function MbmcHouseholdManagementPage() {
  const { selectedFacilityId, facilities, hasPerm } = useMbmc();
  const [searchParams, setSearchParams] = useSearchParams();
  const toast = useToast();
  const [households, setHouseholds] = useState([]);
  const [hierarchy, setHierarchy] = useState([]);
  const [familyHealthMap, setFamilyHealthMap] = useState({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [search, setSearch] = useState(searchParams.get('q') || '');
  const [selectedArea, setSelectedArea] = useState(searchParams.get('area') || '');
  const [incompleteOnly, setIncompleteOnly] = useState(false);
  const [selectedHousehold, setSelectedHousehold] = useState(null);
  const [householdDocs, setHouseholdDocs] = useState([]);
  const [previewDoc, setPreviewDoc] = useState(null);
  const [addOpen, setAddOpen] = useState(false);
  const [form, setForm] = useState({
    headName: '',
    houseNumber: '',
    villageName: '',
    buildingName: '',
    wing: '',
    floor: '',
    flatUnitNumber: '',
    primaryPhone: '',
    ashaWorkerPhone: '',
    facilityId: '',
  });

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [hRes, treeRes, benRes] = await Promise.allSettled([
        mbmcApi.listHouseholds({
          facilityId: selectedFacilityId || undefined,
          search: search || undefined,
          incompleteOnly: incompleteOnly || undefined,
        }),
        mbmcApi.householdHierarchy(selectedFacilityId),
        hasPerm('BENEFICIARY_VIEW')
          ? mbmcApi.listBeneficiaries({ facilityId: selectedFacilityId || undefined })
          : Promise.resolve([]),
      ]);
      if (hRes.status !== 'fulfilled') throw hRes.reason;
      if (treeRes.status !== 'fulfilled') throw treeRes.reason;

      setHouseholds(hRes.value || []);
      setHierarchy(treeRes.value || []);

      const healthByFamily = {};
      if (benRes.status === 'fulfilled' && Array.isArray(benRes.value)) {
        benRes.value.forEach((b) => {
          if (!b.familyUnitId) return;
          if (!healthByFamily[b.familyUnitId]) {
            healthByFamily[b.familyUnitId] = { pregnant: 0, childUnder5: 0 };
          }
          if (b.isPregnant) healthByFamily[b.familyUnitId].pregnant += 1;
          if (b.age != null && Number(b.age) < 5) healthByFamily[b.familyUnitId].childUnder5 += 1;
        });
      }
      setFamilyHealthMap(healthByFamily);
    } catch (e) {
      setError(e.message || 'Unable to load families');
    } finally {
      setLoading(false);
    }
  }, [selectedFacilityId, search, incompleteOnly, hasPerm]);

  useEffect(() => {
    load();
  }, [load]);

  function updateSearch(val) {
    setSearch(val);
    const next = new URLSearchParams(searchParams);
    if (val) next.set('q', val);
    else next.delete('q');
    setSearchParams(next, { replace: true });
  }

  function updateAreaFilter(area) {
    const nextArea = selectedArea === area ? '' : area;
    setSelectedArea(nextArea);
    const next = new URLSearchParams(searchParams);
    if (nextArea) next.set('area', nextArea);
    else next.delete('area');
    setSearchParams(next, { replace: true });
  }

  const groupedHierarchy = useMemo(() => groupHierarchyByBuilding(hierarchy), [hierarchy]);

  const areaSummary = useMemo(() => {
    const counts = new Map();
    groupedHierarchy.forEach((r) => {
      const area = r.locality;
      counts.set(area, (counts.get(area) || 0) + Number(r.householdCount || 0));
    });
    if (counts.size === 0) {
      households.forEach((h) => {
        const area = normLabelPart(h.villageName, 'Unspecified Locality');
        counts.set(area, (counts.get(area) || 0) + 1);
      });
    }
    return Array.from(counts.entries())
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => a.name.localeCompare(b.name, 'en-IN'));
  }, [groupedHierarchy, households]);

  const filteredHierarchy = useMemo(() => {
    if (!selectedArea) return groupedHierarchy;
    return groupedHierarchy.filter((r) => r.locality === selectedArea);
  }, [groupedHierarchy, selectedArea]);

  const filteredHouseholds = useMemo(() => {
    if (!selectedArea) return households;
    return households.filter((h) => normLabelPart(h.villageName, 'Unspecified Locality') === selectedArea);
  }, [households, selectedArea]);

  const summaryCounts = useMemo(() => {
    const distinctBuildings = new Set(
      filteredHierarchy.map((r) => `${r.locality}::${r.buildingName}`),
    );
    const useHierarchyTotals = !search.trim() && !incompleteOnly && filteredHierarchy.length > 0;
    const familiesCount = useHierarchyTotals
      ? filteredHierarchy.reduce((sum, r) => sum + Number(r.householdCount || 0), 0)
      : filteredHouseholds.length;
    const dueCount = useHierarchyTotals
      ? filteredHierarchy.reduce((sum, r) => sum + Number(r.overdueCount || 0), 0)
      : filteredHouseholds.filter(isHouseholdVisitDue).length;
    return {
      areas: areaSummary.length,
      buildings: distinctBuildings.size,
      families: familiesCount,
      dueForVisit: dueCount,
    };
  }, [areaSummary.length, filteredHierarchy, filteredHouseholds, search, incompleteOnly]);

  async function openHouseholdDetail(row) {
    setSelectedHousehold(row);
    if (hasPerm('DOCUMENT_VIEW')) {
      try {
        const res = await mbmcApi.listDocuments({ familyUnitId: row.id, size: 10 });
        setHouseholdDocs(res.items || []);
      } catch {
        setHouseholdDocs([]);
      }
    }
  }

  async function handleCreate(e) {
    e.preventDefault();
    if (!hasPerm('HOUSEHOLD_MANAGE')) return;
    try {
      await mbmcApi.createHousehold({
        ...form,
        facilityId: form.facilityId ? Number(form.facilityId) : selectedFacilityId,
      });
      toast.success('Family added');
      setAddOpen(false);
      load();
    } catch (err) {
      toast.error(err.message);
    }
  }

  return (
    <div>
      <PageHeader
        title="Families & Houses"
        subtitle="Areas, buildings & visit status"
        actions={
          hasPerm('HOUSEHOLD_MANAGE') && (
            <button type="button" onClick={() => setAddOpen(true)} style={touchBtnStyle('primary')}>
              <Plus size={15} /> Add Family
            </button>
          )
        }
      />

      {/* Top Summary Pills */}
      <div
        role="region"
        aria-label="Families and houses summary"
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))',
          gap: '10px',
          marginBottom: '14px',
        }}
      >
        {[
          { label: 'Areas', value: summaryCounts.areas, icon: MapPin, bg: '#F0FDFA', border: '#99F6E4', color: '#0F766E' },
          { label: 'Buildings & Streets', value: summaryCounts.buildings, icon: Building2, bg: '#EFF6FF', border: '#BFDBFE', color: '#1D4ED8' },
          { label: 'Registered Families', value: summaryCounts.families, icon: Home, bg: '#ECFDF5', border: '#A7F3D0', color: '#065F46' },
          {
            label: 'Due for Visit',
            value: summaryCounts.dueForVisit,
            icon: CalendarClock,
            bg: summaryCounts.dueForVisit > 0 ? '#FFFBEB' : '#F8FAFC',
            border: summaryCounts.dueForVisit > 0 ? '#FDE68A' : '#E2E8F0',
            color: summaryCounts.dueForVisit > 0 ? '#B45309' : '#475569',
          },
        ].map((pill) => {
          const Icon = pill.icon;
          return (
            <div
              key={pill.label}
              style={{
                backgroundColor: pill.bg,
                border: `1px solid ${pill.border}`,
                borderRadius: '12px',
                padding: '12px 14px',
                display: 'flex',
                alignItems: 'center',
                gap: '10px',
              }}
            >
              <Icon size={18} color={pill.color} style={{ flexShrink: 0 }} />
              <div style={{ minWidth: 0 }}>
                <div style={{ fontSize: '20px', fontWeight: 800, color: pill.color, lineHeight: 1.1 }}>{pill.value}</div>
                <div style={{ fontSize: '12px', fontWeight: 700, color: '#334155', marginTop: '2px' }}>{pill.label}</div>
              </div>
            </div>
          );
        })}
      </div>

      {/* Interactive Area Filter Chips */}
      {areaSummary.length > 0 && (
        <div
          role="region"
          aria-label="Filter by area"
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            gap: '8px',
            marginBottom: '16px',
          }}
        >
          <button
            type="button"
            onClick={() => updateAreaFilter('')}
            style={{
              minHeight: '44px',
              padding: '8px 14px',
              borderRadius: '9999px',
              border: !selectedArea ? '1.5px solid #0F766E' : '1px solid #CBD5E1',
              backgroundColor: !selectedArea ? '#0F766E' : '#FFFFFF',
              color: !selectedArea ? '#FFFFFF' : '#334155',
              fontSize: '13px',
              fontWeight: 700,
              cursor: 'pointer',
            }}
          >
            All Areas
          </button>
          {areaSummary.map((area) => {
            const active = selectedArea === area.name;
            return (
              <button
                key={area.name}
                type="button"
                onClick={() => updateAreaFilter(area.name)}
                style={{
                  minHeight: '44px',
                  padding: '8px 14px',
                  borderRadius: '9999px',
                  border: active ? '1.5px solid #0F766E' : '1px solid #CBD5E1',
                  backgroundColor: active ? '#F0FDFA' : '#FFFFFF',
                  color: active ? '#0F766E' : '#334155',
                  fontSize: '13px',
                  fontWeight: 700,
                  cursor: 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '6px',
                }}
              >
                <MapPin size={13} />
                <span>{area.name}</span>
                <span style={{ opacity: 0.8 }}>({area.count})</span>
              </button>
            );
          })}
        </div>
      )}

      <div style={{ marginBottom: '20px' }}>
        <Panel
          title="Buildings & Streets"
          subtitle={selectedArea ? `${selectedArea} · ${filteredHierarchy.length} buildings` : `${filteredHierarchy.length} buildings`}
          noPadding
        >
          <DataTable
            loading={loading}
            error={error}
            onRetry={load}
            pageSize={8}
            getRowId={(r) => r.id}
            columns={[
              { key: 'facilityName', label: 'Health Centre' },
              { key: 'locality', label: 'Area' },
              { key: 'buildingName', label: 'Building / Street', render: (r) => <strong>{r.buildingName}</strong> },
              { key: 'householdCount', label: 'Families', align: 'right' },
              {
                key: 'overdueCount',
                label: 'Due for Visit',
                align: 'right',
                render: (r) => (Number(r.overdueCount) > 0 ? <StatusBadge label={r.overdueCount} tone="red" /> : '0'),
              },
            ]}
            rows={filteredHierarchy}
          />
        </Panel>
      </div>

      <Panel
        title="Registered Families"
        subtitle={`${filteredHouseholds.length} families${selectedArea ? ` · ${selectedArea}` : ''}`}
        right={
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', alignItems: 'center' }}>
            <label
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '8px',
                fontSize: '13px',
                fontWeight: 600,
                minHeight: '44px',
                padding: '0 10px',
                borderRadius: '8px',
                border: '1px solid #E2E8F0',
                backgroundColor: incompleteOnly ? '#FFFBEB' : '#F8FAFC',
                cursor: 'pointer',
              }}
            >
              <input
                type="checkbox"
                checked={incompleteOnly}
                onChange={(e) => setIncompleteOnly(e.target.checked)}
                style={{ width: '16px', height: '16px' }}
              />
              Incomplete Address
            </label>
            <input
              type="search"
              placeholder="Search family or flat..."
              value={search}
              onChange={(e) => updateSearch(e.target.value)}
              style={{ ...touchInputStyle, width: '220px' }}
            />
          </div>
        }
        noPadding
      >
        <DataTable
          loading={loading}
          error={error}
          onRetry={load}
          onRowClick={openHouseholdDetail}
          columns={[
            { key: 'headName', label: 'Head of Family', render: (r) => <strong>{r.headName}</strong> },
            {
              key: 'address',
              label: 'House / Flat',
              render: (r) => (
                <div style={{ fontSize: '12.5px' }}>
                  {r.buildingName
                    ? `${r.buildingName} · Flat ${r.flatUnitNumber || '—'}`
                    : `House #${r.houseNumber || '—'}`}
                  <div style={{ color: '#64748B', fontSize: '11.5px' }}>{r.villageName}</div>
                </div>
              ),
            },
            { key: 'ashaWorkerName', label: 'Assigned ASHA', render: (r) => r.ashaWorkerName || r.ashaWorkerPhone },
            { key: 'memberCount', label: 'Members', align: 'right' },
            {
              key: 'visitStatus',
              label: 'Care & Visit',
              render: (r) => {
                const health = familyHealthMap[r.id] || { pregnant: 0, childUnder5: 0 };
                const due = isHouseholdVisitDue(r);
                return (
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px' }}>
                    <StatusBadge label={due ? 'Visit Due' : 'Visited'} tone={due ? 'amber' : 'green'} />
                    {health.pregnant > 0 && <StatusBadge label="Pregnant Mother" tone="blue" />}
                    {health.childUnder5 > 0 && <StatusBadge label="Child <5" tone="teal" />}
                  </div>
                );
              },
            },
            { key: 'lastVisitedAt', label: 'Last Visit', render: (r) => fmtDate(r.lastVisitedAt) },
            {
              key: 'actions',
              label: 'Details',
              render: (r) => (
                <button type="button" onClick={() => openHouseholdDetail(r)} style={touchBtnStyle('secondary')}>
                  Inspect
                </button>
              ),
            },
          ]}
          rows={filteredHouseholds}
        />
      </Panel>

      <DetailDrawer
        open={Boolean(selectedHousehold)}
        breadcrumbs={['Health Control', 'Families & Houses', selectedHousehold?.headName || 'Family']}
        title={selectedHousehold?.headName || 'Family Record'}
        subtitle={`${selectedHousehold?.facilityName || 'MBMC'} · ${selectedHousehold?.villageName || ''}`}
        backLabel="Back"
        onClose={() => setSelectedHousehold(null)}
      >
        {selectedHousehold && (
          <div>
            <DetailSection title="Family Details & Assigned Worker">
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', marginBottom: '12px' }}>
                <StatusBadge
                  label={isHouseholdVisitDue(selectedHousehold) ? 'Visit Due' : 'Visited'}
                  tone={isHouseholdVisitDue(selectedHousehold) ? 'amber' : 'green'}
                />
                {(familyHealthMap[selectedHousehold.id]?.pregnant || 0) > 0 && (
                  <StatusBadge label="Pregnant Mother" tone="blue" />
                )}
                {(familyHealthMap[selectedHousehold.id]?.childUnder5 || 0) > 0 && (
                  <StatusBadge label="Child <5" tone="teal" />
                )}
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '10px', fontSize: '13px' }}>
                <div><strong>Head of Family:</strong> {selectedHousehold.headName}</div>
                <div><strong>Contact:</strong> {selectedHousehold.primaryPhone || '—'}</div>
                <div><strong>Assigned ASHA:</strong> {selectedHousehold.ashaWorkerName || selectedHousehold.ashaWorkerPhone}</div>
                <div><strong>Health Centre:</strong> {selectedHousehold.facilityName || '—'}</div>
                <div><strong>Building / House:</strong> {selectedHousehold.buildingName || `House #${selectedHousehold.houseNumber || '—'}`}</div>
                <div><strong>Last Visited:</strong> {fmtDate(selectedHousehold.lastVisitedAt)}</div>
              </div>
            </DetailSection>

            {hasPerm('DOCUMENT_VIEW') && (
              <DetailSection title={`Linked Documents (${householdDocs.length})`}>
                <DataTable
                  pageSize={5}
                  emptyText="No documents linked to this family."
                  columns={[
                    { key: 'title', label: 'Document', render: (r) => <strong>{r.title}</strong> },
                    { key: 'docType', label: 'Category', render: (r) => DOC_TYPE_LABELS[r.docType] || r.docType },
                    {
                      key: 'actions',
                      label: 'Open',
                      render: (r) => (
                        <button type="button" onClick={() => setPreviewDoc(r)} style={touchBtnStyle('secondary')}>
                          <FileText size={14} /> Open
                        </button>
                      ),
                    },
                  ]}
                  rows={householdDocs}
                />
              </DetailSection>
            )}
          </div>
        )}
      </DetailDrawer>

      <ModalDialog open={addOpen} title="Register Family" onClose={() => setAddOpen(false)}>
        <form onSubmit={handleCreate} style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '10px' }}>
            <div><label style={labelStyle}>Head Name *</label><input required value={form.headName} onChange={(e) => setForm({ ...form, headName: e.target.value })} style={touchInputStyle} /></div>
            <div><label style={labelStyle}>Assigned ASHA Phone *</label><input required value={form.ashaWorkerPhone} onChange={(e) => setForm({ ...form, ashaWorkerPhone: e.target.value })} style={touchInputStyle} /></div>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '10px' }}>
            <div><label style={labelStyle}>House Number *</label><input required value={form.houseNumber} onChange={(e) => setForm({ ...form, houseNumber: e.target.value })} style={touchInputStyle} /></div>
            <div><label style={labelStyle}>Area / Locality *</label><input required value={form.villageName} onChange={(e) => setForm({ ...form, villageName: e.target.value })} style={touchInputStyle} /></div>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(115px, 1fr))', gap: '8px' }}>
            <div><label style={labelStyle}>Building</label><input value={form.buildingName} onChange={(e) => setForm({ ...form, buildingName: e.target.value })} style={touchInputStyle} /></div>
            <div><label style={labelStyle}>Wing</label><input value={form.wing} onChange={(e) => setForm({ ...form, wing: e.target.value })} style={touchInputStyle} /></div>
            <div><label style={labelStyle}>Floor</label><input value={form.floor} onChange={(e) => setForm({ ...form, floor: e.target.value })} style={touchInputStyle} /></div>
            <div><label style={labelStyle}>Flat No</label><input value={form.flatUnitNumber} onChange={(e) => setForm({ ...form, flatUnitNumber: e.target.value })} style={touchInputStyle} /></div>
          </div>
          <div>
            <label style={labelStyle}>Health Centre</label>
            <select value={form.facilityId} onChange={(e) => setForm({ ...form, facilityId: e.target.value })} style={touchInputStyle}>
              <option value="">Default</option>
              {facilities.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
            </select>
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', marginTop: '6px', flexWrap: 'wrap' }}>
            <button type="button" onClick={() => setAddOpen(false)} style={touchBtnStyle('secondary')}>Cancel</button>
            <button type="submit" style={touchBtnStyle('primary')}>Save Family</button>
          </div>
        </form>
      </ModalDialog>

      <DocumentPreviewModal doc={previewDoc} onClose={() => setPreviewDoc(null)} canDownload={hasPerm('DOCUMENT_VIEW')} />
    </div>
  );
}

export function MbmcBeneficiaryManagementPage() {
  const { selectedFacilityId, hasPerm } = useMbmc();
  const [searchParams, setSearchParams] = useSearchParams();
  const toast = useToast();

  const [rows, setRows] = useState([]);
  const [dups, setDups] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [search, setSearch] = useState(searchParams.get('q') || '');
  const [programme, setProgramme] = useState(searchParams.get('programme') || '');
  const [unmask, setUnmask] = useState(false);
  const [detail, setDetail] = useState(null);
  const [benDocs, setBenDocs] = useState([]);
  const [previewDoc, setPreviewDoc] = useState(null);
  const [dupDialog, setDupDialog] = useState(null);
  const [dupReason, setDupReason] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [bRows, dRows] = await Promise.all([
        mbmcApi.listBeneficiaries({
          facilityId: selectedFacilityId || undefined,
          programme: programme || undefined,
          search: search || undefined,
          unmask,
        }),
        mbmcApi.duplicateCandidates(),
      ]);
      setRows(bRows);
      setDups(dRows);
    } catch (e) {
      setError(e.message || 'Unable to load people & patients');
    } finally {
      setLoading(false);
    }
  }, [selectedFacilityId, programme, search, unmask]);

  useEffect(() => {
    load();
  }, [load]);

  function updateFilter(key, val) {
    if (key === 'q') setSearch(val);
    if (key === 'programme') setProgramme(val);
    const next = new URLSearchParams(searchParams);
    if (val) next.set(key, val);
    else next.delete(key);
    setSearchParams(next, { replace: true });
  }

  async function openDetail(row) {
    try {
      const [benRes, docsRes] = await Promise.allSettled([
        mbmcApi.beneficiaryDetail(row.id),
        hasPerm('DOCUMENT_VIEW') ? mbmcApi.listDocuments({ familyMemberId: row.id, size: 10 }) : Promise.resolve({ items: [] }),
      ]);
      if (benRes.status !== 'fulfilled') throw benRes.reason;
      setDetail(benRes.value);
      setBenDocs(docsRes.status === 'fulfilled' ? (docsRes.value.items || []) : []);
    } catch (e) {
      toast.error(e.message);
    }
  }

  function openDupDialog(pair, decision) {
    setDupDialog({ pair, decision });
    setDupReason('');
  }

  async function submitDupResolution(e) {
    e.preventDefault();
    if (!dupDialog || !hasPerm('HOUSEHOLD_MANAGE')) return;
    const { pair, decision } = dupDialog;
    const note = dupReason.trim() || (decision === 'ARCHIVE_DUPLICATE' ? 'Confirmed duplicate entry' : 'Verified separate person');
    try {
      await mbmcApi.resolveDuplicate({
        keepMemberId: pair.memberAId,
        archiveMemberId: pair.memberBId,
        decision,
        reason: note,
      });
      toast.success(decision === 'ARCHIVE_DUPLICATE' ? 'Duplicate merged' : 'Entries kept separate');
      setDupDialog(null);
      setDupReason('');
      load();
    } catch (err) {
      toast.error(err.message);
    }
  }

  return (
    <div>
      <PageHeader
        title="People & Patients"
        subtitle="Health status, visits & records"
        actions={
          hasPerm('BENEFICIARY_SENSITIVE_UNMASK') && (
            <button type="button" onClick={() => setUnmask((u) => !u)} style={touchBtnStyle(unmask ? 'danger' : 'secondary')}>
              {unmask ? <EyeOff size={15} /> : <Eye size={15} />}
              {unmask ? 'Hide Full Numbers' : 'Show Full Numbers'}
            </button>
          )
        }
      />

      {dups.length > 0 && (
        <div style={{ marginBottom: '20px' }}>
          <Panel
            title={`Possible Duplicates (${dups.length})`}
            subtitle="Review matching names"
            noPadding
          >
            <DataTable
              pageSize={5}
              columns={[
                { key: 'memberAName', label: 'First Entry', render: (r) => `${r.memberAName} (${r.memberAAge ?? '?'} yrs, ${r.villageA || '—'})` },
                { key: 'memberBName', label: 'Second Entry', render: (r) => `${r.memberBName} (${r.memberBAge ?? '?'} yrs, ${r.villageB || '—'})` },
                ...(hasPerm('HOUSEHOLD_MANAGE')
                  ? [
                      {
                        key: 'actions',
                        label: 'Decision',
                        render: (r) => (
                          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
                            <button type="button" onClick={() => openDupDialog(r, 'NOT_DUPLICATE')} style={touchBtnStyle('secondary')}>
                              Keep Separate
                            </button>
                            <button type="button" onClick={() => openDupDialog(r, 'ARCHIVE_DUPLICATE')} style={touchBtnStyle('danger')}>
                              Merge Duplicate
                            </button>
                          </div>
                        ),
                      },
                    ]
                  : []),
              ]}
              rows={dups}
            />
          </Panel>
        </div>
      )}

      <Panel
        title="People & Patients"
        subtitle={`${rows.length} people`}
        right={
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', alignItems: 'center', width: '100%', maxWidth: '420px' }}>
            <select
              aria-label="Filter by health group"
              value={programme}
              onChange={(e) => updateFilter('programme', e.target.value)}
              style={{ ...touchInputStyle, flex: '0 1 175px', minWidth: '150px' }}
            >
              <option value="">All Groups</option>
              <option value="MATERNAL">Pregnant Mother</option>
              <option value="HRP">High-Risk Pregnancy</option>
              <option value="CHILD">Child (&le;5 yrs)</option>
              <option value="NCD">Long-Term Care (NCD)</option>
            </select>
            <input
              type="search"
              placeholder="Search person or building..."
              value={search}
              onChange={(e) => updateFilter('q', e.target.value)}
              style={{ ...touchInputStyle, flex: '1 1 180px', minWidth: '160px' }}
            />
          </div>
        }
        noPadding
      >
        <DataTable
          loading={loading}
          error={error}
          onRetry={load}
          onRowClick={openDetail}
          columns={[
            { key: 'name', label: 'Person', render: (r) => <strong>{r.name}</strong> },
            { key: 'age', label: 'Age / Sex', render: (r) => `${r.age ?? '—'} / ${r.gender || '—'}` },
            { key: 'familyHeadName', label: 'Family & Area', render: (r) => `${r.familyHeadName} · ${r.buildingName || r.villageName || '—'}` },
            {
              key: 'flags',
              label: 'Health Priority',
              render: (r) => (
                <div style={{ display: 'flex', gap: '4px', flexWrap: 'wrap' }}>
                  {r.isPregnant && (
                    <StatusBadge
                      label={r.isHrp ? 'High-Risk Pregnancy' : 'Pregnant Mother'}
                      tone={r.isHrp ? 'red' : 'blue'}
                    />
                  )}
                  {r.age != null && Number(r.age) < 5 && <StatusBadge label="Child <5" tone="teal" />}
                  {r.hasChronicCondition && <StatusBadge label={r.chronicConditionType || 'Long-Term Care'} tone="amber" />}
                  {r.isAbhaLinked && <StatusBadge label="Health ID Linked" tone="green" />}
                </div>
              ),
            },
            {
              key: 'actions',
              label: 'Details',
              render: (r) => (
                <button type="button" onClick={() => openDetail(r)} style={touchBtnStyle('secondary')}>
                  Inspect
                </button>
              ),
            },
          ]}
          rows={rows}
        />
      </Panel>

      <ModalDialog
        open={Boolean(dupDialog)}
        title={dupDialog?.decision === 'ARCHIVE_DUPLICATE' ? 'Merge Duplicate Entry' : 'Keep Entries Separate'}
        onClose={() => setDupDialog(null)}
      >
        {dupDialog && (
          <form onSubmit={submitDupResolution} style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
            <div style={{ fontSize: '13px', color: '#334155', lineHeight: 1.45, backgroundColor: '#F8FAFC', padding: '10px 12px', borderRadius: '8px', border: '1px solid #E2E8F0' }}>
              <div><strong>Entry 1:</strong> {dupDialog.pair.memberAName} ({dupDialog.pair.memberAAge ?? '?'} yrs, {dupDialog.pair.villageA || '—'})</div>
              <div style={{ marginTop: '4px' }}><strong>Entry 2:</strong> {dupDialog.pair.memberBName} ({dupDialog.pair.memberBAge ?? '?'} yrs, {dupDialog.pair.villageB || '—'})</div>
            </div>
            <div>
              <label style={labelStyle}>Reason (optional or short note)</label>
              <input
                value={dupReason}
                onChange={(e) => setDupReason(e.target.value)}
                placeholder={dupDialog.decision === 'ARCHIVE_DUPLICATE' ? 'e.g. Same person registered twice' : 'e.g. Different family members'}
                style={touchInputStyle}
              />
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', flexWrap: 'wrap' }}>
              <button type="button" onClick={() => setDupDialog(null)} style={touchBtnStyle('secondary')}>Cancel</button>
              <button type="submit" style={touchBtnStyle(dupDialog.decision === 'ARCHIVE_DUPLICATE' ? 'danger' : 'primary')}>
                {dupDialog.decision === 'ARCHIVE_DUPLICATE' ? 'Merge Duplicate' : 'Keep Separate'}
              </button>
            </div>
          </form>
        )}
      </ModalDialog>

      <DetailDrawer
        open={Boolean(detail)}
        breadcrumbs={['Health Control', 'People & Patients', detail?.beneficiary?.name || 'Record']}
        title={detail?.beneficiary?.name || 'Patient Record'}
        subtitle={`#${detail?.beneficiary?.id} · ${detail?.beneficiary?.facility_name || 'MBMC'}`}
        backLabel="Back"
        onClose={() => setDetail(null)}
      >
        {detail && (
          <div>
            <DetailSection title="Details & Worker">
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '10px', fontSize: '13px' }}>
                <div><strong>Head of Family:</strong> {detail.beneficiary.head_name}</div>
                <div><strong>Contact:</strong> {detail.beneficiary.phone || '—'}</div>
                <div><strong>Address:</strong> {detail.beneficiary.building_name || detail.beneficiary.house_number}, {detail.beneficiary.village_name}</div>
                <div><strong>Assigned ASHA:</strong> {detail.beneficiary.asha_worker_phone}</div>
                <div><strong>Last Check:</strong> {fmtDateTime(detail.beneficiary.last_survey_date)}</div>
                <div><strong>Registered:</strong> {fmtDateTime(detail.beneficiary.created_at)}</div>
              </div>
            </DetailSection>

            <DetailSection title={`Programmes (${detail.enrolments.length})`}>
              <DataTable
                pageSize={5}
                emptyText="No active programmes"
                columns={[
                  { key: 'programme', label: 'Programme', render: (r) => humanStatusLabel(r.programme) },
                  { key: 'riskLevel', label: 'Priority', render: (r) => <StatusBadge label={r.riskLevel} /> },
                  { key: 'status', label: 'Status', render: (r) => <StatusBadge label={r.status} /> },
                  { key: 'riskReason', label: 'Notes' },
                ]}
                rows={detail.enrolments}
              />
            </DetailSection>

            <DetailSection title={`Visits (${detail.visits.length})`}>
              <DataTable
                pageSize={5}
                emptyText="No visits logged"
                columns={[
                  { key: 'visitDate', label: 'Date', render: (r) => fmtDate(r.visitDate) },
                  { key: 'visitStatus', label: 'Status', render: (r) => <StatusBadge label={r.visitStatus} /> },
                  { key: 'localTime', label: 'Visit Time', render: (r) => fmtDateTime(r.localTime) },
                  { key: 'serverTime', label: 'Logged At', render: (r) => fmtDateTime(r.serverTime) },
                ]}
                rows={detail.visits}
              />
            </DetailSection>

            {hasPerm('DOCUMENT_VIEW') && (
              <DetailSection title={`Documents (${benDocs.length})`}>
                <DataTable
                  pageSize={5}
                  emptyText="No documents found"
                  columns={[
                    { key: 'title', label: 'Document', render: (r) => <strong>{r.title}</strong> },
                    { key: 'docType', label: 'Category', render: (r) => DOC_TYPE_LABELS[r.docType] || r.docType },
                    { key: 'fileSize', label: 'Size', render: (r) => formatFileSize(r.fileSize) },
                    {
                      key: 'actions',
                      label: 'Open',
                      render: (r) => (
                        <button type="button" onClick={() => setPreviewDoc(r)} style={touchBtnStyle('secondary')}>
                          <FileText size={14} /> Open
                        </button>
                      ),
                    },
                  ]}
                  rows={benDocs}
                />
              </DetailSection>
            )}
          </div>
        )}
      </DetailDrawer>

      <DocumentPreviewModal doc={previewDoc} onClose={() => setPreviewDoc(null)} canDownload={hasPerm('DOCUMENT_VIEW')} />
    </div>
  );
}
