import React, { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Eye, Plus, UserCheck } from 'lucide-react';
import { mbmcApi } from '../../api/mbmcClient';
import { useToast } from '../../context/ToastContext';
import {
  DataTable,
  LoadingBlock,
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

export function MbmcAshaManagementPage() {
  const { selectedFacilityId, facilities, hasPerm } = useMbmc();
  const [searchParams] = useSearchParams();
  const toast = useToast();

  const [workers, setWorkers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState(searchParams.get('q') || '');
  const [statusFilter, setStatusFilter] = useState('');
  const [addOpen, setAddOpen] = useState(false);
  const [profile, setProfile] = useState(null);
  const [profileTab, setProfileTab] = useState('overview');
  const [form, setForm] = useState({ name: '', phone: '', employeeCode: '', villageName: '', facilityId: '', role: 'ASHA', availabilityStatus: 'ACTIVE' });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setWorkers(await mbmcApi.listAshas({ facilityId: selectedFacilityId || undefined, status: statusFilter || undefined, search: search || undefined }));
    } catch (e) {
      toast.error(e.message);
    } finally {
      setLoading(false);
    }
  }, [selectedFacilityId, statusFilter, search, toast]);

  useEffect(() => { load(); }, [load]);

  async function openProfile(phone) {
    try {
      const data = await mbmcApi.ashaProfile(phone);
      setProfile(data);
      setProfileTab('overview');
    } catch (e) {
      toast.error(e.message);
    }
  }

  async function handleCreate(e) {
    e.preventDefault();
    try {
      await mbmcApi.createAsha({ ...form, facilityId: form.facilityId ? Number(form.facilityId) : selectedFacilityId });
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
        title="ASHA & Field Worker Management"
        subtitle="Manage worker roster, facility/supervisor mapping, availability, workload, and 360° operational history."
        actions={
          hasPerm('ASHA_MANAGE') && (
            <button type="button" onClick={() => setAddOpen(true)} style={mbmcBtnStyle('primary')}>
              <Plus size={14} /> Register ASHA / ANM
            </button>
          )
        }
      />

      <Panel
        title="Registered Field Workforce"
        subtitle={`${workers.length} workers in authorised scope`}
        right={
          <>
            <input type="search" placeholder="Search name, code, area..." value={search} onChange={(e) => setSearch(e.target.value)} style={{ ...inputStyle, width: '210px' }} />
            <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} style={{ ...inputStyle, width: '150px' }}>
              <option value="">All Availability</option>
              <option value="ACTIVE">Active</option>
              <option value="ON_LEAVE">On Leave</option>
              <option value="TRAINING">In Training</option>
              <option value="INACTIVE">Inactive</option>
            </select>
          </>
        }
        noPadding
      >
        {loading ? (
          <LoadingBlock />
        ) : (
          <DataTable
            columns={[
              { key: 'employeeCode', label: 'ID' },
              {
                key: 'name',
                label: 'Worker',
                render: (r) => (
                  <div>
                    <strong>{r.name}</strong>
                    <div style={{ fontSize: '11.5px', color: '#64748B' }}>{r.phone} · {r.role}</div>
                  </div>
                ),
              },
              { key: 'facilityName', label: 'Facility', render: (r) => r.facilityName || 'Unassigned' },
              { key: 'villageName', label: 'Coverage Area' },
              { key: 'householdCount', label: 'Households', align: 'right' },
              { key: 'openAssignments', label: 'Open Tasks', align: 'right' },
              { key: 'visits30d', label: 'Visits (30d)', align: 'right' },
              { key: 'lastSyncAt', label: 'Last Sync', render: (r) => fmtDateTime(r.lastSyncAt) },
              { key: 'availabilityStatus', label: 'Status', render: (r) => <StatusBadge label={r.availabilityStatus} /> },
              {
                key: 'actions',
                label: 'Profile',
                render: (r) => (
                  <div style={{ display: 'flex', gap: '6px' }}>
                    <button type="button" onClick={() => openProfile(r.phone)} style={mbmcBtnStyle('secondary')}>
                      <UserCheck size={13} /> Profile
                    </button>
                    {hasPerm('ASHA_MANAGE') && (
                      <select
                        aria-label={`Change availability for ${r.name}`}
                        value={r.availabilityStatus}
                        onChange={(e) => changeAvailability(r, e.target.value)}
                        style={{ ...inputStyle, width: '110px', padding: '5px 7px', fontSize: '12px' }}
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
        )}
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
            <label style={labelStyle}>Approved Coverage Locality / Village *</label>
            <input required value={form.villageName} onChange={(e) => setForm({ ...form, villageName: e.target.value })} style={inputStyle} />
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', marginTop: '6px' }}>
            <button type="button" onClick={() => setAddOpen(false)} style={mbmcBtnStyle('secondary')}>Cancel</button>
            <button type="submit" style={mbmcBtnStyle('primary')}>Save Worker</button>
          </div>
        </form>
      </ModalDialog>

      <ModalDialog
        open={Boolean(profile)}
        title={profile?.worker?.name || 'ASHA Worker Profile'}
        subtitle={`${profile?.worker?.employee_code || '—'} · ${profile?.worker?.facility_name || 'Unassigned Facility'}`}
        onClose={() => setProfile(null)}
        width="820px"
      >
        {profile && (
          <div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', marginBottom: '14px', borderBottom: '1px solid #E2E8F0', paddingBottom: '10px' }}>
              {['overview', 'households', 'assignments', 'visits', 'beneficiaries', 'incentives', 'audit'].map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => setProfileTab(t)}
                  style={{
                    ...mbmcBtnStyle(profileTab === t ? 'primary' : 'secondary'),
                    padding: '5px 10px',
                    fontSize: '12px',
                    textTransform: 'capitalize',
                  }}
                >
                  {t}
                </button>
              ))}
            </div>
            {profileTab === 'overview' && (
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px', fontSize: '13px' }}>
                <div><strong>Phone:</strong> {profile.worker.phone}</div>
                <div><strong>Status:</strong> <StatusBadge label={profile.worker.availability_status || 'ACTIVE'} /></div>
                <div><strong>Coverage:</strong> {profile.worker.village_name}</div>
                <div><strong>Supervisor / ANM:</strong> {profile.worker.supervisor_phone || profile.worker.anm_phone || '—'}</div>
                <div><strong>Households Assigned:</strong> {profile.households.length}</div>
                <div><strong>Total Assignments:</strong> {profile.assignments.length}</div>
              </div>
            )}
            {profileTab === 'households' && (
              <DataTable
                columns={[
                  { key: 'headName', label: 'Head' },
                  { key: 'buildingName', label: 'Building' },
                  { key: 'flatUnitNumber', label: 'Flat / House', render: (r) => r.flatUnitNumber || r.houseNumber },
                  { key: 'lastVisitedAt', label: 'Last Visited', render: (r) => fmtDate(r.lastVisitedAt) },
                ]}
                rows={profile.households}
              />
            )}
            {profileTab === 'assignments' && (
              <DataTable
                columns={[
                  { key: 'assignmentCode', label: 'Code' },
                  { key: 'title', label: 'Title' },
                  { key: 'priority', label: 'Priority', render: (r) => <StatusBadge label={r.priority} /> },
                  { key: 'status', label: 'Status', render: (r) => <StatusBadge label={r.status} /> },
                  { key: 'dueAt', label: 'Due', render: (r) => fmtDate(r.dueAt) },
                ]}
                rows={profile.assignments}
              />
            )}
            {profileTab === 'visits' && (
              <DataTable
                columns={[
                  { key: 'visitDate', label: 'Date', render: (r) => fmtDate(r.visitDate) },
                  { key: 'buildingName', label: 'Building' },
                  { key: 'visitStatus', label: 'Status', render: (r) => <StatusBadge label={r.visitStatus} /> },
                  { key: 'outcome', label: 'Outcome' },
                  { key: 'durationMins', label: 'Mins', align: 'right' },
                ]}
                rows={profile.visits}
              />
            )}
            {profileTab === 'beneficiaries' && (
              <DataTable
                columns={[
                  { key: 'name', label: 'Name' },
                  { key: 'age', label: 'Age' },
                  { key: 'gender', label: 'Gender' },
                  { key: 'buildingName', label: 'Building' },
                ]}
                rows={profile.beneficiaries}
              />
            )}
            {profileTab === 'incentives' && (
              <DataTable
                columns={[
                  { key: 'claimNumber', label: 'Claim No' },
                  { key: 'claimPeriod', label: 'Period' },
                  { key: 'netAmount', label: 'Net (INR)' },
                  { key: 'status', label: 'Status', render: (r) => <StatusBadge label={r.status} /> },
                ]}
                rows={profile.incentives}
              />
            )}
            {profileTab === 'audit' && (
              <DataTable
                columns={[
                  { key: 'createdAt', label: 'Time', render: (r) => fmtDateTime(r.createdAt) },
                  { key: 'actorId', label: 'Actor' },
                  { key: 'action', label: 'Action' },
                  { key: 'reason', label: 'Reason' },
                ]}
                rows={profile.auditHistory}
              />
            )}
          </div>
        )}
      </ModalDialog>
    </div>
  );
}

export function MbmcHouseholdManagementPage() {
  const { selectedFacilityId, facilities, hasPerm } = useMbmc();
  const [searchParams] = useSearchParams();
  const toast = useToast();
  const [households, setHouseholds] = useState([]);
  const [hierarchy, setHierarchy] = useState([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState(searchParams.get('q') || '');
  const [incompleteOnly, setIncompleteOnly] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [form, setForm] = useState({ headName: '', houseNumber: '', villageName: '', buildingName: '', wing: '', floor: '', flatUnitNumber: '', primaryPhone: '', ashaWorkerPhone: '', facilityId: '' });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [hRows, treeRows] = await Promise.all([
        mbmcApi.listHouseholds({ facilityId: selectedFacilityId || undefined, search: search || undefined, incompleteOnly: incompleteOnly || undefined }),
        mbmcApi.householdHierarchy(selectedFacilityId),
      ]);
      setHouseholds(hRows);
      setHierarchy(treeRows);
    } catch (e) {
      toast.error(e.message);
    } finally {
      setLoading(false);
    }
  }, [selectedFacilityId, search, incompleteOnly, toast]);

  useEffect(() => { load(); }, [load]);

  async function handleCreate(e) {
    e.preventDefault();
    try {
      await mbmcApi.createHousehold({ ...form, facilityId: form.facilityId ? Number(form.facilityId) : selectedFacilityId });
      toast.success('Household added');
      setAddOpen(false);
      load();
    } catch (err) {
      toast.error(err.message);
    }
  }

  return (
    <div>
      <PageHeader
        title="Household & Building Hierarchy"
        subtitle="Preserves houseNumber and villageName alongside buildingName, wing, floor, and flatUnitNumber for urban MBMC coverage."
        actions={
          hasPerm('HOUSEHOLD_MANAGE') && (
            <button type="button" onClick={() => setAddOpen(true)} style={mbmcBtnStyle('primary')}>
              <Plus size={14} /> Add Household
            </button>
          )
        }
      />

      <div style={{ marginBottom: '20px' }}>
        <Panel title="Building Coverage Hierarchy (Aggregated)" subtitle="Facility → Locality → Building → Wing → Floor" noPadding>
          {loading ? (
            <LoadingBlock />
          ) : (
            <DataTable
              columns={[
                { key: 'facilityName', label: 'Facility' },
                { key: 'locality', label: 'Locality / Village' },
                { key: 'buildingName', label: 'Building', render: (r) => <strong>{r.buildingName}</strong> },
                { key: 'wing', label: 'Wing' },
                { key: 'floor', label: 'Floor' },
                { key: 'householdCount', label: 'Households', align: 'right' },
                { key: 'visited30d', label: 'Visited (30d)', align: 'right' },
                {
                  key: 'overdueCount',
                  label: 'Overdue',
                  align: 'right',
                  render: (r) => Number(r.overdueCount) > 0 ? <StatusBadge label={r.overdueCount} tone="red" /> : '0',
                },
              ]}
              rows={hierarchy}
            />
          )}
        </Panel>
      </div>

      <Panel
        title="Household Registry"
        right={
          <>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '12.5px', fontWeight: 600 }}>
              <input type="checkbox" checked={incompleteOnly} onChange={(e) => setIncompleteOnly(e.target.checked)} />
              Incomplete addresses only
            </label>
            <input type="search" placeholder="Search head, building, flat..." value={search} onChange={(e) => setSearch(e.target.value)} style={{ ...inputStyle, width: '220px' }} />
          </>
        }
        noPadding
      >
        <DataTable
          columns={[
            { key: 'headName', label: 'Head of Household', render: (r) => <strong>{r.headName}</strong> },
            {
              key: 'address',
              label: 'Structured Address',
              render: (r) => (
                <div style={{ fontSize: '12.5px' }}>
                  {r.buildingName ? `${r.buildingName} · Wing ${r.wing || '-'} · Fl ${r.floor || '-'} · Flat ${r.flatUnitNumber || '-'}` : `House #${r.houseNumber || '—'}`}
                  <div style={{ color: '#64748B', fontSize: '11.5px' }}>{r.villageName}</div>
                </div>
              ),
            },
            { key: 'primaryPhone', label: 'Contact' },
            { key: 'ashaWorkerName', label: 'Assigned ASHA', render: (r) => r.ashaWorkerName || r.ashaWorkerPhone },
            { key: 'memberCount', label: 'Members', align: 'right' },
            { key: 'lastVisitedAt', label: 'Last Visit', render: (r) => fmtDate(r.lastVisitedAt) },
          ]}
          rows={households}
        />
      </Panel>

      <ModalDialog open={addOpen} title="Register Household" onClose={() => setAddOpen(false)}>
        <form onSubmit={handleCreate} style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
            <div><label style={labelStyle}>Head Name *</label><input required value={form.headName} onChange={(e) => setForm({ ...form, headName: e.target.value })} style={inputStyle} /></div>
            <div><label style={labelStyle}>Assigned ASHA Phone *</label><input required value={form.ashaWorkerPhone} onChange={(e) => setForm({ ...form, ashaWorkerPhone: e.target.value })} style={inputStyle} /></div>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
            <div><label style={labelStyle}>House Number *</label><input required value={form.houseNumber} onChange={(e) => setForm({ ...form, houseNumber: e.target.value })} style={inputStyle} /></div>
            <div><label style={labelStyle}>Village / Locality *</label><input required value={form.villageName} onChange={(e) => setForm({ ...form, villageName: e.target.value })} style={inputStyle} /></div>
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
            <button type="submit" style={mbmcBtnStyle('primary')}>Save Household</button>
          </div>
        </form>
      </ModalDialog>
    </div>
  );
}

