import React, { useCallback, useEffect, useState } from 'react';
import { Building2, Plus, ShieldCheck, UserPlus } from 'lucide-react';
import { mbmcApi } from '../../api/mbmcClient';
import { useToast } from '../../context/ToastContext';
import {
  DataTable,
  LoadingBlock,
  ModalDialog,
  PageHeader,
  Panel,
  StatusBadge,
  fmtDateTime,
  inputStyle,
  labelStyle,
  mbmcBtnStyle,
  useMbmc,
} from './mbmcUi';

const touchBtnStyle = (variant = 'secondary') => ({
  ...mbmcBtnStyle(variant),
  minHeight: '44px',
  padding: '8px 14px',
});

const touchInputStyle = {
  ...inputStyle,
  minHeight: '44px',
};

const UNIT_TYPE_LABELS = {
  PRABHAG: 'Ward / Prabhag',
  WARD: 'Ward',
  ZONE: 'Zone',
  CORPORATION: 'City',
  DEPARTMENT: 'Department',
};

const CENTRE_TYPE_LABELS = {
  UHC: 'Health Centre (UHC)',
  UHWC: 'Wellness Clinic (UHWC)',
  SUB_CENTRE: 'Clinic / Sub-Centre',
  HOSPITAL: 'Hospital',
};

