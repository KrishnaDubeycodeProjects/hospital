import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { NavLink, Navigate, Outlet, useLocation, useNavigate } from 'react-router-dom';
import {
  Activity,
  Award,
  Baby,
  BarChart3,
  Bell,
  Building2,
  ClipboardList,
  FileCheck2,
  FileText,
  HeartPulse,
  Home,
  LayoutDashboard,
  LogOut,
  Menu,
  Package,
  Search,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Syringe,
  Tent,
  UserCheck,
  Users,
  Bug,
  X,
} from 'lucide-react';
import { clearMbmcSession, getMbmcToken, mbmcApi } from '../../api/mbmcClient';
import { LoadingBlock, MbmcContext, NoticeBanner } from './mbmcUi';

const NAV_GROUPS = [
  {
    heading: 'Overview & People',
    items: [
      { to: '/mbmc', end: true, label: 'Overview', icon: LayoutDashboard, perm: 'OVERVIEW_VIEW' },
      { to: '/mbmc/ashas', label: 'ASHA Workers', icon: UserCheck, perm: 'ASHA_VIEW' },
      { to: '/mbmc/organisation', label: 'Areas & Facilities', icon: Building2, perm: 'ORG_VIEW' },
      { to: '/mbmc/households', label: 'Families & Houses', icon: Home, perm: 'HOUSEHOLD_VIEW' },
      { to: '/mbmc/beneficiaries', label: 'Beneficiaries', icon: Users, perm: 'BENEFICIARY_VIEW' },
    ],
  },
  {
    heading: 'Activities & Documents',
    items: [
      { to: '/mbmc/assignments', label: 'Healthcare Activities', icon: ClipboardList, perm: 'ASSIGNMENT_VIEW' },
      { to: '/mbmc/programmes/outreach', label: 'Meetings & Camps', icon: Tent, perm: 'OVERVIEW_VIEW' },
      { to: '/mbmc/visits', label: 'Sync & Field Issues', icon: Activity, perm: 'VISIT_MONITOR_VIEW' },
      { to: '/mbmc/documents', label: 'Documents', icon: FileText, perm: 'DOCUMENT_VIEW' },
    ],
  },
  {
    heading: 'Health Programmes',
    items: [
      { to: '/mbmc/programmes/mch', label: 'Maternal & Child Care', icon: Baby, perm: 'PROGRAMME_MCH_VIEW' },
      { to: '/mbmc/programmes/immunisation', label: 'Immunisation', icon: Syringe, perm: 'PROGRAMME_IMMUNIZATION_VIEW' },
      { to: '/mbmc/programmes/ncd', label: 'Chronic Care (NCD)', icon: HeartPulse, perm: 'PROGRAMME_NCD_VIEW' },
      { to: '/mbmc/programmes/tb', label: 'TB & Referrals', icon: ShieldAlert, perm: 'PROGRAMME_TB_VIEW' },
      { to: '/mbmc/programmes/vector', label: 'Vector Surveillance', icon: Bug, perm: 'PROGRAMME_VECTOR_VIEW' },
    ],
  },
  {
    heading: 'Administration & Settings',
    items: [
      { to: '/mbmc/reports', label: 'Reports', icon: BarChart3, perm: 'REPORT_VIEW' },
      { to: '/mbmc/incentives', label: 'Incentive Approvals', icon: Award, perm: 'INCENTIVE_VIEW' },
      { to: '/mbmc/inventory', label: 'Supplies & Kits', icon: Package, perm: 'INVENTORY_VIEW' },
      { to: '/mbmc/users', label: 'Staff & Roles', icon: ShieldCheck, perm: 'USER_VIEW' },
      { to: '/mbmc/audit', label: 'Review & Audit Log', icon: FileCheck2, perm: 'AUDIT_VIEW' },
      { to: '/mbmc/settings', label: 'Settings', icon: Settings, perm: 'SETTINGS_VIEW' },
    ],
  },
];