export function MbmcBeneficiaryManagementPage() {
  const { selectedFacilityId, hasPerm } = useMbmc();
  const [searchParams] = useSearchParams();
  const toast = useToast();

  const [rows, setRows] = useState([]);
  const [dups, setDups] = useState([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState(searchParams.get('q') || '');
  const [programme, setProgramme] = useState('');
  const [unmask, setUnmask] = useState(false);
  const [detail, setDetail] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [bRows, dRows] = await Promise.all([
        mbmcApi.listBeneficiaries({ facilityId: selectedFacilityId || undefined, programme: programme || undefined, search: search || undefined, unmask }),
        mbmcApi.duplicateCandidates(),
      ]);
      setRows(bRows);
      setDups(dRows);
    } catch (e) {
      toast.error(e.message);
    } finally {
      setLoading(false);
    }
  }, [selectedFacilityId, programme, search, unmask, toast]);

  useEffect(() => { load(); }, [load]);

  async function openDetail(id) {
    try {
      setDetail(await mbmcApi.beneficiaryDetail(id));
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
        title="Beneficiary Registry"
        subtitle="Role-scoped beneficiary records with default contact masking, provenance tracking, and human-reviewed duplicate detection."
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
          <Panel title={`Potential Duplicate Candidates (${dups.length})`} subtitle="Flagged for human review — records are never auto-merged" noPadding>
            <DataTable
              columns={[
                { key: 'a', label: 'Record A', render: (r) => `#${r.memberAId} ${r.memberAName} (${r.memberAAge ?? '?'}y, ${r.villageA})` },
                { key: 'b', label: 'Record B', render: (r) => `#${r.memberBId} ${r.memberBName} (${r.memberBAge ?? '?'}y, ${r.villageB})` },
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
        title="Beneficiaries"
        right={
          <>
            <select value={programme} onChange={(e) => setProgramme(e.target.value)} style={{ ...inputStyle, width: '160px' }}>
              <option value="">All Cohorts</option>
              <option value="MATERNAL">Pregnant</option>
              <option value="HRP">High-Risk Pregnancy</option>
              <option value="CHILD">Child (&le;5 yrs)</option>
              <option value="NCD">NCD / Chronic</option>
            </select>
            <input type="search" placeholder="Search beneficiary or building..." value={search} onChange={(e) => setSearch(e.target.value)} style={{ ...inputStyle, width: '210px' }} />
          </>
        }
        noPadding
      >
        {loading ? (
          <LoadingBlock />
        ) : (
          <DataTable
            columns={[
              { key: 'name', label: 'Beneficiary', render: (r) => <strong>{r.name}</strong> },
              { key: 'ageGender', label: 'Age / Sex', render: (r) => `${r.age ?? '—'} / ${r.gender || '—'}` },
              { key: 'phone', label: 'Contact' },
              { key: 'location', label: 'Household / Building', render: (r) => `${r.buildingName || r.villageName || '—'} (${r.familyHeadName})` },
              {
                key: 'flags',
                label: 'Programme Flags',
                render: (r) => (
                  <div style={{ display: 'flex', gap: '4px', flexWrap: 'wrap' }}>
                    {r.isPregnant && <StatusBadge label={r.isHrp ? 'HRP' : 'ANC'} tone={r.isHrp ? 'red' : 'blue'} />}
                    {r.hasChronicCondition && <StatusBadge label={r.chronicConditionType || 'NCD'} tone="amber" />}
                    {r.isAbhaLinked && <StatusBadge label="ABHA" tone="green" />}
                  </div>
                ),
              },
              { key: 'actions', label: 'Detail', render: (r) => <button type="button" onClick={() => openDetail(r.id)} style={mbmcBtnStyle('secondary')}>Inspect</button> },
            ]}
            rows={rows}
          />
        )}
      </Panel>

      <ModalDialog
        open={Boolean(detail)}
        title={detail?.beneficiary?.name || 'Beneficiary Record'}
        subtitle={`Internal ID #${detail?.beneficiary?.id} · ${detail?.beneficiary?.facility_name || 'MBMC'}`}
        onClose={() => setDetail(null)}
        width="760px"
      >
        {detail && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '14px', fontSize: '13px' }}>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px', backgroundColor: '#F8FAFC', padding: '12px', borderRadius: '8px', border: '1px solid #E2E8F0' }}>
              <div><strong>Household Head:</strong> {detail.beneficiary.head_name}</div>
              <div><strong>Contact:</strong> {detail.beneficiary.phone || '—'}</div>
              <div><strong>Address:</strong> {detail.beneficiary.building_name || detail.beneficiary.house_number}, {detail.beneficiary.village_name}</div>
              <div><strong>Assigned ASHA:</strong> {detail.beneficiary.asha_worker_phone}</div>
              <div><strong>Last Survey:</strong> {fmtDateTime(detail.beneficiary.last_survey_date)}</div>
              <div><strong>Created At:</strong> {fmtDateTime(detail.beneficiary.created_at)}</div>
            </div>
            <div>
              <strong>Programme Enrolments ({detail.enrolments.length})</strong>
              <DataTable
                columns={[
                  { key: 'programme', label: 'Programme' },
                  { key: 'riskLevel', label: 'Risk', render: (r) => <StatusBadge label={r.riskLevel} /> },
                  { key: 'status', label: 'Status', render: (r) => <StatusBadge label={r.status} /> },
                  { key: 'riskReason', label: 'Reason' },
                ]}
                rows={detail.enrolments}
              />
            </div>
            <div>
              <strong>Follow-up &amp; Visit Provenance ({detail.visits.length} visits)</strong>
              <DataTable
                columns={[
                  { key: 'visitDate', label: 'Date', render: (r) => fmtDate(r.visitDate) },
                  { key: 'visitStatus', label: 'Status', render: (r) => <StatusBadge label={r.visitStatus} /> },
                  { key: 'localTime', label: 'Local Device Time', render: (r) => fmtDateTime(r.localTime) },
                  { key: 'serverTime', label: 'Server Receipt Time', render: (r) => fmtDateTime(r.serverTime) },
                ]}
                rows={detail.visits}
              />
            </div>
          </div>
        )}
      </ModalDialog>
    </div>
  );
}
