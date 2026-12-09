import React, { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Eye, FileText, Plus, RefreshCw, UserCheck } from 'lucide-react';
import { mbmcApi } from '../../api/mbmcClient';
import { useToast } from '../../context/ToastContext';
import DocumentPreviewModal from './DocumentPreviewModal';
import { DOC_TYPE_LABELS, formatFileSize } from './mbmcHelpers';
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

function WorkerMobileCard({ profile }) {
  const w = profile.worker;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', fontSize: '13px' }}>
      <div style={{ backgroundColor: '#FFFFFF', border: '1px solid #E2E8F0', borderRadius: '12px', padding: '12px' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '8px' }}>
          <div>
            <div style={{ fontWeight: 800, fontSize: '15px', color: '#0F172A' }}>{w.name}</div>
            <div style={{ fontSize: '12px', color: '#64748B' }}>{w.employee_code || 'ASHA'} · {w.facility_name || 'Unassigned'}</div>
          </div>
          <StatusBadge label={w.availability_status || 'ACTIVE'} />
        </div>
        <div style={{ marginTop: '8px', fontSize: '12px', color: '#475569' }}>
          Area: <strong>{w.village_name || '—'}</strong> · Phone: <strong>{w.phone}</strong>
        </div>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
        <div style={{ backgroundColor: '#FFFFFF', border: '1px solid #E2E8F0', borderRadius: '10px', padding: '10px' }}>
          <div style={{ fontSize: '11px', color: '#64748B', fontWeight: 700 }}>FAMILIES</div>
          <div style={{ fontSize: '18px', fontWeight: 800, color: '#0F766E' }}>{profile.households.length}</div>
        </div>
        <div style={{ backgroundColor: '#FFFFFF', border: '1px solid #E2E8F0', borderRadius: '10px', padding: '10px' }}>
          <div style={{ fontSize: '11px', color: '#64748B', fontWeight: 700 }}>ACTIVITIES</div>
          <div style={{ fontSize: '18px', fontWeight: 800, color: '#1D4ED8' }}>{profile.assignments.length}</div>
        </div>
      </div>

      <div style={{ backgroundColor: '#FFFFFF', border: '1px solid #E2E8F0', borderRadius: '12px', padding: '12px' }}>
        <div style={{ fontWeight: 700, fontSize: '12.5px', marginBottom: '8px' }}>Recent Activities</div>
        {profile.assignments.length === 0 ? (
          <div style={{ fontSize: '12px', color: '#64748B' }}>No active tasks assigned.</div>
        ) : (
          profile.assignments.slice(0, 4).map((a) => (
            <div key={a.id} style={{ padding: '7px 0', borderTop: '1px solid #F1F5F9', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
              <div style={{ minWidth: 0 }}>
                <div style={{ fontWeight: 600, fontSize: '12.5px' }}>{a.title}</div>
                <div style={{ fontSize: '11px', color: '#64748B' }}>Due {fmtDate(a.dueAt)}</div>
              </div>
              <StatusBadge label={a.status} />
            </div>
          ))
        )}
      </div>
    </div>
  );
}

function BeneficiaryMobileCard({ detail }) {
  const b = detail.beneficiary;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', fontSize: '13px' }}>
      <div style={{ backgroundColor: '#FFFFFF', border: '1px solid #E2E8F0', borderRadius: '12px', padding: '12px' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '8px' }}>
          <div>
            <div style={{ fontWeight: 800, fontSize: '15px', color: '#0F172A' }}>{b.name}</div>
            <div style={{ fontSize: '12px', color: '#64748B' }}>
              {b.age ?? '—'} yrs · {b.gender || '—'} · {b.relationship || 'Member'}
            </div>
          </div>
          {b.is_pregnant && <StatusBadge label={b.is_hrp ? 'HIGH_RISK' : 'ANC'} tone={b.is_hrp ? 'red' : 'blue'} />}
        </div>
        <div style={{ marginTop: '8px', fontSize: '12px', color: '#475569' }}>
          Family: <strong>{b.head_name}</strong> · {b.building_name || b.house_number}, {b.village_name}
        </div>
      </div>

      <div style={{ backgroundColor: '#FFFFFF', border: '1px solid #E2E8F0', borderRadius: '12px', padding: '12px' }}>
        <div style={{ fontWeight: 700, fontSize: '12.5px', marginBottom: '6px' }}>Care Follow-ups ({detail.followUps.length})</div>
        {detail.followUps.length === 0 ? (
          <div style={{ fontSize: '12px', color: '#64748B' }}>No pending follow-ups.</div>
        ) : (
          detail.followUps.slice(0, 4).map((f) => (
            <div key={f.id} style={{ padding: '7px 0', borderTop: '1px solid #F1F5F9', display: 'flex', justifyContent: 'space-between', gap: '8px' }}>
              <div>
                <div style={{ fontWeight: 600, fontSize: '12.5px' }}>{f.title}</div>
                <div style={{ fontSize: '11px', color: '#64748B' }}>Due {fmtDate(f.dueDate)}</div>
              </div>
              <StatusBadge label={f.status} />
            </div>
          ))
        )}
      </div>
    </div>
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
      setWorkers(await mbmcApi.listAshas({
        facilityId: selectedFacilityId || undefined,
        status: statusFilter || undefined,
        search: search || undefined,
      }));
    } catch (e) {
      setError(e.message || 'Unable to load ASHA workers');
    } finally {
      setLoading(false);
    }
  }, [selectedFacilityId, statusFilter, search]);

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

  async function openProfile(row) {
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
      toast.success('ASHA worker registered');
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
      toast.success(`${worker.name} marked ${nextStatus}`);
      load();
    } catch (err) {
      toast.error(err.message);
    }
  }

  return (
    <div>
      <PageHeader
        title="ASHA Workers"
        subtitle="Select any worker row to inspect assigned families, field activities, documents, and mobile record preview."
        actions={
          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
            <button type="button" onClick={load} style={mbmcBtnStyle('secondary')}>
              <RefreshCw size={14} /> Refresh
            </button>
            {hasPerm('ASHA_MANAGE') && (
              <button type="button" onClick={() => setAddOpen(true)} style={mbmcBtnStyle('primary')}>
                <Plus size={14} /> Register Worker
              </button>
            )}
          </div>
        }
      />

      <Panel
        title="Field Workforce"
        subtitle={`${workers.length} workers in authorised scope`}
        right={
          <>
            <input
              type="search"
              placeholder="Search name, code, area..."
              value={search}
              onChange={(e) => updateFilter('q', e.target.value)}
              style={{ ...inputStyle, width: '210px' }}
            />
            <select
              value={statusFilter}
              onChange={(e) => updateFilter('status', e.target.value)}
              style={{ ...inputStyle, width: '150px' }}
            >
              <option value="">All Statuses</option>
              <option value="ACTIVE">Active</option>
              <option value="ON_LEAVE">On Leave</option>
              <option value="TRAINING">In Training</option>
              <option value="INACTIVE">Inactive</option>
            </select>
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
          getRowId={(r) => r.phone}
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
            { key: 'facilityName', label: 'Facility & Area', render: (r) => `${r.facilityName || 'Unassigned'} · ${r.villageName || '—'}` },
            { key: 'householdCount', label: 'Families', align: 'right' },
            { key: 'openAssignments', label: 'Open Tasks', align: 'right' },
            { key: 'availabilityStatus', label: 'Status', render: (r) => <StatusBadge label={r.availabilityStatus} /> },
            {
              key: 'actions',
              label: 'Action',
              render: (r) => (
                <div style={{ display: 'flex', gap: '6px' }}>
                  <button type="button" onClick={() => openProfile(r)} style={mbmcBtnStyle('secondary')}>
                    <UserCheck size={13} /> Details
                  </button>
                  {hasPerm('ASHA_MANAGE') && (
                    <select
                      aria-label={`Change availability for ${r.name}`}
                      value={r.availabilityStatus}
                      onChange={(e) => changeAvailability(r, e.target.value)}
                      style={{ ...inputStyle, width: '115px', padding: '5px 7px', fontSize: '12px' }}
                    >
                      <option value="ACTIVE">ACTIVE</option>
                      <option value="ON_LEAVE">ON_LEAVE</option>
                      <option value="TRAINING">TRAINING</option>
                      <option value="INACTIVE">INACTIVE</option>
                    </select>
                  )}
                </div>
              ),
            },
          ]}
          rows={workers}
        />
      </Panel>

      <ModalDialog open={addOpen} title="Register ASHA / ANM Worker" onClose={() => setAddOpen(false)}>
        <form onSubmit={handleCreate} style={{ display: 'flex', flexDirection: 'column', gap: '11px' }}>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
            <div>
              <label style={labelStyle}>Full Name *</label>
              <input required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} style={inputStyle} />
            </div>
            <div>
              <label style={labelStyle}>10-Digit Mobile Phone *</label>
              <input required value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} style={inputStyle} />
            </div>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
            <div>
              <label style={labelStyle}>Worker Identifier</label>
              <input value={form.employeeCode} onChange={(e) => setForm({ ...form, employeeCode: e.target.value })} placeholder="e.g. MBMC-ASHA-014" style={inputStyle} />
            </div>
            <div>
              <label style={labelStyle}>Cadre</label>
              <select value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })} style={inputStyle}>
                <option value="ASHA">ASHA Worker</option>
                <option value="ANM">ANM</option>
              </select>
            </div>
          </div>
          <div>
            <label style={labelStyle}>Assigned Facility</label>
            <select value={form.facilityId} onChange={(e) => setForm({ ...form, facilityId: e.target.value })} style={inputStyle}>
              <option value="">Select Facility</option>
              {facilities.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
            </select>
          </div>
          <div>
            <label style={labelStyle}>Coverage Locality / Village *</label>
            <input required value={form.villageName} onChange={(e) => setForm({ ...form, villageName: e.target.value })} style={inputStyle} />
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', marginTop: '6px' }}>
            <button type="button" onClick={() => setAddOpen(false)} style={mbmcBtnStyle('secondary')}>Cancel</button>
            <button type="submit" style={mbmcBtnStyle('primary')}>Save Worker</button>
          </div>
        </form>
      </ModalDialog>

      <DetailDrawer
        open={Boolean(profile)}
        breadcrumbs={['MBMC Health Admin', 'ASHA Workers', profile?.worker?.name || 'Worker']}
        title={profile?.worker?.name || 'ASHA Worker'}
        subtitle={`${profile?.worker?.employee_code || '—'} · ${profile?.worker?.facility_name || 'Unassigned Facility'}`}
        backLabel="Back to ASHA Workers"
        onClose={() => setProfile(null)}
        mobilePreviewContent={profile ? <WorkerMobileCard profile={profile} /> : null}
      >
        {profile && (
          <div>
            <DetailSection title="Basic Details & Assigned Area">
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '10px', fontSize: '13px' }}>
                <div><strong>Phone:</strong> {profile.worker.phone}</div>
                <div><strong>Status:</strong> <StatusBadge label={profile.worker.availability_status || 'ACTIVE'} /></div>
                <div><strong>Coverage Area:</strong> {profile.worker.village_name || '—'}</div>
                <div><strong>Supervisor / ANM:</strong> {profile.worker.supervisor_phone || profile.worker.anm_phone || '—'}</div>
              </div>
            </DetailSection>

            <DetailSection title={`Related Families (${profile.households.length})`}>
              <DataTable
                pageSize={5}
                columns={[
                  { key: 'headName', label: 'Head' },
                  { key: 'buildingName', label: 'Building' },
                  { key: 'flatUnitNumber', label: 'Flat / House', render: (r) => r.flatUnitNumber || r.houseNumber },
                  { key: 'lastVisitedAt', label: 'Last Visited', render: (r) => fmtDate(r.lastVisitedAt) },
                ]}
                rows={profile.households}
              />
            </DetailSection>

            <DetailSection title={`Activity History (${profile.assignments.length} tasks · ${profile.visits.length} visits)`}>
              <DataTable
                pageSize={5}
                columns={[
                  { key: 'assignmentCode', label: 'Code' },
                  { key: 'title', label: 'Activity' },
                  { key: 'priority', label: 'Priority', render: (r) => <StatusBadge label={r.priority} /> },
                  { key: 'status', label: 'Status', render: (r) => <StatusBadge label={r.status} /> },
                  { key: 'dueAt', label: 'Due', render: (r) => fmtDate(r.dueAt) },
                ]}
                rows={profile.assignments}
              />
            </DetailSection>

            {hasPerm('DOCUMENT_VIEW') && (
              <DetailSection title={`Facility Documents (${workerDocs.length})`}>
                <DataTable
                  pageSize={5}
                  emptyText="No documents linked to this facility."
                  columns={[
                    { key: 'title', label: 'Document', render: (r) => <strong>{r.title}</strong> },
                    { key: 'docType', label: 'Category', render: (r) => DOC_TYPE_LABELS[r.docType] || r.docType },
                    { key: 'fileSize', label: 'Size', render: (r) => formatFileSize(r.fileSize) },
                    {
                      key: 'actions',
                      label: 'Preview',
                      render: (r) => (
                        <button type="button" onClick={() => setPreviewDoc(r)} style={mbmcBtnStyle('secondary')}>
                          <FileText size={13} /> Open
                        </button>
                      ),
                    },
                  ]}
                  rows={workerDocs}
                />
              </DetailSection>
            )}

            <DetailSection title={`Review & Audit History (${profile.auditHistory.length})`}>
              <DataTable
                pageSize={5}
                emptyText="No audit history recorded for this worker."
                columns={[
                  { key: 'createdAt', label: 'Time', render: (r) => fmtDateTime(r.createdAt) },
                  { key: 'actorId', label: 'Staff' },
                  { key: 'action', label: 'Action' },
                  { key: 'reason', label: 'Reason' },
                ]}
                rows={profile.auditHistory}
              />
            </DetailSection>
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
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [search, setSearch] = useState(searchParams.get('q') || '');
  const [incompleteOnly, setIncompleteOnly] = useState(false);
  const [selectedIds, setSelectedIds] = useState([]);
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
      const [hRows, treeRows] = await Promise.all([
        mbmcApi.listHouseholds({
          facilityId: selectedFacilityId || undefined,
          search: search || undefined,
          incompleteOnly: incompleteOnly || undefined,
        }),
        mbmcApi.householdHierarchy(selectedFacilityId),
      ]);
      setHouseholds(hRows);
      setHierarchy(treeRows);
    } catch (e) {
      setError(e.message || 'Unable to load families');
    } finally {
      setLoading(false);
    }
  }, [selectedFacilityId, search, incompleteOnly]);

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
    try {
      await mbmcApi.createHousehold({
        ...form,
        facilityId: form.facilityId ? Number(form.facilityId) : selectedFacilityId,
      });
      toast.success('Family registered');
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
        subtitle="Manage registered families, building/flat coverage, assigned ASHA workers, and missing address flags."
        actions={
          hasPerm('HOUSEHOLD_MANAGE') && (
            <button type="button" onClick={() => setAddOpen(true)} style={mbmcBtnStyle('primary')}>
              <Plus size={14} /> Add Family
            </button>
          )
        }
      />

      <div style={{ marginBottom: '20px' }}>
        <Panel title="Area & Building Summary" subtitle="Facility → Locality → Building coverage" noPadding>
          <DataTable
            loading={loading}
            error={error}
            onRetry={load}
            pageSize={8}
            columns={[
              { key: 'facilityName', label: 'Facility' },
              { key: 'locality', label: 'Locality' },
              { key: 'buildingName', label: 'Building', render: (r) => <strong>{r.buildingName}</strong> },
              { key: 'householdCount', label: 'Families', align: 'right' },
              {
                key: 'overdueCount',
                label: 'Overdue',
                align: 'right',
                render: (r) => (Number(r.overdueCount) > 0 ? <StatusBadge label={r.overdueCount} tone="red" /> : '0'),
              },
            ]}
            rows={hierarchy}
          />
        </Panel>
      </div>

      <Panel
        title="Registered Families"
        subtitle={`${households.length} families`}
        right={
          <>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '12.5px', fontWeight: 600 }}>
              <input type="checkbox" checked={incompleteOnly} onChange={(e) => setIncompleteOnly(e.target.checked)} />
              Incomplete addresses only
            </label>
            <input
              type="search"
              placeholder="Search head, building, flat..."
              value={search}
              onChange={(e) => updateSearch(e.target.value)}
              style={{ ...inputStyle, width: '220px' }}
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
          onRowClick={openHouseholdDetail}
          columns={[
            { key: 'headName', label: 'Head of Family', render: (r) => <strong>{r.headName}</strong> },
            {
              key: 'address',
              label: 'Address',
              render: (r) => (
                <div style={{ fontSize: '12.5px' }}>
                  {r.buildingName
                    ? `${r.buildingName} · Flat ${r.flatUnitNumber || '-'}`
                    : `House #${r.houseNumber || '—'}`}
                  <div style={{ color: '#64748B', fontSize: '11.5px' }}>{r.villageName}</div>
                </div>
              ),
            },
            { key: 'ashaWorkerName', label: 'Assigned ASHA', render: (r) => r.ashaWorkerName || r.ashaWorkerPhone },
            { key: 'memberCount', label: 'Members', align: 'right' },
            { key: 'lastVisitedAt', label: 'Last Visit', render: (r) => fmtDate(r.lastVisitedAt) },
            {
              key: 'actions',
              label: 'Details',
              render: (r) => (
                <button type="button" onClick={() => openHouseholdDetail(r)} style={mbmcBtnStyle('secondary')}>
                  Inspect
                </button>
              ),
            },
          ]}
          rows={households}
        />
      </Panel>

      <DetailDrawer
        open={Boolean(selectedHousehold)}
        breadcrumbs={['MBMC Health Admin', 'Families & Houses', selectedHousehold?.headName || 'Family']}
        title={selectedHousehold?.headName || 'Family Record'}
        subtitle={`${selectedHousehold?.facilityName || 'MBMC'} · ${selectedHousehold?.villageName || ''}`}
        backLabel="Back to Families"
        onClose={() => setSelectedHousehold(null)}
        mobilePreviewContent={
          selectedHousehold ? (
            <div style={{ backgroundColor: '#FFFFFF', border: '1px solid #E2E8F0', borderRadius: '12px', padding: '12px', fontSize: '13px' }}>
              <div style={{ fontWeight: 800, fontSize: '15px' }}>{selectedHousehold.headName}</div>
              <div style={{ color: '#64748B', fontSize: '12px', marginTop: '4px' }}>
                {selectedHousehold.buildingName || `House #${selectedHousehold.houseNumber}`}, {selectedHousehold.villageName}
              </div>
              <div style={{ marginTop: '8px', display: 'flex', justifyContent: 'space-between' }}>
                <span>Members: <strong>{selectedHousehold.memberCount}</strong></span>
                <StatusBadge label={selectedHousehold.verificationStatus || 'UNVERIFIED'} />
              </div>
            </div>
          ) : null
        }
      >
        {selectedHousehold && (
          <div>
            <DetailSection title="Basic Details & Assigned Worker">
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '10px', fontSize: '13px' }}>
                <div><strong>Head of Family:</strong> {selectedHousehold.headName}</div>
                <div><strong>Contact:</strong> {selectedHousehold.primaryPhone || '—'}</div>
                <div><strong>Assigned ASHA:</strong> {selectedHousehold.ashaWorkerName || selectedHousehold.ashaWorkerPhone}</div>
                <div><strong>Facility:</strong> {selectedHousehold.facilityName || '—'}</div>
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
                      label: 'Preview',
                      render: (r) => (
                        <button type="button" onClick={() => setPreviewDoc(r)} style={mbmcBtnStyle('secondary')}>
                          <FileText size={13} /> Open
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
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
            <div><label style={labelStyle}>Head Name *</label><input required value={form.headName} onChange={(e) => setForm({ ...form, headName: e.target.value })} style={inputStyle} /></div>
            <div><label style={labelStyle}>Assigned ASHA Phone *</label><input required value={form.ashaWorkerPhone} onChange={(e) => setForm({ ...form, ashaWorkerPhone: e.target.value })} style={inputStyle} /></div>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
            <div><label style={labelStyle}>House Number *</label><input required value={form.houseNumber} onChange={(e) => setForm({ ...form, houseNumber: e.target.value })} style={inputStyle} /></div>
            <div><label style={labelStyle}>Locality / Village *</label><input required value={form.villageName} onChange={(e) => setForm({ ...form, villageName: e.target.value })} style={inputStyle} /></div>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr 1fr', gap: '8px' }}>
            <div><label style={labelStyle}>Building</label><input value={form.buildingName} onChange={(e) => setForm({ ...form, buildingName: e.target.value })} style={inputStyle} /></div>
            <div><label style={labelStyle}>Wing</label><input value={form.wing} onChange={(e) => setForm({ ...form, wing: e.target.value })} style={inputStyle} /></div>
            <div><label style={labelStyle}>Floor</label><input value={form.floor} onChange={(e) => setForm({ ...form, floor: e.target.value })} style={inputStyle} /></div>
            <div><label style={labelStyle}>Flat No</label><input value={form.flatUnitNumber} onChange={(e) => setForm({ ...form, flatUnitNumber: e.target.value })} style={inputStyle} /></div>
          </div>
          <div>
            <label style={labelStyle}>Facility</label>
            <select value={form.facilityId} onChange={(e) => setForm({ ...form, facilityId: e.target.value })} style={inputStyle}>
              <option value="">Default</option>
              {facilities.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
            </select>
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', marginTop: '6px' }}>
            <button type="button" onClick={() => setAddOpen(false)} style={mbmcBtnStyle('secondary')}>Cancel</button>
            <button type="submit" style={mbmcBtnStyle('primary')}>Save Family</button>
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
  const [selectedIds, setSelectedIds] = useState([]);
  const [detail, setDetail] = useState(null);
  const [benDocs, setBenDocs] = useState([]);
  const [previewDoc, setPreviewDoc] = useState(null);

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
      setError(e.message || 'Unable to load beneficiaries');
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

  async function handleResolveDup(pair, decision) {
    const reason = window.prompt(`Enter mandatory audit reason for ${decision}:`);
    if (!reason || !reason.trim()) return;
    try {
      await mbmcApi.resolveDuplicate({ keepMemberId: pair.memberAId, archiveMemberId: pair.memberBId, decision, reason });
      toast.success('Duplicate resolution recorded');
      load();
    } catch (e) {
      toast.error(e.message);
    }
  }

  return (
    <div>
      <PageHeader
        title="Beneficiaries"
        subtitle="Click any beneficiary row to inspect healthcare details, visit history, linked documents, and mobile view preview."
        actions={
          hasPerm('BENEFICIARY_SENSITIVE_UNMASK') && (
            <button type="button" onClick={() => setUnmask((u) => !u)} style={mbmcBtnStyle(unmask ? 'danger' : 'secondary')}>
              <Eye size={14} /> {unmask ? 'Mask Phone Numbers' : 'Unmask Contacts (Audited)'}
            </button>
          )
        }
      />

      {dups.length > 0 && (
        <div style={{ marginBottom: '20px' }}>
          <Panel title={`Potential Duplicate Records (${dups.length})`} subtitle="Flagged for human review — records are never auto-merged" noPadding>
            <DataTable
              pageSize={5}
              columns={[
                { key: 'memberAName', label: 'Record A', render: (r) => `#${r.memberAId} ${r.memberAName} (${r.memberAAge ?? '?'}y, ${r.villageA})` },
                { key: 'memberBName', label: 'Record B', render: (r) => `#${r.memberBId} ${r.memberBName} (${r.memberBAge ?? '?'}y, ${r.villageB})` },
                {
                  key: 'actions',
                  label: 'Review',
                  render: (r) =>
                    hasPerm('HOUSEHOLD_MANAGE') && (
                      <div style={{ display: 'flex', gap: '6px' }}>
                        <button type="button" onClick={() => handleResolveDup(r, 'NOT_DUPLICATE')} style={mbmcBtnStyle('secondary')}>Keep Both</button>
                        <button type="button" onClick={() => handleResolveDup(r, 'ARCHIVE_DUPLICATE')} style={mbmcBtnStyle('danger')}>Archive B</button>
                      </div>
                    ),
                },
              ]}
              rows={dups}
            />
          </Panel>
        </div>
      )}

      <Panel
        title="Beneficiary Registry"
        subtitle={`${rows.length} beneficiaries`}
        right={
          <>
            <select value={programme} onChange={(e) => updateFilter('programme', e.target.value)} style={{ ...inputStyle, width: '160px' }}>
              <option value="">All Programmes</option>
              <option value="MATERNAL">Pregnant</option>
              <option value="HRP">High-Risk Pregnancy</option>
              <option value="CHILD">Child (&le;5 yrs)</option>
              <option value="NCD">Chronic Care (NCD)</option>
            </select>
            <input
              type="search"
              placeholder="Search beneficiary or building..."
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
            { key: 'name', label: 'Beneficiary', render: (r) => <strong>{r.name}</strong> },
            { key: 'age', label: 'Age / Sex', render: (r) => `${r.age ?? '—'} / ${r.gender || '—'}` },
            { key: 'familyHeadName', label: 'Family & Area', render: (r) => `${r.familyHeadName} · ${r.buildingName || r.villageName || '—'}` },
            {
              key: 'flags',
              label: 'Health Priority',
              render: (r) => (
                <div style={{ display: 'flex', gap: '4px', flexWrap: 'wrap' }}>
                  {r.isPregnant && <StatusBadge label={r.isHrp ? 'HRP' : 'ANC'} tone={r.isHrp ? 'red' : 'blue'} />}
                  {r.hasChronicCondition && <StatusBadge label={r.chronicConditionType || 'NCD'} tone="amber" />}
                  {r.isAbhaLinked && <StatusBadge label="ABHA" tone="green" />}
                </div>
              ),
            },
            {
              key: 'actions',
              label: 'Details',
              render: (r) => (
                <button type="button" onClick={() => openDetail(r)} style={mbmcBtnStyle('secondary')}>
                  Inspect
                </button>
              ),
            },
          ]}
          rows={rows}
        />
      </Panel>

      <DetailDrawer
        open={Boolean(detail)}
        breadcrumbs={['MBMC Health Admin', 'Beneficiaries', detail?.beneficiary?.name || 'Record']}
        title={detail?.beneficiary?.name || 'Beneficiary Record'}
        subtitle={`Record #${detail?.beneficiary?.id} · ${detail?.beneficiary?.facility_name || 'MBMC'}`}
        backLabel="Back to Beneficiaries"
        onClose={() => setDetail(null)}
        mobilePreviewContent={detail ? <BeneficiaryMobileCard detail={detail} /> : null}
      >
        {detail && (
          <div>
            <DetailSection title="Basic Details & Assigned Worker">
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '10px', fontSize: '13px' }}>
                <div><strong>Household Head:</strong> {detail.beneficiary.head_name}</div>
                <div><strong>Contact:</strong> {detail.beneficiary.phone || '—'}</div>
                <div><strong>Address:</strong> {detail.beneficiary.building_name || detail.beneficiary.house_number}, {detail.beneficiary.village_name}</div>
                <div><strong>Assigned ASHA:</strong> {detail.beneficiary.asha_worker_phone}</div>
                <div><strong>Last Survey:</strong> {fmtDateTime(detail.beneficiary.last_survey_date)}</div>
                <div><strong>Registered:</strong> {fmtDateTime(detail.beneficiary.created_at)}</div>
              </div>
            </DetailSection>

            <DetailSection title={`Healthcare Info & Programmes (${detail.enrolments.length})`}>
              <DataTable
                pageSize={5}
                emptyText="No programme enrolments recorded."
                columns={[
                  { key: 'programme', label: 'Programme' },
                  { key: 'riskLevel', label: 'Priority', render: (r) => <StatusBadge label={r.riskLevel} /> },
                  { key: 'status', label: 'Status', render: (r) => <StatusBadge label={r.status} /> },
                  { key: 'riskReason', label: 'Notes' },
                ]}
                rows={detail.enrolments}
              />
            </DetailSection>

            <DetailSection title={`Activity History (${detail.visits.length} visits · ${detail.followUps.length} follow-ups)`}>
              <DataTable
                pageSize={5}
                emptyText="No visits logged yet."
                columns={[
                  { key: 'visitDate', label: 'Date', render: (r) => fmtDate(r.visitDate) },
                  { key: 'visitStatus', label: 'Status', render: (r) => <StatusBadge label={r.visitStatus} /> },
                  { key: 'localTime', label: 'Recorded On Phone', render: (r) => fmtDateTime(r.localTime) },
                  { key: 'serverTime', label: 'Received By Server', render: (r) => fmtDateTime(r.serverTime) },
                ]}
                rows={detail.visits}
              />
            </DetailSection>

            {hasPerm('DOCUMENT_VIEW') && (
              <DetailSection title={`Documents (${benDocs.length})`}>
                <DataTable
                  pageSize={5}
                  emptyText="No documents attached to this beneficiary."
                  columns={[
                    { key: 'title', label: 'Document', render: (r) => <strong>{r.title}</strong> },
                    { key: 'docType', label: 'Category', render: (r) => DOC_TYPE_LABELS[r.docType] || r.docType },
                    { key: 'fileSize', label: 'Size', render: (r) => formatFileSize(r.fileSize) },
                    {
                      key: 'actions',
                      label: 'Preview',
                      render: (r) => (
                        <button type="button" onClick={() => setPreviewDoc(r)} style={mbmcBtnStyle('secondary')}>
                          <FileText size={13} /> Open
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
