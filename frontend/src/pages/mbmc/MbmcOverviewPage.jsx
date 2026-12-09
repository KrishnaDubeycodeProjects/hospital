import React, { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  AlertTriangle,
  Building2,
  ClipboardList,
  Clock,
  FileText,
  Home,
  RefreshCw,
  ShieldAlert,
  UserCheck,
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
  const { selectedFacilityId, facilities, hasPerm } = useMbmc();
  const navigate = useNavigate();
  const [data, setData] = useState(null);
  const [serviceAreaCount, setServiceAreaCount] = useState(0);
  const [recentAudit, setRecentAudit] = useState([]);
  const [docCount, setDocCount] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [ovRes, orgRes, auditRes, docsRes] = await Promise.allSettled([
        mbmcApi.overview(selectedFacilityId),
        hasPerm('ORG_VIEW') ? mbmcApi.orgTree() : Promise.resolve(null),
        hasPerm('AUDIT_VIEW') ? mbmcApi.auditLogs({ limit: 8 }) : Promise.resolve([]),
        hasPerm('DOCUMENT_VIEW') ? mbmcApi.listDocuments({ facilityId: selectedFacilityId || undefined, size: 1 }) : Promise.resolve(null),
      ]);

      if (ovRes.status === 'fulfilled') {
        setData(ovRes.value);
      } else {
        setError(ovRes.reason?.message || 'Unable to load overview');
      }
      if (orgRes.status === 'fulfilled' && orgRes.value) {
        setServiceAreaCount((orgRes.value.serviceAreas || []).length);
      }
      if (auditRes.status === 'fulfilled' && Array.isArray(auditRes.value)) {
        setRecentAudit(auditRes.value);
      }
      if (docsRes.status === 'fulfilled' && docsRes.value) {
        setDocCount(docsRes.value.total ?? 0);
      }
    } finally {
      setLoading(false);
    }
  }, [selectedFacilityId, hasPerm]);

  useEffect(() => {
    load();
  }, [load]);

  if (loading && !data) return <LoadingBlock text="Loading MBMC overview..." />;

  const kpis = data?.kpis || {};
  const trend = data?.dailyTrend || [];
  const maxTrend = Math.max(1, ...trend.map((d) => Number(d.completed || 0) + Number(d.followUpOrLocked || 0)));
  const dueOrOverdue = Number(kpis.assignmentsDueToday || 0) + Number(kpis.overdueAssignments || 0);
  const syncIssuesCount = (data?.actionQueue || []).length;

  return (
    <div>
      <PageHeader
        title="Public Health Overview"
        subtitle="Click any summary metric to open the filtered register directly."
        actions={
          <button type="button" onClick={load} style={mbmcBtnStyle('secondary')}>
            <RefreshCw size={14} />
            <span>Refresh</span>
          </button>
        }
      />

      {error && (
        <NoticeBanner tone="error" title="Overview Unavailable" action={
          <button type="button" onClick={load} style={mbmcBtnStyle('secondary')}>Retry</button>
        }>
          {error}
        </NoticeBanner>
      )}

      {/* Meaningful Actionable Metrics */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(205px, 1fr))', gap: '12px', marginBottom: '20px' }}>
        <StatCard
          label="Active Workers"
          value={kpis.activeAshas}
          hint={`of ${kpis.totalAshas ?? 0} registered ASHAs`}
          icon={UserCheck}
          tone="teal"
          onClick={() => hasPerm('ASHA_VIEW') && navigate('/mbmc/ashas?status=ACTIVE')}
        />
        <StatCard
          label="Areas & Units"
          value={facilities.length}
          hint={`${serviceAreaCount} local service areas`}
          icon={Building2}
          tone="blue"
          onClick={() => hasPerm('ORG_VIEW') && navigate('/mbmc/organisation')}
        />
        <StatCard
          label="Registered Families"
          value={kpis.householdsCovered}
          hint="Active household registry"
          icon={Home}
          tone="green"
          onClick={() => hasPerm('HOUSEHOLD_VIEW') && navigate('/mbmc/households')}
        />
        <StatCard
          label="Due / Overdue Activities"
          value={dueOrOverdue}
          hint={`${kpis.overdueAssignments ?? 0} overdue · ${kpis.assignmentsDueToday ?? 0} due today`}
          icon={ClipboardList}
          tone={Number(kpis.overdueAssignments) > 0 ? 'red' : 'slate'}
          onClick={() => hasPerm('ASSIGNMENT_VIEW') && navigate('/mbmc/assignments?status=OVERDUE')}
        />
        <StatCard
          label="Records Needing Review"
          value={kpis.pendingReviews}
          hint="Field visits awaiting verification"
          icon={Clock}
          tone={Number(kpis.pendingReviews) > 0 ? 'amber' : 'slate'}
          onClick={() => hasPerm('VISIT_MONITOR_VIEW') && navigate('/mbmc/visits?reviewStatus=PENDING_VERIFICATION')}
        />
        <StatCard
          label="Sync & Priority Issues"
          value={syncIssuesCount}
          hint={`${kpis.highRiskPregnancies ?? 0} high-risk pregnancies tracked`}
          icon={ShieldAlert}
          tone={syncIssuesCount > 0 ? 'amber' : 'green'}
          onClick={() => hasPerm('VISIT_MONITOR_VIEW') && navigate('/mbmc/visits')}
        />
        {hasPerm('DOCUMENT_VIEW') && (
          <StatCard
            label="Documents & Cards"
            value={docCount ?? '—'}
            hint="PDFs & field images"
            icon={FileText}
            tone="teal"
            onClick={() => navigate('/mbmc/documents')}
          />
        )}
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: '16px', marginBottom: '20px' }}>
        <Panel title="14-Day Field Visit Activity" subtitle="Completed vs follow-up visits received from field devices">
          {trend.length === 0 ? (
            <div style={{ fontSize: '13px', color: '#64748B', padding: '16px 0' }}>
              No field visits recorded in the last 14 days for the selected facility scope.
            </div>
          ) : (
            <div style={{ display: 'flex', alignItems: 'flex-end', gap: '8px', height: '148px', paddingTop: '12px' }}>
              {trend.map((d) => {
                const c = Number(d.completed || 0);
                const f = Number(d.followUpOrLocked || 0);
                const total = c + f;
                const hPct = Math.max(8, Math.round((total / maxTrend) * 100));
                return (
                  <div key={d.date} style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '4px' }}>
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

        <Panel title="Items Needing Attention" subtitle="Direct links to records requiring follow-up">
          {(data?.actionQueue || []).length === 0 ? (
            <div style={{ fontSize: '13px', color: '#15803D', fontWeight: 600 }}>All queues are up to date.</div>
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
                      <span style={{ fontSize: '11.5px', fontWeight: 700, color: '#475569' }}>
                        {String(item.category || '').replace(/_/g, ' ')}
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

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(340px, 1fr))', gap: '16px' }}>
        <Panel
          title="Facility Coverage Summary"
          subtitle={`Last refreshed: ${fmtDateTime(data?.dataFreshnessAt)}`}
          noPadding
        >
          <DataTable
            paginate={false}
            columns={[
              { key: 'name', label: 'Facility', render: (r) => <strong>{r.name}</strong> },
              { key: 'facilityType', label: 'Type', render: (r) => <StatusBadge label={r.facilityType} tone="slate" /> },
              { key: 'ashaCount', label: 'ASHAs', align: 'right' },
              { key: 'householdCount', label: 'Families', align: 'right' },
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

        {hasPerm('AUDIT_VIEW') && (
          <Panel
            title="Recent Admin Activity"
            subtitle="Latest recorded reviews, updates, and document actions"
            right={
              <button type="button" onClick={() => navigate('/mbmc/audit')} style={mbmcBtnStyle('secondary')}>
                View All
              </button>
            }
            noPadding
          >
            <DataTable
              paginate={false}
              emptyText="No recent admin activity recorded."
              columns={[
                { key: 'actorId', label: 'Staff Member', render: (r) => <strong>{r.actorId}</strong> },
                { key: 'action', label: 'Action', render: (r) => <StatusBadge label={r.action} tone="slate" /> },
                { key: 'createdAt', label: 'When', render: (r) => fmtDateTime(r.createdAt) },
              ]}
              rows={recentAudit}
            />
          </Panel>
        )}
      </div>

      <div style={{ marginTop: '16px' }}>
        <NoticeBanner tone="info" title="Baseline Data Notice">
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
            <AlertTriangle size={14} />
            Directory facility names, area boundaries, and demo incentive rates require formal confirmation from MBMC Public Health &amp; Finance authorities.
          </span>
        </NoticeBanner>
      </div>
    </div>
  );
}
