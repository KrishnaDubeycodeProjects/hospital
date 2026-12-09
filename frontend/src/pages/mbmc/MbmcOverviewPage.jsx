import React, { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  AlertTriangle,
  Award,
  CheckCircle2,
  ClipboardList,
  Home,
  RefreshCw,
  UserCheck,
  Clock,
} from 'lucide-react';
import { mbmcApi } from '../../api/mbmcClient';
import {
  DataTable,
  LoadingBlock,
  NoticeBanner,
  PageHeader,
  Panel,
  StatCard,
  StatusBadge,
  fmtDateTime,
  mbmcBtnStyle,
  useMbmc,
} from './mbmcUi';

export default function MbmcOverviewPage() {
  const { selectedFacilityId, hasPerm } = useMbmc();
  const navigate = useNavigate();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await mbmcApi.overview(selectedFacilityId);
      setData(res);
    } catch (e) {
      setError(e.message || 'Unable to load overview');
    } finally {
      setLoading(false);
    }
  }, [selectedFacilityId]);

  useEffect(() => {
    load();
  }, [load]);

  if (loading && !data) return <LoadingBlock />;
  const kpis = data?.kpis || {};
  const trend = data?.dailyTrend || [];
  const maxTrend = Math.max(1, ...trend.map((d) => Number(d.completed || 0) + Number(d.followUpOrLocked || 0)));

  return (
    <div>
      <PageHeader
        title="Public Health Command Centre"
        subtitle="Operational visibility across MBMC facilities, ASHA field activity, assignments, verification queues, and high-priority follow-ups."
        actions={
          <button type="button" onClick={load} style={mbmcBtnStyle('secondary')}>
            <RefreshCw size={14} />
            <span>Refresh</span>
          </button>
        }
      />

      <NoticeBanner tone="info" title="Baseline Governance Notice">
        Directory facility names, baseline Prabhag groupings, and demo incentive rates require formal confirmation from MBMC Public Health &amp; Finance authorities before statutory deployment. GPS/dashboard records never substitute for clinical verification.
      </NoticeBanner>

      {error && <NoticeBanner tone="error">{error}</NoticeBanner>}

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: '14px', marginBottom: '20px' }}>
        <StatCard
          label="Active ASHAs"
          value={kpis.activeAshas}
          hint={`of ${kpis.totalAshas ?? 0} registered workers`}
          icon={UserCheck}
          tone="teal"
          onClick={() => hasPerm('ASHA_VIEW') && navigate('/mbmc/ashas')}
        />
        <StatCard
          label="Households Covered"
          value={kpis.householdsCovered}
          hint="Active ASHA registry"
          icon={Home}
          tone="blue"
          onClick={() => hasPerm('HOUSEHOLD_VIEW') && navigate('/mbmc/households')}
        />
        <StatCard
          label="Assignments Due Today"
          value={kpis.assignmentsDueToday}
          hint={`${kpis.overdueAssignments ?? 0} overdue`}
          icon={ClipboardList}
          tone={Number(kpis.overdueAssignments) > 0 ? 'red' : 'slate'}
          onClick={() => hasPerm('ASSIGNMENT_VIEW') && navigate('/mbmc/assignments')}
        />
        <StatCard
          label="Completed Visits (30d)"
          value={kpis.completedVisits30d}
          hint="Synced mobile field visits"
          icon={CheckCircle2}
          tone="green"
          onClick={() => hasPerm('VISIT_MONITOR_VIEW') && navigate('/mbmc/visits')}
        />
        <StatCard
          label="Pending Reviews"
          value={kpis.pendingReviews}
          hint="Awaiting supervisor verification"
          icon={Clock}
          tone="amber"
          onClick={() => hasPerm('VISIT_MONITOR_VIEW') && navigate('/mbmc/visits')}
        />
        <StatCard
          label="High-Risk Pregnancies"
          value={kpis.highRiskPregnancies}
          hint="Clinician-flagged HRP cohort"
          icon={AlertTriangle}
          tone={Number(kpis.highRiskPregnancies) > 0 ? 'red' : 'slate'}
          onClick={() => hasPerm('PROGRAMME_MCH_VIEW') && navigate('/mbmc/programmes/mch')}
        />
        <StatCard
          label="Pending Incentive Claims"
          value={kpis.pendingIncentiveClaims}
          hint="Draft / verified / MO approval"
          icon={Award}
          tone="slate"
          onClick={() => hasPerm('INCENTIVE_VIEW') && navigate('/mbmc/incentives')}
        />
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(360px, 1fr))', gap: '18px', marginBottom: '20px' }}>
        <Panel title="14-Day Field Visit Activity" subtitle="Completed vs Follow-up / Locked visits synced from mobile">
          {trend.length === 0 ? (
            <div style={{ fontSize: '13px', color: '#64748B', padding: '16px 0' }}>
              No visit logs recorded in the last 14 days for the selected scope.
            </div>
          ) : (
            <div style={{ display: 'flex', alignItems: 'flex-end', gap: '8px', height: '150px', paddingTop: '12px' }}>
              {trend.map((d) => {
                const c = Number(d.completed || 0);
                const f = Number(d.followUpOrLocked || 0);
                const total = c + f;
                const hPct = Math.max(6, Math.round((total / maxTrend) * 100));
                return (
                  <div key={d.date} style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '4px' }}>
                    <div title={`${d.date}: ${c} completed, ${f} other`} style={{ width: '100%', maxWidth: '28px', height: `${hPct}%`, backgroundColor: '#0F766E', borderRadius: '4px 4px 0 0' }} />
                    <span style={{ fontSize: '10px', color: '#64748B' }}>{String(d.date).slice(5)}</span>
                  </div>
                );
              })}
            </div>
          )}
        </Panel>

        <Panel title="Actionable Escalation Queue" subtitle="Operational triggers requiring supervisor review">
          {(data?.actionQueue || []).length === 0 ? (
            <div style={{ fontSize: '13px', color: '#15803D', fontWeight: 600 }}>All operational queues are clear.</div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
              {data.actionQueue.map((item, i) => (
                <div
                  key={i}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: '12px',
                    padding: '10px 12px',
                    borderRadius: '8px',
                    border: '1px solid #E2E8F0',
                    backgroundColor: '#F8FAFC',
                  }}
                >
                  <div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '2px' }}>
                      <StatusBadge label={item.severity} />
                      <span style={{ fontSize: '12px', fontWeight: 700, color: '#475569' }}>{item.category}</span>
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

      <Panel
        title="Facility-Wise Operational Comparison"
        subtitle={`Last refreshed: ${fmtDateTime(data?.dataFreshnessAt)}`}
        noPadding
      >
        <DataTable
          columns={[
            { key: 'name', label: 'Facility', render: (r) => <strong>{r.name}</strong> },
            { key: 'facilityType', label: 'Type', render: (r) => <StatusBadge label={r.facilityType} tone="slate" /> },
            { key: 'ashaCount', label: 'ASHAs', align: 'right' },
            { key: 'householdCount', label: 'Households', align: 'right' },
            { key: 'completedAssignments', label: 'Completed Tasks', align: 'right' },
            {
              key: 'overdueAssignments',
              label: 'Overdue',
              align: 'right',
              render: (r) =>
                Number(r.overdueAssignments) > 0 ? (
                  <StatusBadge label={r.overdueAssignments} tone="red" />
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
