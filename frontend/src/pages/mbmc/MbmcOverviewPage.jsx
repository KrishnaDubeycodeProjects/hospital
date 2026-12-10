import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Award,
  Baby,
  CheckCheck,
  ClipboardList,
  Clock,
  FileText,
  Home,
  MapPin,
  Printer,
  RefreshCw,
} from 'lucide-react';
import { mbmcApi } from '../../api/mbmcClient';
import { useToast } from '../../context/ToastContext';
import { humanStatusLabel } from './mbmcHelpers';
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

function isTodayIso(val) {
  if (!val) return false;
  const d = new Date(val);
  if (Number.isNaN(d.getTime())) return false;
  const now = new Date();
  return (
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate()
  );
}

export default function MbmcOverviewPage() {
  const { selectedFacilityId, hasPerm } = useMbmc();
  const navigate = useNavigate();
  const toast = useToast();

  const [data, setData] = useState(null);
  const [workers, setWorkers] = useState(null);
  const [loading, setLoading] = useState(true);
  const [confirmingAll, setConfirmingAll] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [ovRes, ashaRes] = await Promise.allSettled([
        mbmcApi.overview(selectedFacilityId),
        hasPerm('ASHA_VIEW')
          ? mbmcApi.listAshas(selectedFacilityId ? { facilityId: selectedFacilityId } : undefined)
          : Promise.resolve(null),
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
    } finally {
      setLoading(false);
    }
  }, [selectedFacilityId, hasPerm]);

  useEffect(() => {
    load();
  }, [load]);

  async function handleConfirmAll(e) {
    e.stopPropagation();
    setConfirmingAll(true);
    try {
      const res = await mbmcApi.confirmAllVisits({
        facilityId: selectedFacilityId || undefined,
      });
      const count = res?.confirmedCount ?? res?.updated ?? '';
      toast.success(count ? `Confirmed ${count} pending visits` : 'All pending field work confirmed');
      await load();
    } catch (err) {
      toast.error(err.message || 'Could not confirm pending work');
    } finally {
      setConfirmingAll(false);
    }
  }

  const kpis = data?.kpis || {};

  const attendance = useMemo(() => {
    if (Array.isArray(workers)) {
      let present = 0;
      let onDuty = 0;
      let onLeave = 0;
      let offDuty = 0;
      for (const w of workers) {
        const st = String(w.availabilityStatus || 'ACTIVE').toUpperCase();
        if (w.isActive === false || st === 'INACTIVE' || st === 'OFF_DUTY') {
          offDuty += 1;
        } else if (st === 'ON_LEAVE' || st === 'TRAINING' || st === 'ABSENT') {
          onLeave += 1;
        } else if (st === 'PRESENT' || isTodayIso(w.lastSyncAt)) {
          present += 1;
        } else {
          onDuty += 1;
        }
      }
      return { present, onDuty, onLeave, offDuty };
    }
    const active = Number(kpis.activeAshas || 0);
    const total = Number(kpis.totalAshas || 0);
    return {
      present: 0,
      onDuty: active,
      onLeave: 0,
      offDuty: Math.max(0, total - active),
    };
  }, [workers, kpis.activeAshas, kpis.totalAshas]);

  if (loading && !data) return <LoadingBlock text="Loading health overview..." />;

  const trend = data?.dailyTrend || [];
  const maxTrend = Math.max(1, ...trend.map((d) => Number(d.completed || 0) + Number(d.followUpOrLocked || 0)));
  const dueOrOverdue = Number(kpis.assignmentsDueToday || 0) + Number(kpis.overdueAssignments || 0);
  const pendingReviews = Number(kpis.pendingReviews || 0);
  const priorityActions = data?.actionQueue || [];

  const attendancePills = [
    { label: 'Present', count: attendance.present, dot: '#15803D', bg: '#ECFDF5', border: '#A7F3D0', text: '#065F46', status: 'ACTIVE' },
    { label: 'On Duty', count: attendance.onDuty, dot: '#0F766E', bg: '#F0FDFA', border: '#99F6E4', text: '#115E59', status: 'ACTIVE' },
    { label: 'On Leave', count: attendance.onLeave, dot: '#D97706', bg: '#FFFBEB', border: '#FDE68A', text: '#92400E', status: 'ON_LEAVE' },
    { label: 'Off Duty', count: attendance.offDuty, dot: '#64748B', bg: '#F1F5F9', border: '#CBD5E1', text: '#334155', status: 'INACTIVE' },
  ];

  return (
    <div>
      <PageHeader
        title="Health Overview"
        subtitle="Daily summary across ASHA workers, families, and health centres."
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
      <div
        style={{
          backgroundColor: '#FFFFFF',
          border: '1px solid #E2E8F0',
          borderRadius: '12px',
          padding: '10px 14px',
          marginBottom: '14px',
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '10px',
          boxShadow: '0 1px 2px rgba(15, 23, 42, 0.04)',
        }}
      >
        <div style={{ fontSize: '12.5px', fontWeight: 700, color: '#334155' }}>
          Today&apos;s ASHA Attendance
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px' }}>
          {attendancePills.map((p) => (
            <button
              key={p.label}
              type="button"
              onClick={() => hasPerm('ASHA_VIEW') && navigate(`/mbmc/ashas?status=${p.status}`)}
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
                cursor: hasPerm('ASHA_VIEW') ? 'pointer' : 'default',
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

      {/* 50m GPS Auto-Confirm Reassurance Banner */}
      <NoticeBanner
        tone="success"
        title="Auto-Confirmed by 50m Location Lock"
        action={<StatusBadge label="Location Verified" tone="green" />}
      >
        Manual confirmation is not required for GPS-bound visits.
      </NoticeBanner>

      {/* Primary Actionable Cards */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(215px, 1fr))', gap: '12px', marginBottom: '20px' }}>
        {/* Pending Work to Confirm with quick Confirm All */}
        <div
          onClick={() => hasPerm('VISIT_MONITOR_VIEW') && navigate('/mbmc/visits')}
          role={hasPerm('VISIT_MONITOR_VIEW') ? 'button' : undefined}
          tabIndex={hasPerm('VISIT_MONITOR_VIEW') ? 0 : undefined}
          onKeyDown={
            hasPerm('VISIT_MONITOR_VIEW')
              ? (e) => (e.key === 'Enter' || e.key === ' ') && navigate('/mbmc/visits')
              : undefined
          }
          style={{
            backgroundColor: '#FFFFFF',
            border: '1px solid #E2E8F0',
            borderRadius: '10px',
            padding: '15px 16px',
            display: 'flex',
            flexDirection: 'column',
            gap: '6px',
            cursor: hasPerm('VISIT_MONITOR_VIEW') ? 'pointer' : 'default',
            boxShadow: '0 1px 2px rgba(15, 23, 42, 0.04)',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
            <span style={{ fontSize: '11.5px', fontWeight: 700, color: '#64748B', textTransform: 'uppercase', letterSpacing: '0.03em' }}>
              Pending Work to Confirm
            </span>
            <Clock size={16} color={pendingReviews > 0 ? '#B45309' : '#15803D'} />
          </div>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap' }}>
            <div style={{ fontSize: '25px', fontWeight: 800, color: pendingReviews > 0 ? '#B45309' : '#15803D', lineHeight: 1.15 }}>
              {pendingReviews}
            </div>
            {hasPerm('ASSIGNMENT_VERIFY') && pendingReviews > 0 && (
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
            {pendingReviews === 0 ? 'All field work confirmed' : 'Tap to review or confirm all'}
          </div>
        </div>

        <StatCard
          label="Healthcare Activities"
          value={dueOrOverdue}
          hint={`${kpis.overdueAssignments ?? 0} overdue · ${kpis.assignmentsDueToday ?? 0} due today`}
          icon={ClipboardList}
          tone={Number(kpis.overdueAssignments) > 0 ? 'red' : 'blue'}
          onClick={() => hasPerm('ASSIGNMENT_VIEW') && navigate('/mbmc/assignments')}
        />

        <StatCard
          label="Registered Families"
          value={kpis.householdsCovered ?? 0}
          hint="Covered households"
          icon={Home}
          tone="green"
          onClick={() => hasPerm('HOUSEHOLD_VIEW') && navigate('/mbmc/households')}
        />

        <StatCard
          label="Maternal & Child Care"
          value={kpis.highRiskPregnancies ?? 0}
          hint="High-risk mothers tracked"
          icon={Baby}
          tone={Number(kpis.highRiskPregnancies) > 0 ? 'amber' : 'teal'}
          onClick={() => hasPerm('PROGRAMME_MCH_VIEW') && navigate('/mbmc/programmes/mch')}
        />

        <StatCard
          label="Pending Incentives"
          value={kpis.pendingIncentiveClaims ?? 0}
          hint="Claims awaiting approval"
          icon={Award}
          tone={Number(kpis.pendingIncentiveClaims) > 0 ? 'amber' : 'slate'}
          onClick={() => hasPerm('INCENTIVE_VIEW') && navigate('/mbmc/incentives')}
        />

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
                Officer Reports
              </span>
              <Printer size={18} color="#0F766E" />
            </div>
            <div style={{ fontSize: '16px', fontWeight: 800, color: '#0F172A', lineHeight: 1.25 }}>
              Open All-in-One PDF Report
            </div>
            <div style={{ fontSize: '12px', color: '#115E59', fontWeight: 600, display: 'flex', alignItems: 'center', gap: '5px' }}>
              <FileText size={13} />
              <span>Print or save ward summary</span>
            </div>
          </div>
        )}
      </div>

      {/* Activity Chart & Priority Officer Actions */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: '16px', marginBottom: '20px' }}>
        <Panel title="Daily Field Visits (Last 14 Days)" subtitle="Completed visits and follow-ups recorded by ASHA workers">
          {trend.length === 0 ? (
            <div style={{ fontSize: '13px', color: '#64748B', padding: '16px 0' }}>
              No field visits recorded in the last 14 days.
            </div>
          ) : (
            <div style={{ display: 'flex', alignItems: 'flex-end', gap: '6px', height: '148px', paddingTop: '12px' }}>
              {trend.map((d) => {
                const c = Number(d.completed || 0);
                const f = Number(d.followUpOrLocked || 0);
                const total = c + f;
                const hPct = Math.max(8, Math.round((total / maxTrend) * 100));
                return (
                  <div key={d.date} style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '4px' }}>
                    <div
                      title={`${d.date}: ${c} completed, ${f} follow-up`}
                      style={{ width: '100%', maxWidth: '28px', height: `${hPct}%`, backgroundColor: '#0F766E', borderRadius: '4px 4px 0 0' }}
                    />
                    <span style={{ fontSize: '10px', color: '#64748B' }}>{String(d.date).slice(5)}</span>
                  </div>
                );
              })}
            </div>
          )}
        </Panel>

        <Panel title="Priority Officer Actions" subtitle="Records that need a quick check or action">
          {priorityActions.length === 0 ? (
            <div style={{ fontSize: '13px', color: '#15803D', fontWeight: 600, display: 'flex', alignItems: 'center', gap: '6px' }}>
              <MapPin size={15} />
              <span>All centres are up to date.</span>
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
      </div>

      {/* Health Centre Coverage */}
      <Panel title="Health Centre Coverage" subtitle="ASHA workers, families, and overdue work by centre" noPadding>
        <DataTable
          paginate={false}
          columns={[
            { key: 'name', label: 'Centre', render: (r) => <strong>{r.name}</strong> },
            { key: 'facilityType', label: 'Type', render: (r) => <StatusBadge label={r.facilityType} tone="slate" /> },
            { key: 'ashaCount', label: 'ASHAs', align: 'right' },
            { key: 'householdCount', label: 'Families', align: 'right' },
            {
              key: 'overdueAssignments',
              label: 'Overdue',
              align: 'right',
              render: (r) =>
                Number(r.overdueAssignments) > 0 ? (
                  <StatusBadge label={r.overdueAssignments} tone="red" raw />
                ) : (
                  <span style={{ color: '#64748B' }}>0</span>
                ),
            },
          ]}
          rows={data?.facilityComparison || []}
        />
      </Panel>
    </div>
  );
}