export default function MbmcShell() {
  const navigate = useNavigate();
  const location = useLocation();
  const token = getMbmcToken();

  const [user, setUser] = useState(null);
  const [facilities, setFacilities] = useState([]);
  const [selectedFacilityId, setSelectedFacilityId] = useState('');
  const [globalSearch, setGlobalSearch] = useState('');
  const [alerts, setAlerts] = useState([]);
  const [alertsOpen, setAlertsOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [loading, setLoading] = useState(true);
  const [authError, setAuthError] = useState('');

  const loadSession = useCallback(async () => {
    if (!token) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setAuthError('');
    try {
      const meRes = await mbmcApi.me();
      const u = meRes.user;
      setUser(u);
      if (u?.facilityId) {
        setSelectedFacilityId(String(u.facilityId));
      }
      const [orgRes, ovRes] = await Promise.allSettled([
        mbmcApi.orgTree(),
        mbmcApi.overview(u?.facilityId || undefined),
      ]);
      if (orgRes.status === 'fulfilled') {
        setFacilities(orgRes.value.facilities || []);
      }
      if (ovRes.status === 'fulfilled') {
        setAlerts(ovRes.value.actionQueue || []);
      }
    } catch (err) {
      setAuthError(err.message || 'Unable to verify MBMC session.');
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    loadSession();
  }, [loadSession]);

  const permissions = useMemo(() => new Set(user?.permissions || []), [user]);
  const hasPerm = useCallback((perm) => !perm || permissions.has(perm), [permissions]);

  const activeNavItem = useMemo(() => {
    for (const g of NAV_GROUPS) {
      for (const item of g.items) {
        if (item.end ? location.pathname === item.to : location.pathname.startsWith(item.to)) {
          return item;
        }
      }
    }
    return { label: 'Overview' };
  }, [location.pathname]);

  if (!token) {
    return <Navigate to={`/mbmc/login?redirect=${encodeURIComponent(location.pathname)}`} replace />;
  }

  if (loading) {
    return (
      <div style={{ minHeight: '100vh', backgroundColor: '#F8FAFC', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        <LoadingBlock text="Loading MBMC Public Health Administration Panel..." />
      </div>
    );
  }

  if (authError || !user) {
    return (
      <div style={{ minHeight: '100vh', backgroundColor: '#F8FAFC', padding: '40px 20px', maxWidth: '520px', margin: '0 auto' }}>
        <NoticeBanner tone="error" title="Session Unavailable">
          {authError || 'Could not load your MBMC administrative profile.'}
        </NoticeBanner>
        <button
          type="button"
          onClick={() => {
            clearMbmcSession();
            navigate('/mbmc/login');
          }}
          style={{ backgroundColor: '#0F766E', color: '#FFF', border: 'none', borderRadius: '8px', padding: '10px 16px', fontWeight: 700, cursor: 'pointer' }}
        >
          Return to MBMC Sign In
        </button>
      </div>
    );
  }

  function handleLogout() {
    clearMbmcSession();
    navigate('/mbmc/login');
  }

  function handleSearchSubmit(e) {
    e.preventDefault();
    if (!globalSearch.trim()) return;
    const q = encodeURIComponent(globalSearch.trim());
    if (hasPerm('BENEFICIARY_VIEW')) navigate(`/mbmc/beneficiaries?q=${q}`);
    else if (hasPerm('HOUSEHOLD_VIEW')) navigate(`/mbmc/households?q=${q}`);
    else if (hasPerm('ASHA_VIEW')) navigate(`/mbmc/ashas?q=${q}`);
  }

  const effectiveFacilityId = user.departmentWide
    ? (selectedFacilityId ? Number(selectedFacilityId) : null)
    : user.facilityId || null;

  const ctxValue = {
    user,
    facilities,
    selectedFacilityId: effectiveFacilityId,
    setSelectedFacilityId,
    hasPerm,
    refreshShell: loadSession,
  };

  return (
    <MbmcContext.Provider value={ctxValue}>
      <div style={{ display: 'flex', minHeight: '100vh', backgroundColor: '#F8FAFC', color: '#0F172A' }}>
        {/* Mobile Backdrop */}
        {menuOpen && (
          <div
            onClick={() => setMenuOpen(false)}
            style={{ position: 'fixed', inset: 0, backgroundColor: 'rgba(15, 23, 42, 0.45)', zIndex: 45 }}
          />
        )}

        {/* Left Sidebar Navigation */}
        <aside
          className={`mbmc-sidebar ${menuOpen ? 'open' : ''}`}
          style={{
            width: '268px',
            flexShrink: 0,
            backgroundColor: '#0F172A',
            color: '#E2E8F0',
            display: 'flex',
            flexDirection: 'column',
            borderRight: '1px solid #1E293B',
          }}
        >
          <div style={{ padding: '16px 18px', borderBottom: '1px solid #1E293B', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
              <div style={{ width: '34px', height: '34px', borderRadius: '8px', backgroundColor: '#0F766E', display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 800, color: '#FFF', fontSize: '13px' }}>
                MB
              </div>
              <div>
                <div style={{ fontWeight: 800, fontSize: '14px', color: '#FFFFFF', lineHeight: 1.2 }}>
                  MBMC Health Admin
                </div>
                <div style={{ fontSize: '11px', color: '#94A3B8' }}>ASHA Programme Command</div>
              </div>
            </div>
            <button
              type="button"
              className="mbmc-mobile-only"
              onClick={() => setMenuOpen(false)}
              aria-label="Close navigation"
              style={{ background: 'none', border: 'none', color: '#94A3B8', cursor: 'pointer' }}
            >
              <X size={18} />
            </button>
          </div>

          <nav aria-label="MBMC Modules" style={{ flex: 1, overflowY: 'auto', padding: '12px 10px' }}>
            {NAV_GROUPS.map((group) => {
              const visibleItems = group.items.filter((it) => hasPerm(it.perm));
              if (visibleItems.length === 0) return null;
              return (
                <div key={group.heading} style={{ marginBottom: '14px' }}>
                  <div style={{ fontSize: '10.5px', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.06em', color: '#64748B', padding: '4px 10px 6px' }}>
                    {group.heading}
                  </div>
                  {visibleItems.map((item) => {
                    const Icon = item.icon;
                    return (
                      <NavLink
                        key={item.to}
                        to={item.to}
                        end={item.end}
                        onClick={() => setMenuOpen(false)}
                        style={({ isActive }) => ({
                          display: 'flex',
                          alignItems: 'center',
                          gap: '10px',
                          padding: '8px 10px',
                          borderRadius: '7px',
                          textDecoration: 'none',
                          fontSize: '13px',
                          fontWeight: isActive ? 700 : 500,
                          color: isActive ? '#FFFFFF' : '#CBD5E1',
                          backgroundColor: isActive ? '#0F766E' : 'transparent',
                          marginBottom: '2px',
                        })}
                      >
                        <Icon size={16} />
                        <span>{item.label}</span>
                      </NavLink>
                    );
                  })}
                </div>
              );
            })}
          </nav>

          <div style={{ padding: '12px 14px', borderTop: '1px solid #1E293B', fontSize: '11.5px', color: '#94A3B8' }}>
            <div style={{ fontWeight: 700, color: '#F8FAFC' }}>{user.fullName}</div>
            <div style={{ marginTop: '2px' }}>{user.roleLabel}</div>
            <button
              type="button"
              onClick={handleLogout}
              style={{
                marginTop: '10px',
                width: '100%',
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '6px',
                backgroundColor: '#1E293B',
                color: '#F8FAFC',
                border: '1px solid #334155',
                borderRadius: '6px',
                padding: '7px 10px',
                fontSize: '12px',
                fontWeight: 600,
                cursor: 'pointer',
              }}
            >
              <LogOut size={14} />
              <span>Sign Out</span>
            </button>
          </div>
        </aside>

        {/* Main Workspace */}
        <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column' }}>
          {/* Top Navigation Bar */}
          <header
            style={{
              backgroundColor: '#FFFFFF',
              borderBottom: '1px solid #E2E8F0',
              padding: '10px 20px',
              display: 'flex',
              flexWrap: 'wrap',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '12px',
              position: 'sticky',
              top: 0,
              zIndex: 35,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
              <button
                type="button"
                className="mbmc-mobile-only"
                onClick={() => setMenuOpen(true)}
                aria-label="Open menu"
                style={{ background: '#F8FAFC', border: '1px solid #CBD5E1', borderRadius: '6px', padding: '6px', cursor: 'pointer' }}
              >
                <Menu size={18} />
              </button>
              <div>
                <div style={{ fontSize: '11.5px', color: '#64748B', fontWeight: 600 }}>
                  MBMC Public Health / {activeNavItem.label}
                </div>
                <div style={{ fontSize: '14px', fontWeight: 700, color: '#0F172A' }}>
                  {user.departmentWide ? 'Department-Wide Scope' : `Scoped Facility${user.facilityId ? ` #${user.facilityId}` : ''}`}
                </div>
              </div>
            </div>

            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '10px' }}>
              {/* Scope Selector */}
              <select
                aria-label="Administrative facility scope"
                value={selectedFacilityId}
                disabled={!user.departmentWide}
                onChange={(e) => setSelectedFacilityId(e.target.value)}
                style={{
                  padding: '6px 10px',
                  fontSize: '12.5px',
                  borderRadius: '7px',
                  border: '1px solid #CBD5E1',
                  backgroundColor: user.departmentWide ? '#FFFFFF' : '#F1F5F9',
                  color: '#0F172A',
                  fontWeight: 600,
                }}
              >
                {user.departmentWide && <option value="">All MBMC Facilities</option>}
                {facilities.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.name} ({f.facilityType})
                  </option>
                ))}
              </select>

              {/* Global Search */}
              <form onSubmit={handleSearchSubmit} style={{ position: 'relative' }}>
                <Search size={14} color="#64748B" style={{ position: 'absolute', left: '10px', top: '50%', transform: 'translateY(-50%)' }} />
                <input
                  type="search"
                  placeholder="Search household, ASHA, beneficiary..."
                  value={globalSearch}
                  onChange={(e) => setGlobalSearch(e.target.value)}
                  style={{
                    padding: '6px 10px 6px 30px',
                    fontSize: '12.5px',
                    borderRadius: '7px',
                    border: '1px solid #CBD5E1',
                    width: '220px',
                  }}
                />
              </form>

              {/* Notifications Bell */}
              <div style={{ position: 'relative' }}>
                <button
                  type="button"
                  onClick={() => setAlertsOpen((o) => !o)}
                  aria-label="Notifications"
                  style={{
                    background: '#F8FAFC',
                    border: '1px solid #CBD5E1',
                    borderRadius: '7px',
                    padding: '6px 10px',
                    cursor: 'pointer',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '6px',
                    fontSize: '12px',
                    fontWeight: 700,
                  }}
                >
                  <Bell size={15} color={alerts.length > 0 ? '#B45309' : '#475569'} />
                  <span>{alerts.length}</span>
                </button>
                {alertsOpen && (
                  <div
                    style={{
                      position: 'absolute',
                      right: 0,
                      top: '110%',
                      width: '300px',
                      backgroundColor: '#FFFFFF',
                      border: '1px solid #E2E8F0',
                      borderRadius: '10px',
                      boxShadow: '0 12px 30px rgba(15,23,42,0.14)',
                      padding: '12px',
                      zIndex: 60,
                    }}
                  >
                    <div style={{ fontWeight: 800, fontSize: '13px', marginBottom: '8px' }}>Operational Alerts</div>
                    {alerts.length === 0 ? (
                      <div style={{ fontSize: '12.5px', color: '#64748B' }}>No active operational alerts.</div>
                    ) : (
                      alerts.map((a, idx) => (
                        <button
                          key={idx}
                          type="button"
                          onClick={() => {
                            setAlertsOpen(false);
                            navigate(a.actionRoute);
                          }}
                          style={{
                            width: '100%',
                            textAlign: 'left',
                            padding: '8px',
                            borderRadius: '6px',
                            border: '1px solid #F1F5F9',
                            backgroundColor: '#F8FAFC',
                            marginBottom: '6px',
                            cursor: 'pointer',
                            fontSize: '12px',
                          }}
                        >
                          <div style={{ fontWeight: 700, color: a.severity === 'HIGH' ? '#B91C1C' : '#B45309' }}>
                            {a.category}
                          </div>
                          <div style={{ color: '#0F172A' }}>{a.title}</div>
                        </button>
                      ))
                    )}
                  </div>
                )}
              </div>

              {/* Language Policy Pill */}
              <span
                title="Admin web panel in English; ASHA mobile app supports English & Marathi"
                style={{ fontSize: '11.5px', fontWeight: 700, color: '#475569', backgroundColor: '#F1F5F9', padding: '5px 9px', borderRadius: '6px', border: '1px solid #E2E8F0' }}
              >
                EN · App: EN/MR
              </span>
            </div>
          </header>

          <main className="mbmc-main" style={{ flex: 1, padding: '22px 24px', maxWidth: '1440px', width: '100%', margin: '0 auto' }}>
            <Outlet />
          </main>
        </div>
      </div>

      <style>{`
        .mbmc-mobile-only { display: none; }
        .mbmc-table-desktop { display: block; }
        .mbmc-cards-mobile { display: none; }
        @media (max-width: 960px) {
          .mbmc-mobile-only { display: inline-flex; }
          .mbmc-sidebar {
            position: fixed;
            top: 0;
            bottom: 0;
            left: -280px;
            z-index: 50;
            transition: left 0.2s ease;
          }
          .mbmc-sidebar.open { left: 0; }
        }
        @media (max-width: 768px) {
          .mbmc-table-desktop { display: none !important; }
          .mbmc-cards-mobile { display: flex !important; }
          .mbmc-main { padding: 14px 12px !important; }
        }
      `}</style>
    </MbmcContext.Provider>
  );
}
