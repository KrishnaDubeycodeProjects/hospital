import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { NavLink, Navigate, Outlet, useLocation, useNavigate } from 'react-router-dom';
import {
  Award,
  Baby,
  BarChart3,
  Bell,
  Building2,
  ChevronRight,
  ClipboardList,
  FileText,
  HeartPulse,
  Home,
  LayoutDashboard,
  Loader2,
  LogOut,
  Menu,
  Package,
  Search,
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
import { MbmcContext, NoticeBanner } from './mbmcUi';

const NAV_GROUPS = [
  {
    heading: 'Command Desk',
    items: [
      { to: '/mbmc', end: true, label: 'Overview', icon: LayoutDashboard, perm: 'OVERVIEW_VIEW' },
      { to: '/mbmc/assignments', label: 'ASHA Field Work', icon: ClipboardList, perm: 'ASSIGNMENT_VIEW' },
      { to: '/mbmc/reports', label: 'Reports & PDF', icon: BarChart3, perm: 'REPORT_VIEW' },
    ],
  },
  {
    heading: 'Workers & Records',
    items: [
      { to: '/mbmc/ashas', label: 'ASHA Workers', icon: UserCheck, perm: 'ASHA_VIEW' },
      { to: '/mbmc/households', label: 'Families & Houses', icon: Home, perm: 'HOUSEHOLD_VIEW' },
      { to: '/mbmc/beneficiaries', label: 'People & Duplicates', icon: Users, perm: 'BENEFICIARY_VIEW' },
      { to: '/mbmc/incentives', label: 'Incentive Claims', icon: Award, perm: 'INCENTIVE_VIEW' },
    ],
  },
  {
    heading: 'Health Programmes',
    items: [
      { to: '/mbmc/programmes/mch', label: 'Maternal & Child', icon: Baby, perm: 'PROGRAMME_MCH_VIEW' },
      { to: '/mbmc/programmes/immunisation', label: 'Child Vaccines', icon: Syringe, perm: 'PROGRAMME_IMMUNIZATION_VIEW' },
      { to: '/mbmc/programmes/ncd', label: 'BP & Sugar', icon: HeartPulse, perm: 'PROGRAMME_NCD_VIEW' },
      { to: '/mbmc/programmes/tb', label: 'TB Follow-up', icon: ShieldAlert, perm: 'PROGRAMME_TB_VIEW' },
      { to: '/mbmc/programmes/vector', label: 'Mosquito & Fever', icon: Bug, perm: 'PROGRAMME_VECTOR_VIEW' },
      { to: '/mbmc/programmes/outreach', label: 'Health Camps', icon: Tent, perm: 'OVERVIEW_VIEW' },
    ],
  },
  {
    heading: 'Resources & Setup',
    items: [
      { to: '/mbmc/inventory', label: 'Supplies & Kits', icon: Package, perm: 'INVENTORY_VIEW' },
      { to: '/mbmc/documents', label: 'Forms & Circulars', icon: FileText, perm: 'DOCUMENT_VIEW' },
      { to: '/mbmc/organisation', label: 'Centres & Wards', icon: Building2, perm: 'ORG_VIEW' },
      { to: '/mbmc/users', label: 'Officers', icon: ShieldCheck, perm: 'USER_VIEW' },
    ],
  },
];

const ROUTE_PERM_RULES = [
  ['/mbmc/programmes/mch', 'PROGRAMME_MCH_VIEW'],
  ['/mbmc/programmes/immunisation', 'PROGRAMME_IMMUNIZATION_VIEW'],
  ['/mbmc/programmes/ncd', 'PROGRAMME_NCD_VIEW'],
  ['/mbmc/programmes/tb', 'PROGRAMME_TB_VIEW'],
  ['/mbmc/programmes/vector', 'PROGRAMME_VECTOR_VIEW'],
  ['/mbmc/programmes/outreach', 'OVERVIEW_VIEW'],
  ['/mbmc/households', 'HOUSEHOLD_VIEW'],
  ['/mbmc/beneficiaries', 'BENEFICIARY_VIEW'],
  ['/mbmc/assignments', 'ASSIGNMENT_VIEW'],
  ['/mbmc/visits', 'VISIT_MONITOR_VIEW'],
  ['/mbmc/ashas', 'ASHA_VIEW'],
  ['/mbmc/incentives', 'INCENTIVE_VIEW'],
  ['/mbmc/inventory', 'INVENTORY_VIEW'],
  ['/mbmc/reports', 'REPORT_VIEW'],
  ['/mbmc/documents', 'DOCUMENT_VIEW'],
  ['/mbmc/organisation', 'ORG_VIEW'],
  ['/mbmc/users', 'USER_VIEW'],
];

export function getRequiredPermForRoute(route) {
  if (!route) return null;
  const hit = ROUTE_PERM_RULES.find(([prefix]) => route.startsWith(prefix));
  return hit ? hit[1] : null;
}

const ALERT_SHORT_TITLES = {
  MATERNAL_HRP: 'High-Risk Mothers',
  OVERDUE_ASSIGNMENT: 'Visits Due',
  VERIFICATION: 'Pending ASHA Work',
  INCENTIVE_APPROVE: 'Incentives Due',
  INVENTORY_LOW_STOCK: 'Low Stock Kits',
};

function formatAlertSummary(alert) {
  const rawTitle = String(alert?.title || '');
  const countMatch = rawTitle.match(/^(\d+)\s+/);
  const count = countMatch ? Number(countMatch[1]) : null;
  const shortTitle = ALERT_SHORT_TITLES[alert?.category] || rawTitle.replace(/^\d+\s+/, '') || humanStatusLabel(alert?.category);
  return { shortTitle, count };
}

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
      const perms = new Set(u?.permissions || []);
      const [orgRes, ovRes] = await Promise.allSettled([
        perms.has('ORG_VIEW') ? mbmcApi.orgTree() : Promise.resolve(null),
        perms.has('OVERVIEW_VIEW') ? mbmcApi.overview(u?.facilityId || undefined) : Promise.resolve(null),
      ]);
      if (orgRes.status === 'fulfilled' && orgRes.value) {
        setFacilities(orgRes.value.facilities || []);
      } else {
        setFacilities([]);
      }
      if (ovRes.status === 'fulfilled' && ovRes.value) {
        setAlerts(ovRes.value.actionQueue || []);
      } else {
        setAlerts([]);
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

  useEffect(() => {
    setAlertsOpen(false);
  }, [location.pathname]);

  const permissions = useMemo(() => new Set(user?.permissions || []), [user]);
  const hasPerm = useCallback((perm) => !perm || permissions.has(perm), [permissions]);

  const visibleAlerts = useMemo(
    () => alerts.filter((a) => hasPerm(getRequiredPermForRoute(a.actionRoute))),
    [alerts, hasPerm],
  );

  const bottomNavItems = useMemo(() => {
    const candidates = [
      { to: '/mbmc', end: true, label: 'Overview', icon: LayoutDashboard, perm: 'OVERVIEW_VIEW' },
      { to: '/mbmc/assignments', label: 'ASHA Work', icon: ClipboardList, perm: 'ASSIGNMENT_VIEW' },
      { to: '/mbmc/households', label: 'Families', icon: Home, perm: 'HOUSEHOLD_VIEW' },
      { to: '/mbmc/incentives', label: 'Incentives', icon: Award, perm: 'INCENTIVE_VIEW', hideIf: 'HOUSEHOLD_VIEW' },
      { to: '/mbmc/organisation', label: 'Centres', icon: Building2, perm: 'ORG_MANAGE', hideIf: 'ASSIGNMENT_VIEW' },
      { to: '/mbmc/users', label: 'Officers', icon: ShieldCheck, perm: 'USER_VIEW', hideIf: 'ASSIGNMENT_VIEW' },
      { to: '/mbmc/ashas', label: 'ASHAs', icon: UserCheck, perm: 'ASHA_VIEW', hideIf: 'ASSIGNMENT_VIEW' },
      { to: '/mbmc/reports', label: 'Reports', icon: BarChart3, perm: 'REPORT_VIEW' },
    ];
    return candidates
      .filter((it) => hasPerm(it.perm) && (!it.hideIf || !hasPerm(it.hideIf)))
      .slice(0, 4);
  }, [hasPerm]);

  const canGlobalSearch =
    hasPerm('BENEFICIARY_VIEW') ||
    hasPerm('HOUSEHOLD_VIEW') ||
    hasPerm('ASHA_VIEW') ||
    hasPerm('DOCUMENT_VIEW');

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
    return match ? match.name : (user?.facilityName || 'Assigned Centre');
  }, [effectiveFacilityId, facilities, user?.facilityName]);

  if (!token) {
    return <Navigate to={`/mbmc/login?redirect=${encodeURIComponent(location.pathname)}`} replace />;
  }

  if (loading) {
    return (
      <div
        role="status"
        aria-live="polite"
        style={{
          minHeight: '100vh',
          backgroundColor: '#F8FAFC',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          padding: '20px',
        }}
      >
        <div
          style={{
            width: '100%',
            maxWidth: '420px',
            backgroundColor: '#FFFFFF',
            border: '1px solid #E2E8F0',
            borderRadius: '14px',
            overflow: 'hidden',
            boxShadow: '0 8px 24px rgba(15, 23, 42, 0.06)',
          }}
        >
          <div className="mbmc-progress-track">
            <div className="mbmc-progress-bar" />
          </div>
          <div style={{ padding: '26px 24px 22px', textAlign: 'center' }}>
            <div
              className="mbmc-pulse-badge"
              style={{
                width: '52px',
                height: '52px',
                margin: '0 auto 14px',
                borderRadius: '14px',
                backgroundColor: '#0F766E',
                color: '#FFFFFF',
              }}
            >
              <ShieldCheck size={26} />
            </div>
            <div style={{ fontSize: '17px', fontWeight: 800, color: '#0F172A' }}>
              MBMC Health Control
            </div>
            <div
              style={{
                marginTop: '6px',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '8px',
                fontSize: '13px',
                fontWeight: 600,
                color: '#0F766E',
              }}
            >
              <Loader2 size={15} className="spin" />
              <span>Loading municipal command desk…</span>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '8px', marginTop: '18px' }}>
              <div className="mbmc-skeleton" style={{ height: '38px' }} />
              <div className="mbmc-skeleton" style={{ height: '38px' }} />
              <div className="mbmc-skeleton" style={{ height: '38px' }} />
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (authError || !user) {
    return (
      <div style={{ minHeight: '100vh', backgroundColor: '#F8FAFC', padding: '40px 20px', maxWidth: '520px', margin: '0 auto' }}>
        <NoticeBanner tone="error" title="Session Expired">
          {authError || 'Please sign in again.'}
        </NoticeBanner>
        <button
          type="button"
          onClick={() => {
            clearMbmcSession();
            navigate('/mbmc/login');
          }}
          style={{ backgroundColor: '#0F766E', color: '#FFF', border: 'none', borderRadius: '8px', minHeight: '44px', padding: '10px 16px', fontWeight: 700, cursor: 'pointer' }}
        >
          Sign In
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
    else if (hasPerm('DOCUMENT_VIEW')) navigate(`/mbmc/documents?q=${q}`);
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
                AF
              </div>
              <div style={{ minWidth: 0 }}>
                <div style={{ fontWeight: 800, fontSize: '14.5px', color: '#FFFFFF', lineHeight: 1.2 }}>
                  Municipal Health Control
                </div>
                <div style={{ fontSize: '11px', color: '#94A3B8' }}>AarogyaFlow Command Portal</div>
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
              zIndex: alertsOpen ? 65 : 35,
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
                  Municipal Health Control
                </div>
                <div style={{ fontSize: '12px', color: '#64748B', fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                  {activeNavItem.label} · {activeFacilityName}
                </div>
              </div>
            </div>

            <div className="mbmc-header-controls" style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px', minWidth: 0 }}>
              {/* Centre Filter */}
              {hasPerm('ORG_VIEW') || !user.departmentWide ? (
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
                  {user.departmentWide && <option value="">All Centres</option>}
                  {facilities.length > 0 ? (
                    facilities.map((f) => (
                      <option key={f.id} value={f.id}>
                        {f.name}
                      </option>
                    ))
                  ) : (
                    effectiveFacilityId && (
                      <option value={effectiveFacilityId}>{user?.facilityName || 'Assigned Centre'}</option>
                    )
                  )}
                </select>
              ) : (
                <div
                  style={{
                    minHeight: '44px',
                    padding: '0 12px',
                    fontSize: '12.5px',
                    borderRadius: '8px',
                    border: '1px solid #E2E8F0',
                    backgroundColor: '#F8FAFC',
                    color: '#334155',
                    fontWeight: 700,
                    display: 'inline-flex',
                    alignItems: 'center',
                  }}
                >
                  All Centres
                </div>
              )}

              {/* Global Search */}
              {canGlobalSearch && (
                <form onSubmit={handleSearchSubmit} className="mbmc-header-search" style={{ position: 'relative', minWidth: 0 }}>
                  <Search size={15} color="#64748B" style={{ position: 'absolute', left: '12px', top: '50%', transform: 'translateY(-50%)', pointerEvents: 'none' }} />
                  <input
                    type="search"
                    placeholder={
                      hasPerm('HOUSEHOLD_VIEW') || hasPerm('BENEFICIARY_VIEW')
                        ? 'Search family or ASHA...'
                        : 'Search ASHA or files...'
                    }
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
              )}

              {/* Notifications Bell */}
              <div style={{ position: 'relative' }}>
                <button
                  type="button"
                  onClick={() => setAlertsOpen((o) => !o)}
                  aria-label="Priority alerts"
                  aria-expanded={alertsOpen}
                  style={{
                    background: alertsOpen ? '#F0FDFA' : '#F8FAFC',
                    border: alertsOpen ? '1px solid #5EEAD4' : '1px solid #CBD5E1',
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
                  <Bell size={16} color={visibleAlerts.length > 0 ? '#B45309' : '#475569'} />
                  <span>{visibleAlerts.length}</span>
                </button>
                {alertsOpen && (
                  <>
                    <div
                      className="mbmc-alerts-backdrop mbmc-no-print"
                      onClick={() => setAlertsOpen(false)}
                    />
                    <div
                      role="dialog"
                      aria-label="Priority alerts"
                      className="mbmc-alerts-panel"
                    >
                      <div
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: '8px',
                          paddingBottom: '8px',
                          marginBottom: '8px',
                          borderBottom: '1px solid #E2E8F0',
                        }}
                      >
                        <div style={{ fontWeight: 800, fontSize: '13.5px', color: '#0F172A' }}>
                          Priority Alerts ({visibleAlerts.length})
                        </div>
                        <button
                          type="button"
                          aria-label="Close alerts"
                          onClick={() => setAlertsOpen(false)}
                          style={{
                            background: '#F1F5F9',
                            border: '1px solid #E2E8F0',
                            borderRadius: '8px',
                            minWidth: '34px',
                            minHeight: '34px',
                            display: 'inline-flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            cursor: 'pointer',
                            color: '#334155',
                          }}
                        >
                          <X size={15} />
                        </button>
                      </div>
                      {visibleAlerts.length === 0 ? (
                        <div style={{ fontSize: '12.5px', color: '#64748B', padding: '8px 4px' }}>
                          No pending alerts
                        </div>
                      ) : (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                          {visibleAlerts.map((a, idx) => {
                            const { shortTitle, count } = formatAlertSummary(a);
                            const isHigh = a.severity === 'HIGH';
                            return (
                              <button
                                key={idx}
                                type="button"
                                onClick={() => {
                                  setAlertsOpen(false);
                                  navigate(a.actionRoute);
                                }}
                                style={{
                                  width: '100%',
                                  minHeight: '48px',
                                  textAlign: 'left',
                                  padding: '9px 11px',
                                  borderRadius: '10px',
                                  border: '1px solid #E2E8F0',
                                  backgroundColor: '#F8FAFC',
                                  cursor: 'pointer',
                                  display: 'flex',
                                  alignItems: 'center',
                                  justifyContent: 'space-between',
                                  gap: '10px',
                                }}
                              >
                                <div style={{ minWidth: 0 }}>
                                  <div
                                    style={{
                                      fontSize: '11px',
                                      fontWeight: 800,
                                      textTransform: 'uppercase',
                                      letterSpacing: '0.03em',
                                      color: isHigh ? '#B91C1C' : '#B45309',
                                    }}
                                  >
                                    {humanStatusLabel(a.category)}
                                  </div>
                                  <div style={{ fontSize: '13px', fontWeight: 700, color: '#0F172A', marginTop: '1px' }}>
                                    {shortTitle}
                                  </div>
                                </div>
                                <div style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', flexShrink: 0 }}>
                                  {count !== null && (
                                    <span
                                      style={{
                                        padding: '2px 8px',
                                        borderRadius: '9999px',
                                        fontSize: '12px',
                                        fontWeight: 800,
                                        backgroundColor: isHigh ? '#FEF2F2' : '#FFFBEB',
                                        color: isHigh ? '#B91C1C' : '#B45309',
                                        border: `1px solid ${isHigh ? '#FECACA' : '#FDE68A'}`,
                                      }}
                                    >
                                      {count}
                                    </span>
                                  )}
                                  <ChevronRight size={16} color="#64748B" />
                                </div>
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  </>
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
          style={{ gridTemplateColumns: `repeat(${bottomNavItems.length + 1}, 1fr)` }}
        >
          {bottomNavItems.map((item) => {
            const Icon = item.icon;
            return (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.end}
                className={({ isActive }) => `mbmc-bottom-tab ${isActive ? 'active' : ''}`}
              >
                <Icon size={20} />
                <span>{item.label}</span>
              </NavLink>
            );
          })}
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
        .mbmc-alerts-backdrop {
          position: fixed;
          inset: 0;
          z-index: 60;
          background: transparent;
        }
        .mbmc-alerts-panel {
          position: absolute;
          right: 0;
          top: calc(100% + 8px);
          width: 320px;
          max-height: 70vh;
          overflow-y: auto;
          background-color: #FFFFFF;
          border: 1px solid #E2E8F0;
          border-radius: 12px;
          box-shadow: 0 12px 30px rgba(15, 23, 42, 0.14);
          padding: 12px;
          z-index: 70;
          box-sizing: border-box;
        }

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
        @media (max-width: 640px) {
          .mbmc-alerts-backdrop {
            background: rgba(15, 23, 42, 0.28);
          }
          .mbmc-alerts-panel {
            position: fixed;
            left: 12px;
            right: 12px;
            top: 68px;
            width: auto;
            max-height: 72vh;
            overflow-y: auto;
            z-index: 70;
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
