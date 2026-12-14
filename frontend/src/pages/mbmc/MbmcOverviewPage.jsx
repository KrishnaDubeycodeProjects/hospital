import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Award,
  Baby,
  Building2,
  CheckCheck,
  ChevronRight,
  ClipboardList,
  Clock,
  FileText,
  GitMerge,
  Home,
  MapPin,
  Package,
  Printer,
  RefreshCw,
  ShieldCheck,
  UserCheck,
} from 'lucide-react';
import { mbmcApi } from '../../api/mbmcClient';
import { useToast } from '../../context/ToastContext';
import { humanStatusLabel } from './mbmcHelpers';
import { getRequiredPermForRoute } from './MbmcShell';
import {
  DataTable,
  LoadingBlock,
  NoticeBanner,
  PageHeader,
  Panel,
  StatCard,
  StatusBadge,
  mbmcBtnStyle,
  useMbmc,
} from './mbmcUi';

export default function MbmcOverviewPage() {
  const { user, selectedFacilityId, hasPerm } = useMbmc();
  const navigate = useNavigate();
  const toast = useToast();

  const [data, setData] = useState(null);
  const [workers, setWorkers] = useState(null);
  const [dupCount, setDupCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [confirmingAll, setConfirmingAll] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [ovRes, ashaRes, dupRes] = await Promise.allSettled([
        mbmcApi.overview(selectedFacilityId),
        hasPerm('ASHA_VIEW')
          ? mbmcApi.listAshas(selectedFacilityId ? { facilityId: selectedFacilityId } : undefined)
          : Promise.resolve(null),
        hasPerm('BENEFICIARY_VIEW')
          ? mbmcApi.duplicateCandidates()
          : Promise.resolve([]),
      ]);

      if (ovRes.status === 'fulfilled') {
        setData(ovRes.value);
      } else {
        setError(ovRes.reason?.message || 'Unable to load overview');
      }
      if (ashaRes.status === 'fulfilled' && Array.isArray(ashaRes.value)) {
        setWorkers(ashaRes.value);
      } else {
        setWorkers(null);
      }
      if (dupRes.status === 'fulfilled' && Array.isArray(dupRes.value)) {
        setDupCount(dupRes.value.length);
      }
    } finally {
      setLoading(false);
    }
  }, [selectedFacilityId, hasPerm]);

  useEffect(() => {
    load();
  }, [load]);

  async function handleConfirmAll(e) {
    e.stopPropagation();
    if (!hasPerm('ASSIGNMENT_VERIFY')) return;
    setConfirmingAll(true);
    try {
      const res = await mbmcApi.confirmWorkByAsha({
        facilityId: selectedFacilityId || undefined,
      });
      const count = res?.confirmedCount ?? 0;
      toast.success(count > 0 ? `Confirmed ${count} items` : 'All work already confirmed');
      await load();
    } catch (err) {
      toast.error(err.message || 'Could not confirm pending work');
    } finally {
      setConfirmingAll(false);
    }
  }

  const kpis = data?.kpis || {};
  const isAuditor = user?.mbmcRole === 'AUDITOR';

  const attendance = useMemo(() => {
    if (Array.isArray(workers)) {
      let present = 0;
      let onDuty = 0;
      let onLeave = 0;
      let offDuty = 0;
      for (const w of workers) {
        const att = String(w.todayAttendance || '').toUpperCase();
        const st = String(w.availabilityStatus || 'ACTIVE').toUpperCase();
        if (w.isActive === false || st === 'INACTIVE' || st === 'OFF_DUTY') {
          offDuty += 1;
        } else if (st === 'ON_LEAVE' || att === 'ABSENT') {
          onLeave += 1;
        } else if (st === 'TRAINING' || st === 'ON_DUTY' || st === 'OD' || att === 'OD') {
          onDuty += 1;
        } else {
          present += 1;
        }
      }
      return { present, onDuty, onLeave, offDuty };
    }
    const active = Number(kpis.activeAshas || 0);
    const total = Number(kpis.totalAshas || 0);
    return {
      present: active,
      onDuty: 0,
      onLeave: 0,
      offDuty: Math.max(0, total - active),
    };
  }, [workers, kpis.activeAshas, kpis.totalAshas]);

  if (loading && !data) return <LoadingBlock text="Loading overview..." />;

  const trend = data?.dailyTrend || [];
  const maxTrend = Math.max(1, ...trend.map((d) => Number(d.completed || 0) + Number(d.followUpOrLocked || 0)));
  const dueOrOverdue = Number(kpis.householdsDue || 0);
  const openTasks = Number(kpis.openAssignments || 0);
  const pendingReviews = Number(kpis.pendingReviews || 0);
  const pendingWorkCount = pendingReviews + openTasks;
  const priorityActions = (data?.actionQueue || []).filter((item) =>
    hasPerm(getRequiredPermForRoute(item.actionRoute)),
  );
  const activeCentresCount = (data?.facilityComparison || []).filter(
    (f) => String(f.facilityType || '').toUpperCase() !== 'UNASSIGNED',
  ).length;
  const showFieldTrend = hasPerm('VISIT_MONITOR_VIEW') || hasPerm('ASHA_VIEW') || hasPerm('HOUSEHOLD_VIEW');
  const showPriorityPanel =
    priorityActions.length > 0 ||
    hasPerm('ASSIGNMENT_VIEW') ||
    hasPerm('HOUSEHOLD_VIEW') ||
    hasPerm('PROGRAMME_MCH_VIEW') ||
    hasPerm('INCENTIVE_VIEW') ||
    hasPerm('INVENTORY_VIEW');

  const attendancePills = [
    { label: 'Present', count: attendance.present, dot: '#16A34A', bg: '#ECFDF5', border: '#A7F3D0', text: '#065F46', status: 'ACTIVE' },
    { label: 'On Duty', count: attendance.onDuty, dot: '#2563EB', bg: '#EFF6FF', border: '#BFDBFE', text: '#1E40AF', status: 'TRAINING' },
    { label: 'On Leave', count: attendance.onLeave, dot: '#D97706', bg: '#FFFBEB', border: '#FDE68A', text: '#92400E', status: 'ON_LEAVE' },
    { label: 'Inactive', count: attendance.offDuty, dot: '#DC2626', bg: '#FEF2F2', border: '#FECACA', text: '#991B1B', status: 'INACTIVE' },
  ];

  return (
    <div>
      <PageHeader
        title="Health Overview"
        subtitle="Daily ASHA, family & centre summary"
        actions={
          <button type="button" onClick={load} style={mbmcBtnStyle('secondary')}>
            <RefreshCw size={15} />
            <span>Refresh</span>
          </button>
        }
      />

      {error && (
        <NoticeBanner
          tone="error"
          title="Could not load overview"
          action={
            <button type="button" onClick={load} style={mbmcBtnStyle('secondary')}>
              Retry
            </button>
          }
        >
          {error}
        </NoticeBanner>
      )}

      {/* Compact Daily Attendance Strip */}
      {hasPerm('ASHA_VIEW') && (
        <div
          style={{
            backgroundColor: '#FFFFFF',
            border: '1px solid #E2E8F0',
            borderRadius: '12px',
            padding: '10px 14px',
            marginBottom: '16px',
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '10px',
            boxShadow: '0 1px 2px rgba(15, 23, 42, 0.04)',
          }}
        >
          <div style={{ fontSize: '12.5px', fontWeight: 700, color: '#334155' }}>
            Today&apos;s Attendance
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px' }}>
            {attendancePills.map((p) => (
              <button
                key={p.label}
                type="button"
                onClick={() => navigate(`/mbmc/ashas?status=${p.status}`)}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '7px',
                  minHeight: '36px',
                  padding: '5px 11px',
                  borderRadius: '9999px',
                  backgroundColor: p.bg,
                  border: `1px solid ${p.border}`,
                  color: p.text,
                  fontSize: '12.5px',
                  fontWeight: 700,
                  cursor: 'pointer',
                }}
              >
                <span
                  aria-hidden="true"
                  style={{ width: '8px', height: '8px', borderRadius: '9999px', backgroundColor: p.dot, flexShrink: 0 }}
                />
                <span>{p.label}</span>
                <span style={{ fontWeight: 800 }}>{p.count}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Presentation Guided Flow Strip */}
      <div
        style={{
          backgroundColor: '#FFFFFF',
          border: '1px solid #E2E8F0',
          borderRadius: '12px',
          padding: '12px 14px',
          marginBottom: '16px',
          boxShadow: '0 1px 2px rgba(15, 23, 42, 0.04)',
        }}
      >
        <div style={{ fontSize: '11px', fontWeight: 800, color: '#0F766E', textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: '10px' }}>
          Workflow Walkthrough · Click Any Stage
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(165px, 1fr))', gap: '8px' }}>
          {[
            { step: '1', label: 'Field Visits', meta: `${pendingWorkCount} pending`, icon: ClipboardList, to: '/mbmc/assignments', perm: 'ASSIGNMENT_VIEW', highlight: false },
            { step: '2', label: 'Duplicate Check', meta: dupCount > 0 ? `${dupCount} matches found` : 'Clean registry', icon: GitMerge, to: '/mbmc/beneficiaries?view=duplicates', perm: 'BENEFICIARY_VIEW', highlight: dupCount > 0 },
            { step: '3', label: 'High-Risk Care', meta: `${kpis.highRiskPregnancies ?? 0} high-risk`, icon: Baby, to: '/mbmc/programmes/mch', perm: 'PROGRAMME_MCH_VIEW', highlight: Number(kpis.highRiskPregnancies || 0) > 0 },
            { step: '4', label: 'Supplies & Kits', meta: 'Stock & issues', icon: Package, to: '/mbmc/inventory', perm: 'INVENTORY_VIEW', highlight: false },
            { step: '5', label: 'Reports & Payouts', meta: 'PDF & approvals', icon: Printer, to: '/mbmc/reports', perm: 'REPORT_VIEW', highlight: false },
          ]
            .filter((item) => hasPerm(item.perm))
            .map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.step}
                  type="button"
                  onClick={() => navigate(item.to)}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: '8px',
                    padding: '10px 12px',
                    minHeight: '52px',
                    borderRadius: '10px',
                    border: item.highlight ? '1.5px solid #F59E0B' : '1px solid #E2E8F0',
                    backgroundColor: item.highlight ? '#FFFBEB' : '#F8FAFC',
                    cursor: 'pointer',
                    textAlign: 'left',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: '9px', minWidth: 0 }}>
                    <div
                      style={{
                        width: '28px',
                        height: '28px',
                        borderRadius: '8px',
                        backgroundColor: item.highlight ? '#FEF3C7' : '#F0FDFA',
                        color: item.highlight ? '#B45309' : '#0F766E',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        flexShrink: 0,
                      }}
                    >
                      <Icon size={15} />
                    </div>
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontSize: '12.5px', fontWeight: 700, color: '#0F172A', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                        {item.step}. {item.label}
                      </div>
                      <div style={{ fontSize: '11px', fontWeight: 600, color: item.highlight ? '#B45309' : '#64748B' }}>
                        {item.meta}
                      </div>
                    </div>
                  </div>
                  <ChevronRight size={15} color="#94A3B8" style={{ flexShrink: 0 }} />
                </button>
              );
            })}
        </div>
      </div>

      {/* Primary Actionable Cards */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(215px, 1fr))', gap: '12px', marginBottom: '20px' }}>
        {/* Unified ASHA Work & Confirmation */}
        {hasPerm('ASSIGNMENT_VIEW') && (
          <div
            onClick={() => navigate('/mbmc/assignments')}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && navigate('/mbmc/assignments')}
            style={{
              backgroundColor: '#FFFFFF',
              border: '1px solid #E2E8F0',
              borderRadius: '10px',
              padding: '15px 16px',
              display: 'flex',
              flexDirection: 'column',
              gap: '6px',
              cursor: 'pointer',
              boxShadow: '0 1px 2px rgba(15, 23, 42, 0.04)',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
              <span style={{ fontSize: '11.5px', fontWeight: 700, color: '#64748B', textTransform: 'uppercase', letterSpacing: '0.03em' }}>
                Pending Work
              </span>
              <Clock size={16} color={pendingWorkCount > 0 ? '#B45309' : '#15803D'} />
            </div>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap' }}>
              <div style={{ fontSize: '25px', fontWeight: 800, color: pendingWorkCount > 0 ? '#B45309' : '#15803D', lineHeight: 1.15 }}>
                {pendingWorkCount}
              </div>
              {hasPerm('ASSIGNMENT_VERIFY') && pendingWorkCount > 0 && (
                <button
                  type="button"
                  onClick={handleConfirmAll}
                  disabled={confirmingAll}
                  style={{
                    ...mbmcBtnStyle('primary'),
                    minHeight: '36px',
                    padding: '5px 10px',
                    fontSize: '12px',
                  }}
                >
                  <CheckCheck size={14} />
                  <span>{confirmingAll ? 'Confirming...' : 'Confirm All'}</span>
                </button>
              )}
            </div>
            <div style={{ fontSize: '12px', color: '#64748B' }}>
              {pendingWorkCount === 0 ? 'All confirmed' : `${pendingReviews} visits · ${openTasks} tasks`}
            </div>
          </div>
        )}

        {!hasPerm('ASSIGNMENT_VIEW') && hasPerm('ASHA_VIEW') && (
          <StatCard
            label="Active ASHAs"
            value={kpis.activeAshas ?? 0}
            hint={`${kpis.totalAshas ?? 0} total workers`}
            icon={UserCheck}
            tone="teal"
            onClick={() => navigate('/mbmc/ashas')}
          />
        )}

        {(hasPerm('HOUSEHOLD_VIEW') || isAuditor) && (
          <StatCard
            label="Due Visits"
            value={dueOrOverdue}
            hint={hasPerm('HOUSEHOLD_VIEW') ? 'Due or overdue' : 'Read-only summary'}
            icon={ClipboardList}
            tone={dueOrOverdue > 0 ? 'red' : 'blue'}
            onClick={hasPerm('HOUSEHOLD_VIEW') ? () => navigate('/mbmc/households') : undefined}
          />
        )}

        {(hasPerm('HOUSEHOLD_VIEW') || isAuditor) && (
          <StatCard
            label="Families"
            value={kpis.householdsCovered ?? 0}
            hint={hasPerm('HOUSEHOLD_VIEW') ? 'Total registered' : 'Read-only summary'}
            icon={Home}
            tone="green"
            onClick={hasPerm('HOUSEHOLD_VIEW') ? () => navigate('/mbmc/households') : undefined}
          />
        )}

        {hasPerm('PROGRAMME_MCH_VIEW') && (
          <StatCard
            label="Maternal & Child"
            value={kpis.highRiskPregnancies ?? 0}
            hint="High-risk cases"
            icon={Baby}
            tone={Number(kpis.highRiskPregnancies) > 0 ? 'amber' : 'teal'}
            onClick={() => navigate('/mbmc/programmes/mch')}
          />
        )}

        {hasPerm('INCENTIVE_VIEW') && (
          <StatCard
            label="Incentives Due"
            value={kpis.pendingIncentiveClaims ?? 0}
            hint="Awaiting approval"
            icon={Award}
            tone={Number(kpis.pendingIncentiveClaims) > 0 ? 'amber' : 'slate'}
            onClick={() => navigate('/mbmc/incentives')}
          />
        )}

        {!hasPerm('HOUSEHOLD_VIEW') && hasPerm('ORG_VIEW') && (
          <StatCard
            label="Health Centres"
            value={activeCentresCount}
            hint="Active centres"
            icon={Building2}
            tone="blue"
            onClick={() => navigate('/mbmc/organisation')}
          />
        )}

        {!hasPerm('HOUSEHOLD_VIEW') && hasPerm('USER_VIEW') && (
          <StatCard
            label="Officers"
            value="Accounts"
            hint="Manage officer roles"
            icon={ShieldCheck}
            tone="slate"
            onClick={() => navigate('/mbmc/users')}
          />
        )}

        {/* Prominent All-in-One PDF Report Shortcut Card */}
        {hasPerm('REPORT_VIEW') && (
          <div
            onClick={() => navigate('/mbmc/reports')}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && navigate('/mbmc/reports')}
            style={{
              backgroundColor: '#F0FDFA',
              border: '1px solid #5EEAD4',
              borderRadius: '10px',
              padding: '15px 16px',
              display: 'flex',
              flexDirection: 'column',
              justifyContent: 'space-between',
              gap: '8px',
              cursor: 'pointer',
              boxShadow: '0 1px 2px rgba(15, 118, 110, 0.08)',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
              <span style={{ fontSize: '11.5px', fontWeight: 700, color: '#0F766E', textTransform: 'uppercase', letterSpacing: '0.03em' }}>
                PDF Reports
              </span>
              <Printer size={18} color="#0F766E" />
            </div>
            <div style={{ fontSize: '16px', fontWeight: 800, color: '#0F172A', lineHeight: 1.25 }}>
              Master PDF Report
            </div>
            <div style={{ fontSize: '12px', color: '#115E59', fontWeight: 600, display: 'flex', alignItems: 'center', gap: '5px' }}>
              <FileText size={13} />
              <span>Ward &amp; centre summary</span>
            </div>
          </div>
        )}
      </div>

      {/* Activity Chart & Priority Officer Actions */}
      {(showFieldTrend || showPriorityPanel) && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: '16px', marginBottom: '20px' }}>
          {showFieldTrend && (
            <Panel title="Daily Visits (14 Days)" subtitle="Completed & follow-up visits">
              {trend.length === 0 ? (
                <div style={{ fontSize: '13px', color: '#64748B', padding: '16px 0' }}>
                  No visits in last 14 days
                </div>
              ) : (
                <div style={{ overflowX: 'auto', paddingBottom: '4px' }}>
                  <div style={{ display: 'flex', alignItems: 'flex-end', gap: '6px', height: '168px', minWidth: '320px', paddingTop: '20px' }}>
                    {trend.map((d) => {
                      const c = Number(d.completed || 0);
                      const f = Number(d.followUpOrLocked || d.followuporlocked || 0);
                      const total = c + f;
                      const hPx = total > 0 ? Math.max(14, Math.round((total / maxTrend) * 112)) : 4;
                      return (
                        <div
                          key={d.date}
                          style={{
                            flex: 1,
                            height: '100%',
                            minWidth: '18px',
                            display: 'flex',
                            flexDirection: 'column',
                            alignItems: 'center',
                            justifyContent: 'flex-end',
                            gap: '4px',
                          }}
                        >
                          <span style={{ fontSize: '10px', fontWeight: 700, color: total > 0 ? '#0F172A' : '#94A3B8', lineHeight: 1 }}>
                            {total > 0 ? total : ''}
                          </span>
                          <div
                            title={`${d.date}: ${c} completed, ${f} follow-up`}
                            style={{
                              width: '100%',
                              maxWidth: '24px',
                              height: `${hPx}px`,
                              backgroundColor: total > 0 ? '#0F766E' : '#E2E8F0',
                              borderRadius: '4px 4px 0 0',
                            }}
                          />
                          <span style={{ fontSize: '9.5px', color: '#64748B', whiteSpace: 'nowrap' }}>{String(d.date).slice(5)}</span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </Panel>
          )}

          {showPriorityPanel && (
            <Panel title="Priority Alerts" subtitle="Needs quick action">
              {priorityActions.length === 0 ? (
                <div style={{ fontSize: '13px', color: '#15803D', fontWeight: 600, display: 'flex', alignItems: 'center', gap: '6px' }}>
                  <MapPin size={15} />
                  <span>No pending alerts</span>
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                  {priorityActions.map((item, i) => (
                    <div
                      key={i}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: '12px',
                        padding: '10px 12px',
                        borderRadius: '10px',
                        border: '1px solid #E2E8F0',
                        backgroundColor: '#F8FAFC',
                      }}
                    >
                      <div style={{ minWidth: 0 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap', marginBottom: '4px' }}>
                          <StatusBadge label={item.severity} />
                          <span style={{ fontSize: '11.5px', fontWeight: 700, color: '#475569' }}>
                            {humanStatusLabel(item.category)}
                          </span>
                        </div>
                        <div style={{ fontSize: '13px', fontWeight: 600, color: '#0F172A' }}>{item.title}</div>
                      </div>
                      <button type="button" onClick={() => navigate(item.actionRoute)} style={mbmcBtnStyle('secondary')}>
                        Open
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </Panel>
          )}
        </div>
      )}

      {/* Health Centre Coverage */}
      {hasPerm('ORG_VIEW') && (
        <Panel title="Centre Coverage" subtitle="ASHAs, families & due visits" noPadding>
          <DataTable
            paginate={false}
            columns={[
              { key: 'name', label: 'Centre', render: (r) => <strong>{r.name}</strong> },
              { key: 'facilityType', label: 'Type', render: (r) => <StatusBadge label={r.facilityType} tone="slate" /> },
              { key: 'ashaCount', label: 'ASHAs', align: 'right' },
              { key: 'householdCount', label: 'Families', align: 'right' },
              {
                key: 'householdsDue',
                label: 'Due Visits',
                align: 'right',
                render: (r) =>
                  Number(r.householdsDue || 0) > 0 ? (
                    <StatusBadge label={r.householdsDue} tone="red" raw />
                  ) : (
                    <span style={{ color: '#64748B' }}>0</span>
                  ),
              },
            ]}
            rows={data?.facilityComparison || []}
          />
        </Panel>
      )}
    </div>
  );
}
