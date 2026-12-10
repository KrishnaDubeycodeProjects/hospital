import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { NavLink, Navigate, Outlet, useLocation, useNavigate } from 'react-router-dom';
import {
  Award,
  Baby,
  BarChart3,
  Bell,
  Building2,
  CheckSquare,
  ClipboardList,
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
import { humanStatusLabel } from './mbmcHelpers';
import { LoadingBlock, MbmcContext, NoticeBanner } from './mbmcUi';

const NAV_GROUPS = [
  {
    heading: 'Daily Work',
    items: [
      { to: '/mbmc', end: true, label: 'Overview', icon: LayoutDashboard, perm: 'OVERVIEW_VIEW' },
      { to: '/mbmc/reports', label: 'All-in-One PDF Reports', icon: BarChart3, perm: 'REPORT_VIEW' },
      { to: '/mbmc/visits', label: 'Confirm Field Work', icon: CheckSquare, perm: 'VISIT_MONITOR_VIEW' },
      { to: '/mbmc/assignments', label: 'ASHA Healthcare Work', icon: ClipboardList, perm: 'ASSIGNMENT_VIEW' },
    ],
  },
  {
    heading: 'Workers & Families',
    items: [
      { to: '/mbmc/ashas', label: 'ASHA Workers', icon: UserCheck, perm: 'ASHA_VIEW' },
      { to: '/mbmc/households', label: 'Families & Houses', icon: Home, perm: 'HOUSEHOLD_VIEW' },
      { to: '/mbmc/beneficiaries', label: 'People & Patients', icon: Users, perm: 'BENEFICIARY_VIEW' },
      { to: '/mbmc/incentives', label: 'Incentive Approvals', icon: Award, perm: 'INCENTIVE_VIEW' },
      { to: '/mbmc/documents', label: 'Health Forms & Circulars', icon: FileText, perm: 'DOCUMENT_VIEW' },
      { to: '/mbmc/organisation', label: 'Areas & Health Centres', icon: Building2, perm: 'ORG_VIEW' },
    ],
  },
  {
    heading: 'Health Programmes',
    items: [
      { to: '/mbmc/programmes/mch', label: 'Maternal & Child Care', icon: Baby, perm: 'PROGRAMME_MCH_VIEW' },
      { to: '/mbmc/programmes/immunisation', label: 'Child Vaccinations', icon: Syringe, perm: 'PROGRAMME_IMMUNIZATION_VIEW' },
      { to: '/mbmc/programmes/ncd', label: 'BP & Sugar Care', icon: HeartPulse, perm: 'PROGRAMME_NCD_VIEW' },
      { to: '/mbmc/programmes/tb', label: 'TB Follow-up', icon: ShieldAlert, perm: 'PROGRAMME_TB_VIEW' },
      { to: '/mbmc/programmes/vector', label: 'Mosquito & Fever Check', icon: Bug, perm: 'PROGRAMME_VECTOR_VIEW' },
      { to: '/mbmc/programmes/outreach', label: 'Camps & Meetings', icon: Tent, perm: 'OVERVIEW_VIEW' },
    ],
  },
  {
    heading: 'Administration',
    items: [
      { to: '/mbmc/inventory', label: 'Supplies & Kits', icon: Package, perm: 'INVENTORY_VIEW' },
      { to: '/mbmc/users', label: 'Officer Accounts', icon: ShieldCheck, perm: 'USER_VIEW' },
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

  const effectiveFacilityId = user?.departmentWide
    ? (selectedFacilityId ? Number(selectedFacilityId) : null)
    : user?.facilityId || null;

  const activeFacilityName = useMemo(() => {
    if (!effectiveFacilityId) return 'All Centres';
    const match = facilities.find((f) => Number(f.id) === Number(effectiveFacilityId));
    return match ? match.name : 'Selected Centre';
  }, [effectiveFacilityId, facilities]);

  if (!token) {
    return <Navigate to={`/mbmc/login?redirect=${encodeURIComponent(location.pathname)}`} replace />;
  }

  if (loading) {
    return (
      <div style={{ minHeight: '100vh', backgroundColor: '#F8FAFC', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        <LoadingBlock text="Loading MBMC Health Control..." />
      </div>
    );
  }

  if (authError || !user) {
    return (
      <div style={{ minHeight: '100vh', backgroundColor: '#F8FAFC', padding: '40px 20px', maxWidth: '520px', margin: '0 auto' }}>
        <NoticeBanner tone="error" title="Please Sign In">
          {authError || 'Could not load your officer profile.'}
        </NoticeBanner>
        <button
          type="button"
          onClick={() => {
            clearMbmcSession();
            navigate('/mbmc/login');
          }}
          style={{ backgroundColor: '#0F766E', color: '#FFF', border: 'none', borderRadius: '8px', minHeight: '44px', padding: '10px 16px', fontWeight: 700, cursor: 'pointer' }}
        >
          Go to Sign In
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
            className="mbmc-no-print"
            onClick={() => setMenuOpen(false)}
            style={{ position: 'fixed', inset: 0, backgroundColor: 'rgba(15, 23, 42, 0.45)', zIndex: 45 }}
          />
        )}

        {/* Left Sidebar Navigation */}
        <aside
          className={`mbmc-sidebar mbmc-no-print ${menuOpen ? 'open' : ''}`}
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
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px', minWidth: 0 }}>
              <div style={{ width: '36px', height: '36px', borderRadius: '9px', backgroundColor: '#0F766E', display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 800, color: '#FFF', fontSize: '13px', flexShrink: 0 }}>
                MB
              </div>
              <div style={{ minWidth: 0 }}>
                <div style={{ fontWeight: 800, fontSize: '14.5px', color: '#FFFFFF', lineHeight: 1.2 }}>
                  MBMC Health Control
                </div>
                <div style={{ fontSize: '11px', color: '#94A3B8' }}>Public Health Department</div>
              </div>
            </div>
            <button
              type="button"
              className="mbmc-mobile-only"
              onClick={() => setMenuOpen(false)}
              aria-label="Close navigation"
              style={{ background: 'none', border: 'none', color: '#CBD5E1', cursor: 'pointer', minWidth: '44px', minHeight: '44px', alignItems: 'center', justifyContent: 'center' }}
            >
              <X size={20} />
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
                          minHeight: '44px',
                          padding: '9px 11px',
                          borderRadius: '8px',
                          textDecoration: 'none',
                          fontSize: '13.5px',
                          fontWeight: isActive ? 700 : 500,
                          color: isActive ? '#FFFFFF' : '#CBD5E1',
                          backgroundColor: isActive ? '#0F766E' : 'transparent',
                          marginBottom: '2px',
                        })}
                      >
                        <Icon size={17} />
                        <span>{item.label}</span>
                      </NavLink>
                    );
                  })}
                </div>
              );
            })}
          </nav>

          <div style={{ padding: '12px 14px', borderTop: '1px solid #1E293B', fontSize: '12px', color: '#94A3B8' }}>
            <div style={{ fontWeight: 700, color: '#F8FAFC' }}>{user.fullName}</div>
            <div style={{ marginTop: '2px' }}>{user.roleLabel}</div>
            <button
              type="button"
              onClick={handleLogout}
              style={{
                marginTop: '10px',
                width: '100%',
                minHeight: '44px',
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '6px',
                backgroundColor: '#1E293B',
                color: '#F8FAFC',
                border: '1px solid #334155',
                borderRadius: '8px',
                padding: '8px 10px',
                fontSize: '12.5px',
                fontWeight: 600,
                cursor: 'pointer',
              }}
            >
              <LogOut size={15} />
              <span>Sign Out</span>
            </button>
          </div>
        </aside>

        {/* Main Workspace */}
        <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column' }}>
          {/* Top Navigation Bar */}
          <header
            className="mbmc-header mbmc-no-print"
            style={{
              backgroundColor: '#FFFFFF',
              borderBottom: '1px solid #E2E8F0',
              padding: '10px 16px',
              display: 'flex',
              flexWrap: 'wrap',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '10px',
              position: 'sticky',
              top: 0,
              zIndex: 35,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px', minWidth: 0, flex: '1 1 200px' }}>
              <button
                type="button"
                className="mbmc-mobile-only"
                onClick={() => setMenuOpen(true)}
                aria-label="Open menu"
                style={{
                  background: '#F8FAFC',
                  border: '1px solid #CBD5E1',
                  borderRadius: '8px',
                  minWidth: '44px',
                  minHeight: '44px',
                  alignItems: 'center',
                  justifyContent: 'center',
                  cursor: 'pointer',
                  flexShrink: 0,
                  color: '#0F172A',
                }}
              >
                <Menu size={20} />
              </button>
              <div style={{ minWidth: 0 }}>
                <div style={{ fontSize: '15px', fontWeight: 800, color: '#0F172A', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                  MBMC Health Control
                </div>
                <div style={{ fontSize: '12px', color: '#64748B', fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                  {activeNavItem.label} · {activeFacilityName}
                </div>
              </div>
            </div>

            <div className="mbmc-header-controls" style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px', minWidth: 0 }}>
              {/* Centre Filter */}
              <select
                aria-label="Select health centre"
                value={selectedFacilityId}
                disabled={!user.departmentWide}
                onChange={(e) => setSelectedFacilityId(e.target.value)}
                className="mbmc-header-select"
                style={{
                  minHeight: '44px',
                  padding: '8px 10px',
                  fontSize: '13px',
                  borderRadius: '8px',
                  border: '1px solid #CBD5E1',
                  backgroundColor: user.departmentWide ? '#FFFFFF' : '#F1F5F9',
                  color: '#0F172A',
                  fontWeight: 600,
                  minWidth: 0,
                  maxWidth: '100%',
                }}
              >
                {user.departmentWide && <option value="">All MBMC Centres</option>}
                {facilities.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.name}
                  </option>
                ))}
              </select>

              {/* Global Search */}
              <form onSubmit={handleSearchSubmit} className="mbmc-header-search" style={{ position: 'relative', minWidth: 0 }}>
                <Search size={15} color="#64748B" style={{ position: 'absolute', left: '12px', top: '50%', transform: 'translateY(-50%)', pointerEvents: 'none' }} />
                <input
                  type="search"
                  placeholder="Search family, worker, person..."
                  value={globalSearch}
                  onChange={(e) => setGlobalSearch(e.target.value)}
                  style={{
                    minHeight: '44px',
                    padding: '8px 12px 8px 34px',
                    fontSize: '13px',
                    borderRadius: '8px',
                    border: '1px solid #CBD5E1',
                    width: '100%',
                    minWidth: 0,
                    boxSizing: 'border-box',
                  }}
                />
              </form>

              {/* Notifications Bell */}
              <div style={{ position: 'relative' }}>
                <button
                  type="button"
                  onClick={() => setAlertsOpen((o) => !o)}
                  aria-label="Priority alerts"
                  style={{
                    background: '#F8FAFC',
                    border: '1px solid #CBD5E1',
                    borderRadius: '8px',
                    minWidth: '44px',
                    minHeight: '44px',
                    padding: '6px 12px',
                    cursor: 'pointer',
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: '6px',
                    fontSize: '12.5px',
                    fontWeight: 700,
                    color: '#0F172A',
                  }}
                >
                  <Bell size={16} color={alerts.length > 0 ? '#B45309' : '#475569'} />
                  <span>{alerts.length}</span>
                </button>
                {alertsOpen && (
                  <div
                    style={{
                      position: 'absolute',
                      right: 0,
                      top: '110%',
                      width: 'min(300px, calc(100vw - 24px))',
                      backgroundColor: '#FFFFFF',
                      border: '1px solid #E2E8F0',
                      borderRadius: '12px',
                      boxShadow: '0 12px 30px rgba(15,23,42,0.14)',
                      padding: '12px',
                      zIndex: 60,
                    }}
                  >
                    <div style={{ fontWeight: 800, fontSize: '13.5px', marginBottom: '8px' }}>Priority Actions</div>
                    {alerts.length === 0 ? (
                      <div style={{ fontSize: '12.5px', color: '#64748B' }}>All centres are up to date.</div>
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
                            minHeight: '44px',
                            textAlign: 'left',
                            padding: '8px 10px',
                            borderRadius: '8px',
                            border: '1px solid #F1F5F9',
                            backgroundColor: '#F8FAFC',
                            marginBottom: '6px',
                            cursor: 'pointer',
                            fontSize: '12.5px',
                          }}
                        >
                          <div style={{ fontWeight: 700, color: a.severity === 'HIGH' ? '#B91C1C' : '#B45309' }}>
                            {humanStatusLabel(a.category)}
                          </div>
                          <div style={{ color: '#0F172A' }}>{a.title}</div>
                        </button>
                      ))
                    )}
                  </div>
                )}
              </div>
            </div>
          </header>

          <main className="mbmc-main" style={{ flex: 1, padding: '20px 22px', maxWidth: '1440px', width: '100%', margin: '0 auto', boxSizing: 'border-box' }}>
            <Outlet />
          </main>
        </div>

        {/* Sticky Mobile Bottom Navigation Bar (<=960px) */}
        <nav
          aria-label="Mobile quick navigation"
          className="mbmc-bottom-nav mbmc-no-print"
        >
          <NavLink
            to="/mbmc"
            end
            className={({ isActive }) => `mbmc-bottom-tab ${isActive ? 'active' : ''}`}
          >
            <LayoutDashboard size={20} />
            <span>Overview</span>
          </NavLink>
          <NavLink
            to="/mbmc/assignments"
            className={({ isActive }) => `mbmc-bottom-tab ${isActive ? 'active' : ''}`}
          >
            <ClipboardList size={20} />
            <span>ASHA Work</span>
          </NavLink>
          <NavLink
            to="/mbmc/households"
            className={({ isActive }) => `mbmc-bottom-tab ${isActive ? 'active' : ''}`}
          >
            <Home size={20} />
            <span>Families</span>
          </NavLink>
          <NavLink
            to="/mbmc/reports"
            className={({ isActive }) => `mbmc-bottom-tab ${isActive ? 'active' : ''}`}
          >
            <BarChart3 size={20} />
            <span>Reports</span>
          </NavLink>
          <button
            type="button"
            onClick={() => setMenuOpen(true)}
            className={`mbmc-bottom-tab ${menuOpen ? 'active' : ''}`}
            aria-label="Open full menu"
          >
            <Menu size={20} />
            <span>Menu</span>
          </button>
        </nav>
      </div>

      <style>{`
        .mbmc-mobile-only { display: none; }
        .mbmc-table-desktop { display: block; }
        .mbmc-cards-mobile { display: none; }
        .mbmc-header-search { width: 220px; }
        .mbmc-bottom-nav { display: none; }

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
          .mbmc-header-controls {
            width: 100%;
          }
          .mbmc-header-select {
            flex: 1 1 150px;
          }
          .mbmc-header-search {
            flex: 1 1 170px;
            width: auto;
          }
          .mbmc-main {
            padding: 14px 12px 84px !important;
          }
          .mbmc-bottom-nav {
            display: grid;
            grid-template-columns: repeat(5, 1fr);
            position: fixed;
            bottom: 0;
            left: 0;
            right: 0;
            z-index: 40;
            background-color: #FFFFFF;
            border-top: 1px solid #E2E8F0;
            padding: 4px 4px env(safe-area-inset-bottom, 4px);
            box-shadow: 0 -4px 16px rgba(15, 23, 42, 0.06);
          }
          .mbmc-bottom-tab {
            display: flex;
            flex-direction: column;
            align-items: center;
            justify-content: center;
            gap: 2px;
            min-height: 50px;
            padding: 4px 2px;
            border-radius: 10px;
            border: none;
            background: transparent;
            color: #475569;
            font-size: 11px;
            font-weight: 600;
            text-decoration: none;
            cursor: pointer;
          }
          .mbmc-bottom-tab.active {
            color: #0F766E;
            background-color: #F0FDFA;
            font-weight: 700;
          }
        }
        @media (max-width: 768px) {
          .mbmc-table-desktop { display: none !important; }
          .mbmc-cards-mobile { display: flex !important; }
        }
        @media print {
          .mbmc-no-print,
          .mbmc-sidebar,
          .mbmc-header,
          .mbmc-bottom-nav {
            display: none !important;
          }
          .mbmc-main {
            padding: 0 !important;
            margin: 0 !important;
            max-width: 100% !important;
          }
          body {
            background: #FFFFFF !important;
          }
        }
      `}</style>
    </MbmcContext.Provider>
  );
}
