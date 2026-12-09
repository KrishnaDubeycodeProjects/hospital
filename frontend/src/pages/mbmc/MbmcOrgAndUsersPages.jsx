import React, { useCallback, useEffect, useState } from 'react';
import { Building2, Plus, ShieldCheck, UserPlus } from 'lucide-react';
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
  fmtDateTime,
  inputStyle,
  labelStyle,
  mbmcBtnStyle,
  useMbmc,
} from './mbmcUi';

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

  useEffect(() => { load(); }, [load]);

  async function handleCreateFacility(e) {
    e.preventDefault();
    try {
      await mbmcApi.createFacility({ ...facForm, orgUnitId: facForm.orgUnitId ? Number(facForm.orgUnitId) : null });
      toast.success('Facility created');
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
      toast.success('Organisation unit created');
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
      toast.success(`${fac.name} marked ${next}`);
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
        title="Organisation & Facility Registry"
        subtitle="Configurable MBMC administrative hierarchy: Corporation → Department → Prabhag Samiti → Facility (UHC/UHWC/Sub-centre/Hospital) → Service Areas."
        actions={
          hasPerm('ORG_MANAGE') && (
            <>
              <button type="button" onClick={() => setUnitModal(true)} style={mbmcBtnStyle('secondary')}>
                <Plus size={14} /> Add Prabhag / Division
              </button>
              <button type="button" onClick={() => setFacModal(true)} style={mbmcBtnStyle('primary')}>
                <Building2 size={14} /> Add Health Facility
              </button>
            </>
          )
        }
      />

      <NoticeBanner tone="warning" title="Official Master Confirmation">
        Public MBMC directories list 10 health centres on one page and 11 UHC entries + 11 UHWCs in the directory. Reconcile exact active facility codes and Prabhag Samiti boundaries with MBMC before go-live.
      </NoticeBanner>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: '16px', marginBottom: '20px' }}>
        <Panel title="Administrative Hierarchy Units" subtitle={`${tree.units.length} configured units`} noPadding>
          <DataTable
            columns={[
              { key: 'unitType', label: 'Level', render: (r) => <StatusBadge label={r.unitType} tone="slate" /> },
              { key: 'name', label: 'Unit Name', render: (r) => <strong>{r.name}</strong> },
              { key: 'officialCode', label: 'Code' },
              { key: 'isActive', label: 'Status', render: (r) => <StatusBadge label={r.isActive ? 'ACTIVE' : 'INACTIVE'} /> },
            ]}
            rows={tree.units}
          />
        </Panel>

        <Panel title="Approved Service Areas / Catchments" subtitle={`${tree.serviceAreas.length} local areas`} noPadding>
          <DataTable
            columns={[
              { key: 'name', label: 'Area / Locality', render: (r) => <strong>{r.name}</strong> },
              { key: 'areaType', label: 'Type', render: (r) => <StatusBadge label={r.areaType} tone="teal" /> },
              { key: 'assignedAshaPhone', label: 'Assigned ASHA' },
              { key: 'status', label: 'Status', render: (r) => <StatusBadge label={r.status} /> },
            ]}
            rows={tree.serviceAreas}
          />
        </Panel>
      </div>

      <Panel
        title="Health Facilities Directory"
        subtitle="Filterable UHC, UHWC, Sub-centre, and Municipal Hospital master"
        right={
          <>
            <input
              type="search"
              placeholder="Search facility name or code..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              style={{ ...inputStyle, width: '210px' }}
            />
            <select value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)} style={{ ...inputStyle, width: '140px' }}>
              <option value="">All Types</option>
              <option value="UHC">UHC</option>
              <option value="UHWC">UHWC</option>
              <option value="SUB_CENTRE">Sub-Centre</option>
              <option value="HOSPITAL">Hospital</option>
            </select>
          </>
        }
        noPadding
      >
        <DataTable
          columns={[
            { key: 'code', label: 'Code' },
            {
              key: 'name',
              label: 'Facility Name',
              render: (r) => (
                <div>
                  <strong>{r.name}</strong>
                  {r.sourceNote && <div style={{ fontSize: '11.5px', color: '#64748B' }}>{r.sourceNote}</div>}
                </div>
              ),
            },
            { key: 'facilityType', label: 'Type', render: (r) => <StatusBadge label={r.facilityType} tone="blue" /> },
            { key: 'officerInCharge', label: 'Officer In Charge' },
            { key: 'ashaCount', label: 'ASHAs', align: 'right' },
            { key: 'status', label: 'Status', render: (r) => <StatusBadge label={r.status} /> },
            {
              key: 'actions',
              label: 'Actions',
              render: (r) =>
                hasPerm('ORG_MANAGE') && (
                  <button type="button" onClick={() => toggleStatus(r)} style={mbmcBtnStyle('secondary')}>
                    {r.status === 'ACTIVE' ? 'Deactivate' : 'Activate'}
                  </button>
                ),
            },
          ]}
          rows={filteredFacs}
        />
      </Panel>

      <ModalDialog open={facModal} title="Add Health Facility" onClose={() => setFacModal(false)}>
        <form onSubmit={handleCreateFacility} style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
          <div>
            <label style={labelStyle}>Facility Type *</label>
            <select value={facForm.facilityType} onChange={(e) => setFacForm({ ...facForm, facilityType: e.target.value })} style={inputStyle}>
              <option value="UHC">Urban Health Centre (UHC)</option>
              <option value="UHWC">Urban Health &amp; Wellness Centre (UHWC)</option>
              <option value="SUB_CENTRE">Health Sub-Centre</option>
              <option value="HOSPITAL">Municipal Hospital</option>
            </select>
          </div>
          <div>
            <label style={labelStyle}>Facility Name *</label>
            <input required value={facForm.name} onChange={(e) => setFacForm({ ...facForm, name: e.target.value })} style={inputStyle} />
          </div>
          <div>
            <label style={labelStyle}>Official Code</label>
            <input value={facForm.code} onChange={(e) => setFacForm({ ...facForm, code: e.target.value })} placeholder="e.g. MBMC-UHC-012" style={inputStyle} />
          </div>
          <div>
            <label style={labelStyle}>Prabhag / Administrative Division</label>
            <select value={facForm.orgUnitId} onChange={(e) => setFacForm({ ...facForm, orgUnitId: e.target.value })} style={inputStyle}>
              <option value="">Select division</option>
              {tree.units.map((u) => <option key={u.id} value={u.id}>{u.name} ({u.unitType})</option>)}
            </select>
          </div>
          <div>
            <label style={labelStyle}>Address</label>
            <input value={facForm.address} onChange={(e) => setFacForm({ ...facForm, address: e.target.value })} style={inputStyle} />
          </div>
          <div>
            <label style={labelStyle}>Officer In Charge</label>
            <input value={facForm.officerInCharge} onChange={(e) => setFacForm({ ...facForm, officerInCharge: e.target.value })} style={inputStyle} />
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', marginTop: '6px' }}>
            <button type="button" onClick={() => setFacModal(false)} style={mbmcBtnStyle('secondary')}>Cancel</button>
            <button type="submit" style={mbmcBtnStyle('primary')}>Save Facility</button>
          </div>
        </form>
      </ModalDialog>

      <ModalDialog open={unitModal} title="Add Prabhag / Administrative Unit" onClose={() => setUnitModal(false)}>
        <form onSubmit={handleCreateUnit} style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
          <div>
            <label style={labelStyle}>Unit Level *</label>
            <select value={unitForm.unitType} onChange={(e) => setUnitForm({ ...unitForm, unitType: e.target.value })} style={inputStyle}>
              <option value="PRABHAG">Prabhag Samiti</option>
              <option value="WARD">Administrative Ward</option>
              <option value="ZONE">Zone</option>
            </select>
          </div>
          <div>
            <label style={labelStyle}>Name *</label>
            <input required value={unitForm.name} onChange={(e) => setUnitForm({ ...unitForm, name: e.target.value })} style={inputStyle} />
          </div>
          <div>
            <label style={labelStyle}>Official Code</label>
            <input value={unitForm.officialCode} onChange={(e) => setUnitForm({ ...unitForm, officialCode: e.target.value })} style={inputStyle} />
          </div>
          <div>
            <label style={labelStyle}>Parent Unit</label>
            <select value={unitForm.parentId} onChange={(e) => setUnitForm({ ...unitForm, parentId: e.target.value })} style={inputStyle}>
              <option value="">Root / None</option>
              {tree.units.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
            </select>
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', marginTop: '6px' }}>
            <button type="button" onClick={() => setUnitModal(false)} style={mbmcBtnStyle('secondary')}>Cancel</button>
            <button type="submit" style={mbmcBtnStyle('primary')}>Save Unit</button>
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

  useEffect(() => { load(); }, [load]);

  async function handleCreate(e) {
    e.preventDefault();
    try {
      await mbmcApi.createUser({ ...form, facilityId: form.facilityId ? Number(form.facilityId) : null });
      toast.success('Staff user provisioned');
      setCreateOpen(false);
      setForm({ username: '', fullName: '', employeeCode: '', phone: '', email: '', password: '', role: 'CHO_SUPERVISOR', facilityId: '' });
      load();
    } catch (err) {
      toast.error(err.message);
    }
  }

  async function toggleActive(u) {
    try {
      await mbmcApi.updateUser(u.id, { isActive: !u.isActive, reason: 'Status changed via User Management' });
      toast.success(`User ${u.username} ${u.isActive ? 'deactivated' : 'activated'}`);
      load();
    } catch (err) {
      toast.error(err.message);
    }
  }

  if (loading) return <LoadingBlock />;

  return (
    <div>
      <PageHeader
        title="User & Role Management"
        subtitle="Server-enforced RBAC with facility/geographic scoping. No shared accounts."
        actions={
          hasPerm('USER_MANAGE') && (
            <button type="button" onClick={() => setCreateOpen(true)} style={mbmcBtnStyle('primary')}>
              <UserPlus size={14} /> Provision Staff Account
            </button>
          )
        }
      />

      <div style={{ marginBottom: '20px' }}>
        <Panel title="MBMC Staff Accounts" subtitle={`${users.length} accounts`} noPadding>
          <DataTable
            columns={[
              { key: 'username', label: 'Username', render: (r) => <strong>{r.username}</strong> },
              { key: 'fullName', label: 'Full Name' },
              { key: 'employeeCode', label: 'Emp Code' },
              { key: 'role', label: 'Role', render: (r) => <StatusBadge label={r.role} tone="blue" /> },
              { key: 'facilityName', label: 'Facility Scope', render: (r) => r.facilityName || 'Department-Wide' },
              { key: 'lastLoginAt', label: 'Last Login', render: (r) => fmtDateTime(r.lastLoginAt) },
              { key: 'isActive', label: 'Status', render: (r) => <StatusBadge label={r.isActive ? 'ACTIVE' : 'INACTIVE'} /> },
              {
                key: 'actions',
                label: 'Action',
                render: (r) =>
                  hasPerm('USER_MANAGE') && (
                    <button type="button" onClick={() => toggleActive(r)} style={mbmcBtnStyle('secondary')}>
                      {r.isActive ? 'Deactivate' : 'Activate'}
                    </button>
                  ),
              },
            ]}
            rows={users}
          />
        </Panel>
      </div>

      <Panel title="Role Permission Matrix (Server-Enforced)" subtitle="Roles determine allowed actions; facility/sector scope constrains accessible records" noPadding>
        <DataTable
          columns={[
            { key: 'role', label: 'Role ID', render: (r) => <strong>{r.role}</strong> },
            { key: 'displayName', label: 'Title' },
            { key: 'departmentWideByDefault', label: 'Default Scope', render: (r) => (r.departmentWideByDefault ? 'Department-Wide' : 'Facility / Sector') },
            {
              key: 'permissions',
              label: 'Permissions',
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

      <ModalDialog open={createOpen} title="Provision MBMC Staff User" onClose={() => setCreateOpen(false)}>
        <form onSubmit={handleCreate} style={{ display: 'flex', flexDirection: 'column', gap: '11px' }}>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
            <div>
              <label style={labelStyle}>Username *</label>
              <input required value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} style={inputStyle} />
            </div>
            <div>
              <label style={labelStyle}>Employee Code</label>
              <input value={form.employeeCode} onChange={(e) => setForm({ ...form, employeeCode: e.target.value })} style={inputStyle} />
            </div>
          </div>
          <div>
            <label style={labelStyle}>Full Name *</label>
            <input required value={form.fullName} onChange={(e) => setForm({ ...form, fullName: e.target.value })} style={inputStyle} />
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
            <div>
              <label style={labelStyle}>Role *</label>
              <select value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })} style={inputStyle}>
                {roles.map((r) => <option key={r.role} value={r.role}>{r.displayName}</option>)}
              </select>
            </div>
            <div>
              <label style={labelStyle}>Facility Scope (Optional)</label>
              <select value={form.facilityId} onChange={(e) => setForm({ ...form, facilityId: e.target.value })} style={inputStyle}>
                <option value="">Department-Wide</option>
                {facilities.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
              </select>
            </div>
          </div>
          <div>
            <label style={labelStyle}>Initial Password (min 8 characters) *</label>
            <input type="password" required minLength={8} value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} style={inputStyle} />
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', marginTop: '6px' }}>
            <button type="button" onClick={() => setCreateOpen(false)} style={mbmcBtnStyle('secondary')}>Cancel</button>
            <button type="submit" style={mbmcBtnStyle('primary')}>
              <ShieldCheck size={14} /> Create User
            </button>
          </div>
        </form>
      </ModalDialog>
    </div>
  );
}
