import React, { useCallback, useEffect, useState } from 'react';
import { Building2, KeyRound, MapPin, Plus, ShieldCheck, UserPlus } from 'lucide-react';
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

const PERM_GROUP_LABELS = [
  ['OVERVIEW_VIEW', 'Overview'],
  ['ORG_MANAGE', 'Manage Centres'],
  ['ORG_VIEW', 'Centres'],
  ['USER_MANAGE', 'Manage Officers'],
  ['USER_VIEW', 'Officers'],
  ['ASHA_MANAGE', 'Manage ASHAs'],
  ['ASHA_VIEW', 'ASHAs'],
  ['HOUSEHOLD_MANAGE', 'Manage Families'],
  ['HOUSEHOLD_VIEW', 'Families'],
  ['BENEFICIARY_VIEW', 'Patients'],
  ['ASSIGNMENT_VERIFY', 'Confirm Work'],
  ['ASSIGNMENT_CREATE', 'Assign Work'],
  ['ASSIGNMENT_VIEW', 'ASHA Work'],
  ['PROGRAMME_MCH_MANAGE', 'Manage MCH'],
  ['PROGRAMME_MCH_VIEW', 'MCH'],
  ['INCENTIVE_ACCOUNTS_APPROVE', 'Accounts Approve'],
  ['INCENTIVE_APPROVE', 'Approve Incentives'],
  ['INCENTIVE_VIEW', 'Incentives'],
  ['INVENTORY_MANAGE', 'Manage Supplies'],
  ['INVENTORY_VIEW', 'Supplies'],
  ['REPORT_VIEW', 'PDF Reports'],
  ['DOCUMENT_VIEW', 'Documents'],
];

function summarizeRoleAccess(perms = []) {
  const set = new Set(perms);
  const tags = [];
  for (const [perm, label] of PERM_GROUP_LABELS) {
    if (set.has(perm) && !tags.includes(label)) {
      tags.push(label);
    }
    if (tags.length >= 6) break;
  }
  return tags;
}