export function MbmcOrganisationPage() {
  const { hasPerm, refreshShell } = useMbmc();
  const toast = useToast();
  const [tree, setTree] = useState({ units: [], facilities: [], serviceAreas: [] });
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState('');
  const [facModal, setFacModal] = useState(false);
  const [unitModal, setUnitModal] = useState(false);

  const [facForm, setFacForm] = useState({ facilityType: 'UHC', name: '', code: '', orgUnitId: '', address: '', officerInCharge: '', sourceNote: '' });
  const [unitForm, setUnitForm] = useState({ unitType: 'PRABHAG', name: '', officialCode: '', parentId: '', notes: '' });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setTree(await mbmcApi.orgTree());
    } catch (e) {
      toast.error(e.message);
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    load();
  }, [load]);

  async function handleCreateFacility(e) {
    e.preventDefault();
    try {
      await mbmcApi.createFacility({ ...facForm, orgUnitId: facForm.orgUnitId ? Number(facForm.orgUnitId) : null });
      toast.success('Health centre added');
      setFacModal(false);
      setFacForm({ facilityType: 'UHC', name: '', code: '', orgUnitId: '', address: '', officerInCharge: '', sourceNote: '' });
      await load();
      refreshShell();
    } catch (err) {
      toast.error(err.message);
    }
  }

  async function handleCreateUnit(e) {
    e.preventDefault();
    try {
      await mbmcApi.createOrgUnit({ ...unitForm, parentId: unitForm.parentId ? Number(unitForm.parentId) : null });
      toast.success('Ward / zone added');
      setUnitModal(false);
      setUnitForm({ unitType: 'PRABHAG', name: '', officialCode: '', parentId: '', notes: '' });
      await load();
    } catch (err) {
      toast.error(err.message);
    }
  }

  async function toggleStatus(fac) {
    const next = fac.status === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE';
    try {
      await mbmcApi.toggleFacilityStatus(fac.id, next, `Admin toggled status to ${next}`);
      toast.success(`${fac.name} marked ${next === 'ACTIVE' ? 'Active' : 'Inactive'}`);
      load();
    } catch (err) {
      toast.error(err.message);
    }
  }

  if (loading) return <LoadingBlock />;

  const filteredFacs = (tree.facilities || []).filter((f) => {
    const q = search.trim().toLowerCase();
    const matchesQ = !q || f.name.toLowerCase().includes(q) || (f.code || '').toLowerCase().includes(q) || (f.address || '').toLowerCase().includes(q);
    const matchesT = !typeFilter || f.facilityType === typeFilter;
    return matchesQ && matchesT;
  });

  return (
    <div>
      <PageHeader
        title="Areas & Health Centres"
        subtitle="Manage MBMC wards & zones, local areas, and health centres & clinics."
        actions={
          hasPerm('ORG_MANAGE') && (
            <>
              <button type="button" onClick={() => setUnitModal(true)} style={touchBtnStyle('secondary')}>
                <Plus size={15} /> Add Ward / Zone
              </button>
              <button type="button" onClick={() => setFacModal(true)} style={touchBtnStyle('primary')}>
                <Building2 size={15} /> Add Health Centre
              </button>
            </>
          )
        }
      />

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: '16px', marginBottom: '20px' }}>
        <Panel title="Wards & Zones" subtitle={`${tree.units.length} wards & zones`} noPadding>
          <DataTable
            columns={[
              {
                key: 'unitType',
                label: 'Type',
                render: (r) => <StatusBadge label={UNIT_TYPE_LABELS[r.unitType] || r.unitType} tone="slate" />,
              },
              { key: 'name', label: 'Ward / Zone Name', render: (r) => <strong>{r.name}</strong> },
              { key: 'officialCode', label: 'Code' },
              { key: 'isActive', label: 'Status', render: (r) => <StatusBadge label={r.isActive ? 'ACTIVE' : 'INACTIVE'} /> },
            ]}
            rows={tree.units}
          />
        </Panel>

        <Panel title="Local Areas" subtitle={`${tree.serviceAreas.length} local areas`} noPadding>
          <DataTable
            columns={[
              { key: 'name', label: 'Local Area', render: (r) => <strong>{r.name}</strong> },
              { key: 'areaType', label: 'Type', render: (r) => <StatusBadge label={r.areaType} tone="teal" /> },
              { key: 'assignedAshaPhone', label: 'Assigned ASHA' },
              { key: 'status', label: 'Status', render: (r) => <StatusBadge label={r.status} /> },
            ]}
            rows={tree.serviceAreas}
          />
        </Panel>
      </div>

      <Panel
        title="Health Centres & Clinics"
        subtitle="Urban Health Centres, Clinics, and Municipal Hospitals"
        right={
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', alignItems: 'center', width: '100%', maxWidth: '380px' }}>
            <input
              type="search"
              placeholder="Search centre name or code..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              style={{ ...touchInputStyle, flex: '1 1 170px', minWidth: '150px' }}
            />
            <select
              aria-label="Filter by centre type"
              value={typeFilter}
              onChange={(e) => setTypeFilter(e.target.value)}
              style={{ ...touchInputStyle, flex: '0 1 150px', minWidth: '130px' }}
            >
              <option value="">All Types</option>
              <option value="UHC">Health Centre (UHC)</option>
              <option value="UHWC">Wellness Clinic (UHWC)</option>
              <option value="SUB_CENTRE">Clinic / Sub-Centre</option>
              <option value="HOSPITAL">Hospital</option>
            </select>
          </div>
        }
        noPadding
      >
        <DataTable
          columns={[
            { key: 'code', label: 'Code' },
            {
              key: 'name',
              label: 'Health Centre / Clinic',
              render: (r) => (
                <div>
                  <strong>{r.name}</strong>
                  {r.sourceNote && <div style={{ fontSize: '11.5px', color: '#64748B' }}>{r.sourceNote}</div>}
                </div>
              ),
            },
            {
              key: 'facilityType',
              label: 'Type',
              render: (r) => <StatusBadge label={CENTRE_TYPE_LABELS[r.facilityType] || r.facilityType} tone="blue" />,
            },
            { key: 'officerInCharge', label: 'Medical Officer' },
            { key: 'ashaCount', label: 'ASHAs', align: 'right' },
            { key: 'status', label: 'Status', render: (r) => <StatusBadge label={r.status} /> },
            {
              key: 'actions',
              label: 'Action',
              render: (r) =>
                hasPerm('ORG_MANAGE') && (
                  <button type="button" onClick={() => toggleStatus(r)} style={touchBtnStyle('secondary')}>
                    {r.status === 'ACTIVE' ? 'Deactivate' : 'Activate'}
                  </button>
                ),
            },
          ]}
          rows={filteredFacs}
        />
      </Panel>

      <ModalDialog open={facModal} title="Add Health Centre / Clinic" onClose={() => setFacModal(false)}>
        <form onSubmit={handleCreateFacility} style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '10px' }}>
            <div>
              <label style={labelStyle}>Centre Type *</label>
              <select value={facForm.facilityType} onChange={(e) => setFacForm({ ...facForm, facilityType: e.target.value })} style={touchInputStyle}>
                <option value="UHC">Urban Health Centre (UHC)</option>
                <option value="UHWC">Urban Health &amp; Wellness Clinic (UHWC)</option>
                <option value="SUB_CENTRE">Health Clinic / Sub-Centre</option>
                <option value="HOSPITAL">Municipal Hospital</option>
              </select>
            </div>
            <div>
              <label style={labelStyle}>Centre Code</label>
              <input value={facForm.code} onChange={(e) => setFacForm({ ...facForm, code: e.target.value })} placeholder="e.g. MBMC-UHC-012" style={touchInputStyle} />
            </div>
          </div>
          <div>
            <label style={labelStyle}>Health Centre Name *</label>
            <input required value={facForm.name} onChange={(e) => setFacForm({ ...facForm, name: e.target.value })} style={touchInputStyle} />
          </div>
          <div>
            <label style={labelStyle}>Ward / Zone</label>
            <select value={facForm.orgUnitId} onChange={(e) => setFacForm({ ...facForm, orgUnitId: e.target.value })} style={touchInputStyle}>
              <option value="">Select Ward or Zone</option>
              {tree.units.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name} ({UNIT_TYPE_LABELS[u.unitType] || u.unitType})
                </option>
              ))}
            </select>
          </div>
          <div>
            <label style={labelStyle}>Address</label>
            <input value={facForm.address} onChange={(e) => setFacForm({ ...facForm, address: e.target.value })} style={touchInputStyle} />
          </div>
          <div>
            <label style={labelStyle}>Medical Officer / In-Charge</label>
            <input value={facForm.officerInCharge} onChange={(e) => setFacForm({ ...facForm, officerInCharge: e.target.value })} style={touchInputStyle} />
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', marginTop: '6px', flexWrap: 'wrap' }}>
            <button type="button" onClick={() => setFacModal(false)} style={touchBtnStyle('secondary')}>Cancel</button>
            <button type="submit" style={touchBtnStyle('primary')}>Save Health Centre</button>
          </div>
        </form>
      </ModalDialog>

      <ModalDialog open={unitModal} title="Add Ward or Zone" onClose={() => setUnitModal(false)}>
        <form onSubmit={handleCreateUnit} style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '10px' }}>
            <div>
              <label style={labelStyle}>Area Type *</label>
              <select value={unitForm.unitType} onChange={(e) => setUnitForm({ ...unitForm, unitType: e.target.value })} style={touchInputStyle}>
                <option value="PRABHAG">Ward / Prabhag</option>
                <option value="WARD">Local Ward</option>
                <option value="ZONE">Zone</option>
              </select>
            </div>
            <div>
              <label style={labelStyle}>Code</label>
              <input value={unitForm.officialCode} onChange={(e) => setUnitForm({ ...unitForm, officialCode: e.target.value })} style={touchInputStyle} />
            </div>
          </div>
          <div>
            <label style={labelStyle}>Name *</label>
            <input required value={unitForm.name} onChange={(e) => setUnitForm({ ...unitForm, name: e.target.value })} style={touchInputStyle} />
          </div>
          <div>
            <label style={labelStyle}>Parent Ward / Zone</label>
            <select value={unitForm.parentId} onChange={(e) => setUnitForm({ ...unitForm, parentId: e.target.value })} style={touchInputStyle}>
              <option value="">None (Top Level)</option>
              {tree.units.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
            </select>
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', marginTop: '6px', flexWrap: 'wrap' }}>
            <button type="button" onClick={() => setUnitModal(false)} style={touchBtnStyle('secondary')}>Cancel</button>
            <button type="submit" style={touchBtnStyle('primary')}>Save Ward / Zone</button>
          </div>
        </form>
      </ModalDialog>
    </div>
  );
}

export function MbmcUsersPage() {
  const { hasPerm, facilities } = useMbmc();
  const toast = useToast();
  const [users, setUsers] = useState([]);
  const [roles, setRoles] = useState([]);
  const [loading, setLoading] = useState(true);
  const [createOpen, setCreateOpen] = useState(false);
  const [form, setForm] = useState({ username: '', fullName: '', employeeCode: '', phone: '', email: '', password: '', role: 'CHO_SUPERVISOR', facilityId: '' });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [uRes, rRes] = await Promise.all([mbmcApi.listUsers(), mbmcApi.listRoles()]);
      setUsers(uRes);
      setRoles(rRes);
    } catch (e) {
      toast.error(e.message);
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    load();
  }, [load]);

  async function handleCreate(e) {
    e.preventDefault();
    try {
      await mbmcApi.createUser({ ...form, facilityId: form.facilityId ? Number(form.facilityId) : null });
      toast.success('Officer account created');
      setCreateOpen(false);
      setForm({ username: '', fullName: '', employeeCode: '', phone: '', email: '', password: '', role: 'CHO_SUPERVISOR', facilityId: '' });
      load();
    } catch (err) {
      toast.error(err.message);
    }
  }

  async function toggleActive(u) {
    try {
      await mbmcApi.updateUser(u.id, { isActive: !u.isActive, reason: 'Status changed in Officer Accounts' });
      toast.success(`Officer ${u.username} ${u.isActive ? 'deactivated' : 'activated'}`);
      load();
    } catch (err) {
      toast.error(err.message);
    }
  }

  if (loading) return <LoadingBlock />;

  return (
    <div>
      <PageHeader
        title="Officer Accounts"
        subtitle="Manage officer logins, roles, and assigned health centres."
        actions={
          hasPerm('USER_MANAGE') && (
            <button type="button" onClick={() => setCreateOpen(true)} style={touchBtnStyle('primary')}>
              <UserPlus size={15} /> Add Officer
            </button>
          )
        }
      />

      <div style={{ marginBottom: '20px' }}>
        <Panel title="Officer Accounts" subtitle={`${users.length} accounts`} noPadding>
          <DataTable
            columns={[
              { key: 'username', label: 'Login ID', render: (r) => <strong>{r.username}</strong> },
              { key: 'fullName', label: 'Full Name' },
              { key: 'employeeCode', label: 'Staff Code' },
              { key: 'role', label: 'Role', render: (r) => <StatusBadge label={r.role} tone="blue" /> },
              { key: 'facilityName', label: 'Health Centre', render: (r) => r.facilityName || 'All Centres' },
              { key: 'lastLoginAt', label: 'Last Login', render: (r) => fmtDateTime(r.lastLoginAt) },
              { key: 'isActive', label: 'Status', render: (r) => <StatusBadge label={r.isActive ? 'ACTIVE' : 'INACTIVE'} /> },
              {
                key: 'actions',
                label: 'Action',
                render: (r) =>
                  hasPerm('USER_MANAGE') && (
                    <button type="button" onClick={() => toggleActive(r)} style={touchBtnStyle('secondary')}>
                      {r.isActive ? 'Deactivate' : 'Activate'}
                    </button>
                  ),
              },
            ]}
            rows={users}
          />
        </Panel>
      </div>

      <Panel title="Role Access Levels" subtitle="What each officer role can view and manage" noPadding>
        <DataTable
          columns={[
            { key: 'role', label: 'Role', render: (r) => <strong>{r.role}</strong> },
            { key: 'displayName', label: 'Title' },
            { key: 'departmentWideByDefault', label: 'Coverage', render: (r) => (r.departmentWideByDefault ? 'All Centres' : 'Assigned Centre') },
            {
              key: 'permissions',
              label: 'Allowed Actions',
              render: (r) => (
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px' }}>
                  {(r.permissions || []).slice(0, 6).map((p) => (
                    <span key={p} style={{ fontSize: '11px', backgroundColor: '#F1F5F9', padding: '1px 6px', borderRadius: '4px', color: '#334155' }}>
                      {p}
                    </span>
                  ))}
                  {(r.permissions || []).length > 6 && (
                    <span style={{ fontSize: '11px', color: '#64748B', fontWeight: 700 }}>+{r.permissions.length - 6} more</span>
                  )}
                </div>
              ),
            },
          ]}
          rows={roles}
        />
      </Panel>

      <ModalDialog open={createOpen} title="Add Officer Account" onClose={() => setCreateOpen(false)}>
        <form onSubmit={handleCreate} style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '10px' }}>
            <div>
              <label style={labelStyle}>Login ID / Username *</label>
              <input required value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} style={touchInputStyle} />
            </div>
            <div>
              <label style={labelStyle}>Staff Code</label>
              <input value={form.employeeCode} onChange={(e) => setForm({ ...form, employeeCode: e.target.value })} style={touchInputStyle} />
            </div>
          </div>
          <div>
            <label style={labelStyle}>Full Name *</label>
            <input required value={form.fullName} onChange={(e) => setForm({ ...form, fullName: e.target.value })} style={touchInputStyle} />
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '10px' }}>
            <div>
              <label style={labelStyle}>Role *</label>
              <select value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })} style={touchInputStyle}>
                {roles.map((r) => <option key={r.role} value={r.role}>{r.displayName}</option>)}
              </select>
            </div>
            <div>
              <label style={labelStyle}>Health Centre (Optional)</label>
              <select value={form.facilityId} onChange={(e) => setForm({ ...form, facilityId: e.target.value })} style={touchInputStyle}>
                <option value="">All Centres</option>
                {facilities.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
              </select>
            </div>
          </div>
          <div>
            <label style={labelStyle}>Initial Password (min 8 characters) *</label>
            <input type="password" required minLength={8} value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} style={touchInputStyle} />
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', marginTop: '6px', flexWrap: 'wrap' }}>
            <button type="button" onClick={() => setCreateOpen(false)} style={touchBtnStyle('secondary')}>Cancel</button>
            <button type="submit" style={touchBtnStyle('primary')}>
              <ShieldCheck size={15} /> Create Account
            </button>
          </div>
        </form>
      </ModalDialog>
    </div>
  );
}