export function MbmcOrganisationPage() {
  const { hasPerm, refreshShell } = useMbmc();
  const toast = useToast();
  const [tree, setTree] = useState({ units: [], facilities: [], serviceAreas: [] });
  const [loading, setLoading] = useState(true);
  const [orgTab, setOrgTab] = useState('centres'); // 'centres' | 'wards' | 'areas'
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState('');
  const [facModal, setFacModal] = useState(false);
  const [unitModal, setUnitModal] = useState(false);
  const [areaModal, setAreaModal] = useState(false);

  const [facForm, setFacForm] = useState({ facilityType: 'UHC', name: '', code: '', orgUnitId: '', address: '', officerInCharge: '', sourceNote: '' });
  const [unitForm, setUnitForm] = useState({ unitType: 'PRABHAG', name: '', officialCode: '', parentId: '', notes: '' });
  const [areaForm, setAreaForm] = useState({ name: '', facilityId: '', orgUnitId: '', areaType: 'LOCALITY', assignedAshaPhone: '' });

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
    if (!hasPerm('ORG_MANAGE')) return;
    try {
      await mbmcApi.createFacility({ ...facForm, orgUnitId: facForm.orgUnitId ? Number(facForm.orgUnitId) : null });
      toast.success('Centre added');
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
    if (!hasPerm('ORG_MANAGE')) return;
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

  async function handleCreateArea(e) {
    e.preventDefault();
    if (!hasPerm('ORG_MANAGE')) return;
    try {
      await mbmcApi.createServiceArea({
        ...areaForm,
        facilityId: areaForm.facilityId ? Number(areaForm.facilityId) : null,
        orgUnitId: areaForm.orgUnitId ? Number(areaForm.orgUnitId) : null,
      });
      toast.success('Area added');
      setAreaModal(false);
      setAreaForm({ name: '', facilityId: '', orgUnitId: '', areaType: 'LOCALITY', assignedAshaPhone: '' });
      await load();
    } catch (err) {
      toast.error(err.message);
    }
  }

  async function toggleStatus(fac) {
    if (!hasPerm('ORG_MANAGE')) return;
    const next = fac.status === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE';
    try {
      await mbmcApi.toggleFacilityStatus(fac.id, next, `Admin changed status to ${next}`);
      toast.success(`${fac.name} ${next === 'ACTIVE' ? 'activated' : 'deactivated'}`);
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
        title="Centres & Wards"
        subtitle="Municipal health centres, administrative wards, and ASHA beat areas"
        actions={
          hasPerm('ORG_MANAGE') && (
            <>
              {orgTab === 'wards' && (
                <button type="button" onClick={() => setUnitModal(true)} style={touchBtnStyle('primary')}>
                  <Plus size={15} /> Add Ward
                </button>
              )}
              {orgTab === 'areas' && (
                <button
                  type="button"
                  onClick={() => {
                    setAreaForm((prev) => ({ ...prev, facilityId: prev.facilityId || String(tree.facilities?.[0]?.id || '') }));
                    setAreaModal(true);
                  }}
                  style={touchBtnStyle('primary')}
                >
                  <MapPin size={15} /> Add Area
                </button>
              )}
              {orgTab === 'centres' && (
                <button type="button" onClick={() => setFacModal(true)} style={touchBtnStyle('primary')}>
                  <Building2 size={15} /> Add Centre
                </button>
              )}
            </>
          )
        }
      />

      <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginBottom: '16px' }}>
        <button type="button" onClick={() => setOrgTab('centres')} style={touchBtnStyle(orgTab === 'centres' ? 'primary' : 'secondary')}>
          <Building2 size={15} /> Health Centres ({filteredFacs.length})
        </button>
        <button type="button" onClick={() => setOrgTab('wards')} style={touchBtnStyle(orgTab === 'wards' ? 'primary' : 'secondary')}>
          <ShieldCheck size={15} /> Wards &amp; Zones ({tree.units.length})
        </button>
        <button type="button" onClick={() => setOrgTab('areas')} style={touchBtnStyle(orgTab === 'areas' ? 'primary' : 'secondary')}>
          <MapPin size={15} /> Local Areas ({tree.serviceAreas.length})
        </button>
      </div>

      {orgTab === 'wards' && (
        <Panel title="Wards & Zones" subtitle={`${tree.units.length} municipal units`} noPadding>
          <DataTable
            columns={[
              {
                key: 'unitType',
                label: 'Type',
                render: (r) => <StatusBadge label={UNIT_TYPE_LABELS[r.unitType] || r.unitType} tone="slate" />,
              },
              { key: 'name', label: 'Name', render: (r) => <strong>{r.name}</strong> },
              { key: 'officialCode', label: 'Code' },
              { key: 'isActive', label: 'Status', render: (r) => <StatusBadge label={r.isActive ? 'ACTIVE' : 'INACTIVE'} /> },
            ]}
            rows={tree.units}
          />
        </Panel>
      )}

      {orgTab === 'areas' && (
        <Panel title="Local Areas" subtitle={`${tree.serviceAreas.length} service beats`} noPadding>
          <DataTable
            columns={[
              { key: 'name', label: 'Area', render: (r) => <strong>{r.name}</strong> },
              { key: 'areaType', label: 'Type', render: (r) => <StatusBadge label={r.areaType} tone="teal" /> },
              { key: 'assignedAshaPhone', label: 'Assigned ASHA' },
              { key: 'status', label: 'Status', render: (r) => <StatusBadge label={r.status} /> },
            ]}
            rows={tree.serviceAreas}
          />
        </Panel>
      )}

      {orgTab === 'centres' && (
        <Panel
          title="Health Centres"
          subtitle={`${filteredFacs.length} centres`}
          right={
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', alignItems: 'center', width: '100%', maxWidth: '380px' }}>
              <input
                type="search"
                placeholder="Search centre or code..."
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
                label: 'Health Centre',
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
              ...(hasPerm('ORG_MANAGE')
                ? [
                    {
                      key: 'actions',
                      label: 'Action',
                      render: (r) => (
                        <button type="button" onClick={() => toggleStatus(r)} style={touchBtnStyle('secondary')}>
                          {r.status === 'ACTIVE' ? 'Deactivate' : 'Activate'}
                        </button>
                      ),
                    },
                  ]
                : []),
            ]}
            rows={filteredFacs}
          />
        </Panel>
      )}

      <ModalDialog open={facModal} title="Add Health Centre" onClose={() => setFacModal(false)}>
        <form onSubmit={handleCreateFacility} style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '10px' }}>
            <div>
              <label style={labelStyle}>Centre Type *</label>
              <select value={facForm.facilityType} onChange={(e) => setFacForm({ ...facForm, facilityType: e.target.value })} style={touchInputStyle}>
                <option value="UHC">Urban Health Centre (UHC)</option>
                <option value="UHWC">Wellness Clinic (UHWC)</option>
                <option value="SUB_CENTRE">Sub-Centre</option>
                <option value="HOSPITAL">Hospital</option>
              </select>
            </div>
            <div>
              <label style={labelStyle}>Centre Code</label>
              <input value={facForm.code} onChange={(e) => setFacForm({ ...facForm, code: e.target.value })} placeholder="e.g. MBMC-UHC-012" style={touchInputStyle} />
            </div>
          </div>
          <div>
            <label style={labelStyle}>Centre Name *</label>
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
            <label style={labelStyle}>Medical Officer</label>
            <input value={facForm.officerInCharge} onChange={(e) => setFacForm({ ...facForm, officerInCharge: e.target.value })} style={touchInputStyle} />
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', marginTop: '6px', flexWrap: 'wrap' }}>
            <button type="button" onClick={() => setFacModal(false)} style={touchBtnStyle('secondary')}>Cancel</button>
            <button type="submit" style={touchBtnStyle('primary')}>Save Centre</button>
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
              <option value="">Top Level</option>
              {tree.units.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
            </select>
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', marginTop: '6px', flexWrap: 'wrap' }}>
            <button type="button" onClick={() => setUnitModal(false)} style={touchBtnStyle('secondary')}>Cancel</button>
            <button type="submit" style={touchBtnStyle('primary')}>Save Ward</button>
          </div>
        </form>
      </ModalDialog>

      <ModalDialog open={areaModal} title="Add Local Area" onClose={() => setAreaModal(false)}>
        <form onSubmit={handleCreateArea} style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
          <div>
            <label style={labelStyle}>Area Name *</label>
            <input required value={areaForm.name} onChange={(e) => setAreaForm({ ...areaForm, name: e.target.value })} placeholder="e.g. Navghar East" style={touchInputStyle} />
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: '10px' }}>
            <div>
              <label style={labelStyle}>Health Centre *</label>
              <select required value={areaForm.facilityId} onChange={(e) => setAreaForm({ ...areaForm, facilityId: e.target.value })} style={touchInputStyle}>
                <option value="">Select Centre</option>
                {(tree.facilities || []).map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
              </select>
            </div>
            <div>
              <label style={labelStyle}>Area Type</label>
              <select value={areaForm.areaType} onChange={(e) => setAreaForm({ ...areaForm, areaType: e.target.value })} style={touchInputStyle}>
                <option value="LOCALITY">Locality</option>
                <option value="BASTI">Basti</option>
                <option value="BUILDING_CLUSTER">Buildings</option>
                <option value="WARD_SECTOR">Sector</option>
              </select>
            </div>
          </div>
          <div>
            <label style={labelStyle}>Assigned ASHA Phone (Optional)</label>
            <input value={areaForm.assignedAshaPhone} onChange={(e) => setAreaForm({ ...areaForm, assignedAshaPhone: e.target.value })} placeholder="10-digit phone" style={touchInputStyle} />
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', marginTop: '6px', flexWrap: 'wrap' }}>
            <button type="button" onClick={() => setAreaModal(false)} style={touchBtnStyle('secondary')}>Cancel</button>
            <button type="submit" style={touchBtnStyle('primary')}>Save Area</button>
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
  const [pwTarget, setPwTarget] = useState(null);
  const [newPassword, setNewPassword] = useState('');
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
    if (!hasPerm('USER_MANAGE')) return;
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
    if (!hasPerm('USER_MANAGE')) return;
    try {
      await mbmcApi.updateUser(u.id, { isActive: !u.isActive, reason: 'Status changed' });
      toast.success(`${u.username} ${u.isActive ? 'deactivated' : 'activated'}`);
      load();
    } catch (err) {
      toast.error(err.message);
    }
  }

  async function submitResetPassword(e) {
    e.preventDefault();
    if (!hasPerm('USER_MANAGE') || !pwTarget || newPassword.length < 8) return;
    try {
      await mbmcApi.updateUser(pwTarget.id, { newPassword, reason: 'Password reset' });
      toast.success(`Password updated for ${pwTarget.username}`);
      setPwTarget(null);
      setNewPassword('');
    } catch (err) {
      toast.error(err.message);
    }
  }

  if (loading) return <LoadingBlock />;

  return (
    <div>
      <PageHeader
        title="Officers"
        subtitle="Officer accounts & centre access"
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
              { key: 'fullName', label: 'Name' },
              { key: 'employeeCode', label: 'Staff Code' },
              { key: 'role', label: 'Role', render: (r) => <StatusBadge label={r.role} tone="blue" /> },
              { key: 'facilityName', label: 'Health Centre', render: (r) => r.facilityName || 'All Centres' },
              { key: 'lastLoginAt', label: 'Last Login', render: (r) => fmtDateTime(r.lastLoginAt) },
              { key: 'isActive', label: 'Status', render: (r) => <StatusBadge label={r.isActive ? 'ACTIVE' : 'INACTIVE'} /> },
              ...(hasPerm('USER_MANAGE')
                ? [
                    {
                      key: 'actions',
                      label: 'Action',
                      render: (r) => (
                        <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                          <button type="button" onClick={() => toggleActive(r)} style={touchBtnStyle('secondary')}>
                            {r.isActive ? 'Deactivate' : 'Activate'}
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setPwTarget(r);
                              setNewPassword('');
                            }}
                            style={touchBtnStyle('secondary')}
                          >
                            <KeyRound size={13} /> Reset Password
                          </button>
                        </div>
                      ),
                    },
                  ]
                : []),
            ]}
            rows={users}
          />
        </Panel>
      </div>

      <Panel title="Role Access" subtitle={`${roles.length} officer roles`} noPadding>
        <DataTable
          columns={[
            { key: 'displayName', label: 'Role', render: (r) => <strong>{r.displayName}</strong> },
            { key: 'departmentWideByDefault', label: 'Coverage', render: (r) => (r.departmentWideByDefault ? 'All Centres' : 'Assigned Centre') },
            {
              key: 'permissions',
              label: 'Key Access',
              render: (r) => {
                const summary = summarizeRoleAccess(r.permissions);
                return (
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px' }}>
                    {summary.map((label) => (
                      <span key={label} style={{ fontSize: '11px', backgroundColor: '#F1F5F9', padding: '2px 7px', borderRadius: '4px', color: '#334155', fontWeight: 600 }}>
                        {label}
                      </span>
                    ))}
                    <span style={{ fontSize: '11px', color: '#64748B', fontWeight: 700 }}>
                      ({(r.permissions || []).length})
                    </span>
                  </div>
                );
              },
            },
          ]}
          rows={roles}
        />
      </Panel>

      <ModalDialog open={createOpen} title="Add Officer Account" onClose={() => setCreateOpen(false)}>
        <form onSubmit={handleCreate} style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '10px' }}>
            <div>
              <label style={labelStyle}>Login ID *</label>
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
              <label style={labelStyle}>Health Centre</label>
              <select value={form.facilityId} onChange={(e) => setForm({ ...form, facilityId: e.target.value })} style={touchInputStyle}>
                <option value="">All Centres</option>
                {facilities.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
              </select>
            </div>
          </div>
          <div>
            <label style={labelStyle}>Password (min 8 chars) *</label>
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

      <ModalDialog open={Boolean(pwTarget)} title={`Reset Password · ${pwTarget?.username || ''}`} onClose={() => setPwTarget(null)}>
        <form onSubmit={submitResetPassword} style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
          <div>
            <label style={labelStyle}>New Password (min 8 chars) *</label>
            <input
              type="password"
              required
              minLength={8}
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              style={touchInputStyle}
            />
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', flexWrap: 'wrap' }}>
            <button type="button" onClick={() => setPwTarget(null)} style={touchBtnStyle('secondary')}>Cancel</button>
            <button type="submit" style={touchBtnStyle('primary')}>Save Password</button>
          </div>
        </form>
      </ModalDialog>
    </div>
  );
}
