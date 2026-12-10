/**
 * CHO sector overview & worker activity dashboard (bottom tab "Performance").
 *
 * Shows real operational numbers from GET /api/asha/cho/workers:
 *   - Active Workers, Families Covered, Visited (30d)
 *   - Completed Tasks, Open Tasks, Overdue
 *   - Pregnant Mothers, Children <= 5, Pending Referrals
 *   - Plain filters: All, Active, With Open Tasks
 */
import React, { useEffect, useMemo, useState } from 'react';
import { View, Text, StyleSheet, ActivityIndicator, ScrollView } from 'react-native';
import {
  Baby,
  CalendarClock,
  CircleCheck,
  ClipboardCheck,
  Clock,
  Download,
  HeartPulse,
  Home,
  MapPin,
  RefreshCw,
  Route,
  Users,
  type LucideIcon,
} from 'lucide-react-native';
import { SyncApi, ChoSectorWorker, ChoWorkerActivity, ChoDailyVisitsResponse } from '../api/syncApi';
import { useAuth } from '../context/AuthContext';
import { useLanguage } from '../context/LanguageContext';
import { downloadChoReport } from '../utils/choReport';
import { MiniColumnChart, StackedBarChart } from '../components/VisualCharts';
import {
  Screen,
  Card,
  SectionTitle,
  StatusPill,
  Button,
  Chips,
  Segmented,
  EmptyState,
  Sheet,
  SkeletonRows,
  IconBadge,
  color,
  radius,
  space,
  text,
  tonePalette,
  useTr,
  type Tone,
} from '../ui';

const fmtTime = (iso?: string | null) => {
  if (!iso) return '—';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '—';
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
};

const fmtDuration = (mins?: number | null) => {
  const m = Number(mins) || 0;
  if (m <= 0) return '0m';
  const h = Math.floor(m / 60);
  const rem = m % 60;
  return h > 0 ? `${h}h ${rem}m` : `${rem}m`;
};

const attendanceTone = (st?: string): Tone =>
  st === 'PRESENT' ? 'green' : st === 'OD' ? 'accent' : st === 'ABSENT' ? 'red' : 'neutral';

type Filter = 'all' | 'active' | 'open';

type WorkerSummary = ChoSectorWorker & {
  daysIdle: number | null;
  isActive: boolean;
};

const pct = (num: number, den: number) => (den > 0 ? Math.round((num / den) * 100) : 0);

function toWorkerSummary(w: ChoSectorWorker): WorkerSummary {
  const last = w.lastActive ? new Date(w.lastActive) : null;
  const daysIdle =
    last && !isNaN(last.getTime()) ? Math.max(0, Math.floor((Date.now() - last.getTime()) / 86400000)) : null;
  const isActive =
    (daysIdle != null && daysIdle <= 7) || w.attendanceStatus === 'PRESENT' || w.attendanceStatus === 'OD';
  return { ...w, daysIdle, isActive };
}

export const ChoPerformanceScreen: React.FC = () => {
  const tr = useTr();
  const [workers, setWorkers] = useState<ChoSectorWorker[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [filter, setFilter] = useState<Filter>('all');
  const [selected, setSelected] = useState<WorkerSummary | null>(null);
  const { user } = useAuth();
  const { language } = useLanguage();
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState(false);

  const load = async () => {
    setLoading(true);
    setError(false);
    try {
      setWorkers(await SyncApi.getChoSectorWorkers());
    } catch {
      setError(true);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const ashas = useMemo(
    () =>
      workers
        .filter((w) => String(w.role).toUpperCase() !== 'ANM')
        .map(toWorkerSummary)
        .sort((a, b) => b.familiesVisited30d - a.familiesVisited30d || b.tasksDone - a.tasksDone || a.name.localeCompare(b.name)),
    [workers],
  );

  const summary = useMemo(() => {
    const sum = (f: (w: WorkerSummary) => number) => ashas.reduce((s, w) => s + f(w), 0);
    return {
      activeWorkers: ashas.filter((w) => w.isActive).length,
      families: sum((w) => w.familyCount),
      visited30d: sum((w) => w.familiesVisited30d),
      tasksDone: sum((w) => w.tasksDone),
      tasksOpen: sum((w) => w.tasksOpen),
      overdue: sum((w) => w.tasksOverdue),
      pregnant: sum((w) => w.pregnantCount),
      children: sum((w) => w.childCount),
      pendingRef: sum((w) => w.pendingReferralCount),
      surveys30d: sum((w) => w.surveys30d),
      withOpenTasks: ashas.filter((w) => w.tasksOpen > 0).length,
    };
  }, [ashas]);

  const visible =
    filter === 'active'
      ? ashas.filter((w) => w.isActive)
      : filter === 'open'
      ? ashas.filter((w) => w.tasksOpen > 0)
      : ashas;

  const idleLabel = (d: number | null) =>
    d == null
      ? tr('No activity', 'कोणतीही क्रिया नाही')
      : d === 0
      ? tr('Active today', 'आज सक्रिय')
      : d === 1
      ? tr('Active yesterday', 'काल सक्रिय')
      : tr(`${d} days ago`, `${d} दिवसांपूर्वी`);

  const attLabel = (st?: string) =>
    st === 'PRESENT'
      ? tr('Present', 'हजर')
      : st === 'OD'
      ? tr('On Duty', 'ऑन ड्युटी')
      : st === 'ABSENT'
      ? tr('Absent', 'गैरहजर')
      : tr('Not marked', 'नोंद नाही');

  const handleDownload = async () => {
    setExporting(true);
    setExportError(false);
    try {
      await downloadChoReport(
        ashas.map((w) => ({
          name: w.name,
          village: w.villageName || '',
          phone: w.phone,
          families: w.familyCount,
          visited30d: w.familiesVisited30d,
          coverage: pct(w.familiesVisited30d, w.familyCount),
          surveys30d: w.surveys30d,
          surveys7d: w.surveys7d,
          tasksDone: w.tasksDone,
          tasksOpen: w.tasksOpen,
          tasksOverdue: w.tasksOverdue,
          pendingReferrals: w.pendingReferralCount,
          pregnant: w.pregnantCount,
          ncd: w.ncdCount,
          children: w.childCount,
          lastActive: idleLabel(w.daysIdle),
          inactive: !w.isActive,
          score: pct(w.familiesVisited30d, w.familyCount),
          grade: '',
        })),
        {
          lang: language === 'mr' ? 'mr' : 'en',
          choName: user?.name || '',
          block: user?.blockName,
          district: user?.districtName,
          generatedAt: new Date(),
          avgScore: pct(summary.visited30d, summary.families),
          avgGrade: '',
          active: `${summary.activeWorkers}/${ashas.length}`,
          coverage: `${pct(summary.visited30d, summary.families)}%`,
          surveys30d: summary.surveys30d,
          pendingReferrals: summary.pendingRef,
          overdue: summary.overdue,
        },
      );
    } catch {
      setExportError(true);
    } finally {
      setExporting(false);
    }
  };

  if (loading && workers.length === 0) {
    return (
      <Screen>
        <SkeletonRows count={6} />
      </Screen>
    );
  }

  return (
    <Screen>
      {/* ---- Sector summary hero (real numbers only) ---- */}
      <View style={styles.hero}>
        <View style={styles.heroTop}>
          <View style={styles.flex}>
            <Text style={styles.heroKicker}>{tr('Sector Summary', 'सेक्टर सारांश')}</Text>
            <Text style={styles.heroTitle}>{tr('Field Activity & Tasks', 'फील्ड कामकाज व कामे')}</Text>
          </View>
          <Button label={tr('Refresh', 'रिफ्रेश')} icon={RefreshCw} variant="secondary" loading={loading} onPress={load} />
        </View>
        <View style={styles.heroStats}>
          <HeroStat value={`${summary.activeWorkers}/${ashas.length}`} label={tr('Active Workers', 'सक्रिय आशा')} />
          <HeroStat value={summary.families} label={tr('Families Covered', 'एकूण कुटुंबे')} />
          <HeroStat value={summary.visited30d} label={tr('Visited (30d)', 'भेटी (३० दिवस)')} />
        </View>
      </View>

      {error ? (
        <Card tone="amber">
          <Text style={text.body}>{tr('Data not loaded', 'डेटा लोड झाला नाही')}</Text>
          <Button label={tr('Try again', 'पुन्हा प्रयत्न करा')} icon={RefreshCw} variant="secondary" onPress={load} />
        </Card>
      ) : null}

      {/* ---- Real-number KPI grid ---- */}
      <View style={styles.grid}>
        <Kpi icon={CircleCheck} tone="green" value={summary.tasksDone} label={tr('Completed Tasks', 'पूर्ण कामे')} />
        <Kpi
          icon={ClipboardCheck}
          tone={summary.tasksOpen > 0 ? 'accent' : 'neutral'}
          value={summary.tasksOpen}
          label={tr('Open Tasks', 'खुली कामे')}
        />
        <Kpi
          icon={CalendarClock}
          tone={summary.overdue > 0 ? 'red' : 'neutral'}
          value={summary.overdue}
          label={tr('Overdue', 'थकीत')}
        />
        <Kpi icon={HeartPulse} tone="red" value={summary.pregnant} label={tr('Pregnant Mothers', 'गर्भवती माता')} />
        <Kpi icon={Baby} tone="accent" value={summary.children} label={tr('Children <= 5', 'बालके <= ५')} />
        <Kpi
          icon={Route}
          tone={summary.pendingRef > 0 ? 'amber' : 'neutral'}
          value={summary.pendingRef}
          label={tr('Pending Referrals', 'प्रलंबित रेफरल')}
        />
      </View>

      {/* ---- Visual Beneficiary & Tasks Charts ---- */}
      <MiniColumnChart
        title={tr('Priority Care Counts', 'प्राधान्य लाभार्थी संख्या')}
        data={[
          { key: 'preg', label: tr('Pregnant Mothers', 'गर्भवती'), value: summary.pregnant, tone: 'red' },
          { key: 'child', label: tr('Children <= 5', 'बालके <= ५'), value: summary.children, tone: 'accent' },
          { key: 'ref', label: tr('Pending Referrals', 'प्रलंबित रेफरल'), value: summary.pendingRef, tone: summary.pendingRef > 0 ? 'amber' : 'green' },
        ]}
      />

      {ashas.length > 0 ? (
        <StackedBarChart
          title={tr('Tasks Overview', 'कामांची स्थिती')}
          totalLabel={`${summary.tasksDone + summary.tasksOpen}`}
          segments={[
            { key: 'done', label: tr('Completed Tasks', 'पूर्ण कामे'), value: summary.tasksDone, tone: 'green', onPress: () => setFilter('all') },
            { key: 'open', label: tr('Open Tasks', 'खुली कामे'), value: summary.tasksOpen, tone: 'accent', onPress: () => setFilter('open') },
            { key: 'over', label: tr('Overdue', 'थकीत'), value: summary.overdue, tone: 'red', onPress: () => setFilter('open') },
          ]}
        />
      ) : null}

      {/* ---- Workers list ---- */}
      <SectionTitle label={tr('ASHA Workers', 'आशा कार्यकर्त्या')} count={visible.length} />
      <Button
        label={tr('Download report (PDF)', 'अहवाल डाउनलोड (PDF)')}
        icon={Download}
        variant="secondary"
        loading={exporting}
        disabled={ashas.length === 0}
        onPress={handleDownload}
      />
      {exportError ? (
        <Text style={[text.caption, { color: color.redText }]}>{tr('Report could not be created', 'अहवाल तयार झाला नाही')}</Text>
      ) : null}
      <Segmented
        options={[
          { key: 'all', label: tr('All', 'सर्व') },
          { key: 'active', label: `${tr('Active', 'सक्रिय')} (${summary.activeWorkers})` },
          { key: 'open', label: `${tr('With Open Tasks', 'खुली कामे')} (${summary.withOpenTasks})` },
        ]}
        value={filter}
        onChange={setFilter}
      />

      {!loading && !error && visible.length === 0 ? (
        <EmptyState icon={Users} title={tr('No ASHA workers match this filter', 'या फिल्टरसाठी कोणतीही आशा नाही')} />
      ) : null}

      <View style={styles.list}>
        {visible.map((w) => (
          <Card key={w.phone} onPress={() => setSelected(w)} accessibilityLabel={`${w.name} ${w.familiesVisited30d} ${w.familyCount}`}>
            <View style={styles.rowHead}>
              <IconBadge icon={Users} tone={w.isActive ? 'green' : 'neutral'} size="md" />
              <View style={styles.flex}>
                <Text style={text.heading} numberOfLines={1}>
                  {w.name}
                </Text>
                <View style={styles.inline}>
                  <MapPin size={13} color={color.muted} strokeWidth={2} />
                  <Text style={text.caption} numberOfLines={1}>
                    {w.villageName || '—'}
                  </Text>
                </View>
              </View>
              <StatusPill tone={attendanceTone(w.attendanceStatus)} label={attLabel(w.attendanceStatus)} />
            </View>

            <View style={styles.miniRow}>
              <Mini value={`${w.familiesVisited30d}/${w.familyCount}`} label={tr('Visited (30d)', 'भेटी (३० दिवस)')} />
              <Mini value={w.tasksDone} label={tr('Completed', 'पूर्ण')} tone="green" />
              <Mini value={w.tasksOpen} label={tr('Open Tasks', 'खुली कामे')} />
              <Mini value={w.tasksOverdue} label={tr('Overdue', 'थकीत')} tone={w.tasksOverdue > 0 ? 'red' : undefined} />
            </View>

            <View style={styles.footRow}>
              <View style={styles.inline}>
                <Clock size={13} color={w.daysIdle != null && w.daysIdle <= 2 ? color.green : color.muted} strokeWidth={2} />
                <Text style={[text.micro, w.daysIdle != null && w.daysIdle <= 2 && { color: color.greenText }]}>
                  {w.firstCheckIn ? `${fmtTime(w.firstCheckIn)}–${fmtTime(w.latestTimestamp)}` : idleLabel(w.daysIdle)}
                </Text>
              </View>
              <StatusPill
                tone={(w.completedFlatsToday || 0) > 0 ? 'green' : 'neutral'}
                label={`${w.completedFlatsToday || 0}/${w.familyCount} ${tr('Flats', 'फ्लॅट')}`}
              />
              {w.pendingReferralCount > 0 ? (
                <StatusPill tone="amber" icon={Route} label={`${w.pendingReferralCount} ${tr('Referrals', 'रेफरल')}`} />
              ) : null}
            </View>
            <View style={styles.dailySubRow}>
              <Text style={text.micro}>
                {tr('Pregnant', 'गर्भवती')}: {w.pregnantCount} · {tr('Children <= 5', 'बालके <= ५')}: {w.childCount} ·{' '}
                {tr('Duration', 'फील्ड वेळ')}: {fmtDuration(w.totalFieldMinsToday)}
              </Text>
            </View>
          </Card>
        ))}
      </View>

      <WorkerSheet
        worker={selected}
        onClose={() => setSelected(null)}
        idleLabel={idleLabel}
        attLabel={attLabel}
        onAttendanceSaved={(phone, status) => {
          setWorkers((prev) => prev.map((x) => (x.phone === phone ? { ...x, attendanceStatus: status, attendanceSource: 'MANUAL' } : x)));
          setSelected((prev) => (prev && prev.phone === phone ? { ...prev, attendanceStatus: status, attendanceSource: 'MANUAL', isActive: status === 'PRESENT' || status === 'OD' || (prev.daysIdle != null && prev.daysIdle <= 7) } : prev));
        }}
      />
    </Screen>
  );
};

// ---------------------------------------------------------------------------------------------
// Worker detail
// ---------------------------------------------------------------------------------------------

const WorkerSheet: React.FC<{
  worker: WorkerSummary | null;
  onClose: () => void;
  idleLabel: (d: number | null) => string;
  attLabel: (st?: string) => string;
  onAttendanceSaved: (phone: string, status: 'PRESENT' | 'OD' | 'ABSENT') => void;
}> = ({ worker, onClose, idleLabel, attLabel, onAttendanceSaved }) => {
  const tr = useTr();
  const [activity, setActivity] = useState<ChoWorkerActivity | null>(null);
  const [dailyVisits, setDailyVisits] = useState<ChoDailyVisitsResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const [savingAtt, setSavingAtt] = useState(false);

  useEffect(() => {
    if (!worker) return;
    let alive = true;
    setActivity(null);
    setDailyVisits(null);
    setFailed(false);
    setLoading(true);
    Promise.all([
      SyncApi.getChoWorkerActivity(worker.phone),
      SyncApi.getChoWorkerDailyVisits(worker.phone).catch(() => null),
    ])
      .then(([a, dv]) => {
        if (!alive) return;
        setActivity(a);
        setDailyVisits(dv);
      })
      .catch(() => alive && setFailed(true))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [worker?.phone]);

  const handleSetAttendance = async (status: 'PRESENT' | 'OD' | 'ABSENT') => {
    if (!worker || savingAtt) return;
    setSavingAtt(true);
    try {
      const ok = await SyncApi.markChoWorkerAttendance(worker.phone, status);
      if (ok) {
        onAttendanceSaved(worker.phone, status);
        const dv = await SyncApi.getChoWorkerDailyVisits(worker.phone).catch(() => null);
        if (dv) setDailyVisits(dv);
      }
    } finally {
      setSavingAtt(false);
    }
  };

  const catLabel = (kind: string, cat: string) => {
    if (kind === 'SURVEY') {
      if (cat === 'PREGNANCY') return tr('Pregnancy survey', 'गर्भधारणा सर्वे');
      if (cat === 'DISEASE') return tr('NCD survey', 'एनसीडी सर्वे');
      if (cat === 'CHILD') return tr('Child survey', 'बालक सर्वे');
      return tr('Surveys', 'सर्वे');
    }
    if (cat.includes('REFERRAL')) return tr('Referrals', 'रेफरल');
    return tr('Follow-up', 'फॉलो-अप');
  };
  const statusPill = (status?: string | null) => {
    if (!status) return <StatusPill tone="green" icon={CircleCheck} label={tr('Recorded', 'नोंद')} />;
    if (status === 'COMPLETED') return <StatusPill tone="green" icon={CircleCheck} label={tr('Done', 'पूर्ण')} />;
    if (status === 'APPROVED_CHO') return <StatusPill tone="accent" icon={CircleCheck} label={tr('Approved', 'मंजूर')} />;
    return <StatusPill tone="amber" icon={Clock} label={tr('Pending', 'प्रलंबित')} />;
  };
  const fmtDate = (iso: string) => {
    const d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}`;
  };

  if (!worker) return null;
  const maxDay = Math.max(1, ...(activity?.daily || []).map((d) => d.surveys + d.tasksDone));

  return (
    <Sheet visible onClose={onClose} title={worker.name} closeLabel={tr('Close', 'बंद करा')}>
      <ScrollView style={styles.sheetScroll} contentContainerStyle={styles.sheetBody}>
        <View style={styles.inline}>
          <MapPin size={14} color={color.muted} strokeWidth={2} />
          <Text style={[text.caption, styles.flex]}>{worker.villageName || '—'}</Text>
          <Clock size={14} color={color.muted} strokeWidth={2} />
          <Text style={text.caption}>{idleLabel(worker.daysIdle)}</Text>
        </View>

        {/* Real work numbers */}
        <View style={styles.grid}>
          <Kpi icon={Home} tone="accent" value={worker.familyCount} label={tr('Families Covered', 'एकूण कुटुंबे')} />
          <Kpi icon={ClipboardCheck} tone="green" value={worker.familiesVisited30d} label={tr('Visited (30d)', 'भेटी (३० दिवस)')} />
          <Kpi icon={CircleCheck} tone="green" value={worker.tasksDone} label={tr('Completed Tasks', 'पूर्ण कामे')} />
          <Kpi
            icon={CalendarClock}
            tone={worker.tasksOverdue > 0 ? 'red' : 'neutral'}
            value={`${worker.tasksOpen} / ${worker.tasksOverdue}`}
            label={tr('Open / Overdue', 'खुली / थकीत')}
          />
        </View>

        {/* Attendance & Manual OD Override */}
        <Card>
          <View style={styles.inline}>
            <Text style={[text.label, styles.flex]}>{tr('Attendance / On Duty', 'आजची हजेरी / ऑन ड्युटी')}</Text>
            <StatusPill tone={attendanceTone(worker.attendanceStatus)} label={attLabel(worker.attendanceStatus)} />
          </View>
          <Text style={text.micro}>
            {tr('First check-in', 'चेक-इन')}: {fmtTime(worker.firstCheckIn)} · {tr('Latest', 'शेवटचा')}: {fmtTime(worker.latestTimestamp)} ·{' '}
            {tr('Duration', 'फील्ड वेळ')}: {fmtDuration(worker.totalFieldMinsToday)}
          </Text>
          <View style={styles.attChipsWrap}>
            <Chips
              value={(worker.attendanceStatus as 'PRESENT' | 'OD' | 'ABSENT') || 'PRESENT'}
              onChange={(st) => !savingAtt && handleSetAttendance(st)}
              options={[
                { key: 'PRESENT', label: tr('Present', 'हजर'), tone: 'green' },
                { key: 'OD', label: tr('On Duty', 'ऑन ड्युटी'), tone: 'accent' },
                { key: 'ABSENT', label: tr('Absent', 'गैरहजर'), tone: 'red' },
              ]}
            />
          </View>
        </Card>

        {/* Flat-by-flat daily visit log breakdown */}
        <Text style={text.label}>{tr('Today flat visits', 'आजच्या फ्लॅट भेटी')} ({dailyVisits?.visits?.length || 0})</Text>
        {dailyVisits && dailyVisits.visits.length > 0 ? (
          <View style={styles.trail}>
            {dailyVisits.visits.map((v) => (
              <View key={v.id} style={styles.trailRow}>
                <View style={[styles.trailDot, { backgroundColor: v.visitStatus === 'Completed' ? color.green : v.visitStatus === 'Follow-up Needed' ? color.red : color.amber }]} />
                <View style={styles.flex}>
                  <Text style={text.body} numberOfLines={1}>
                    {[v.buildingName, v.wing ? `W-${v.wing}` : null, v.flatUnitNumber || '—'].filter(Boolean).join(' · ')}
                    {v.headName ? ` • ${v.headName}` : ''}
                  </Text>
                  <Text style={text.micro} numberOfLines={1}>
                    {fmtTime(v.startTime)}–{fmtTime(v.endTime)} ({fmtDuration(v.durationMins)})
                    {v.outcome ? ` · ${v.outcome}` : ''}
                  </Text>
                </View>
                <StatusPill tone={v.visitStatus === 'Completed' ? 'green' : v.visitStatus === 'Follow-up Needed' ? 'red' : 'amber'} label={v.visitStatus} />
              </View>
            ))}
          </View>
        ) : (
          <Text style={text.caption}>{tr('No visits logged today', 'आज अद्याप कोणतीही भेट नोंद नाही')}</Text>
        )}

        <View style={styles.benefRow}>
          <Benef icon={HeartPulse} tone="red" value={worker.pregnantCount} label={tr('Pregnant Mothers', 'गर्भवती माता')} />
          <Benef icon={Baby} tone="accent" value={worker.childCount} label={tr('Children <= 5', 'बालके <= ५')} />
          <Benef icon={Route} tone={worker.pendingReferralCount > 0 ? 'amber' : 'neutral'} value={worker.pendingReferralCount} label={tr('Pending Referrals', 'प्रलंबित रेफरल')} />
        </View>

        {/* 14-day chart */}
        <Text style={text.label}>{tr('Last 14 days', 'मागील 14 दिवस')}</Text>
        {loading ? (
          <ActivityIndicator color={color.accent} />
        ) : failed ? (
          <Text style={text.caption}>{tr('Activity not loaded', 'क्रिया लोड झाली नाही')}</Text>
        ) : (
          <View style={styles.chart} accessibilityLabel={tr('Daily activity', 'दैनिक क्रिया')}>
            {(activity?.daily || []).map((d) => {
              const total = d.surveys + d.tasksDone;
              return (
                <View key={d.date} style={styles.chartCol}>
                  <Text style={styles.chartVal}>{total || ''}</Text>
                  <View style={styles.chartTrack}>
                    <View
                      style={[
                        styles.chartBar,
                        { height: `${Math.round((total / maxDay) * 100)}%`, backgroundColor: total ? color.accent : color.line },
                      ]}
                    />
                  </View>
                  <Text style={styles.chartDay}>{d.date.slice(8)}</Text>
                </View>
              );
            })}
          </View>
        )}

        {/* Recent trail */}
        {activity && activity.recent.length > 0 ? (
          <>
            <Text style={text.label}>{tr('Recent work', 'अलीकडील काम')}</Text>
            <View style={styles.trail}>
              {activity.recent.slice(0, 10).map((r, i) => (
                <View key={`${r.at}-${i}`} style={styles.trailRow}>
                  <View style={[styles.trailDot, { backgroundColor: r.kind === 'SURVEY' ? color.accent : color.amber }]} />
                  <View style={styles.flex}>
                    <Text style={text.body} numberOfLines={1}>
                      {catLabel(r.kind, r.category)} · {r.memberName || '—'}
                    </Text>
                    <Text style={text.micro} numberOfLines={1}>
                      {[fmtDate(r.at), r.houseNumber ? `${tr('House', 'घर')} ${r.houseNumber}` : null, r.villageName]
                        .filter(Boolean)
                        .join(' · ')}
                    </Text>
                  </View>
                  {statusPill(r.status)}
                </View>
              ))}
            </View>
          </>
        ) : null}
      </ScrollView>
    </Sheet>
  );
};

// ---------------------------------------------------------------------------------------------
// Small pieces
// ---------------------------------------------------------------------------------------------

const HeroStat: React.FC<{ value: number | string; label: string }> = ({ value, label }) => (
  <View style={styles.heroStat}>
    <Text style={styles.heroStatVal}>{value}</Text>
    <Text style={styles.heroStatLbl} numberOfLines={1}>
      {label}
    </Text>
  </View>
);

const Kpi: React.FC<{ icon: LucideIcon; tone: Tone; value: number | string; label: string }> = ({ icon, tone, value, label }) => {
  const p = tonePalette(tone);
  return (
    <View style={styles.kpiCell}>
      <View style={styles.kpi}>
        <IconBadge icon={icon} tone={tone} size="sm" />
        <Text style={[text.display, { color: tone === 'neutral' ? color.ink : p.fg }]}>{value}</Text>
        <Text style={text.caption} numberOfLines={1}>
          {label}
        </Text>
      </View>
    </View>
  );
};

const Benef: React.FC<{ icon: LucideIcon; tone: Tone; value: number; label: string }> = ({ icon: Icon, tone, value, label }) => {
  const p = tonePalette(tone);
  return (
    <View style={[styles.benef, { backgroundColor: p.bg, borderColor: p.line }]}>
      <Icon size={18} color={p.fg} strokeWidth={2} />
      <Text style={[text.heading, { color: tone === 'neutral' ? color.ink : p.text }]}>{value}</Text>
      <Text style={text.micro} numberOfLines={1}>
        {label}
      </Text>
    </View>
  );
};

const Mini: React.FC<{ value: number | string; label: string; tone?: Tone }> = ({ value, label, tone }) => (
  <View style={styles.mini}>
    <Text style={[text.label, tone ? { color: tonePalette(tone).fg } : null]}>{value}</Text>
    <Text style={styles.miniLbl} numberOfLines={1}>
      {label}
    </Text>
  </View>
);

const styles = StyleSheet.create({
  flex: { flex: 1 },
  inline: { flexDirection: 'row', alignItems: 'center', gap: space.xs },
  list: { gap: space.md },

  // Hero
  hero: { backgroundColor: color.accent, borderRadius: radius.card, padding: space.lg, gap: space.md },
  heroTop: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: space.md },
  heroKicker: { fontSize: 12, fontWeight: '700', color: color.accentLine, lineHeight: 16 },
  heroTitle: { fontSize: 20, fontWeight: '800', color: color.white, lineHeight: 26, marginTop: 2 },
  heroStats: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  heroStat: { flex: 1, minWidth: 90, backgroundColor: 'rgba(255,255,255,0.14)', borderRadius: radius.control, padding: space.sm },
  heroStatVal: { fontSize: 20, fontWeight: '800', color: color.white, lineHeight: 26 },
  heroStatLbl: { fontSize: 11, fontWeight: '600', color: color.accentLine, lineHeight: 15 },

  // KPI grid
  grid: { flexDirection: 'row', flexWrap: 'wrap', marginHorizontal: -space.xs },
  kpiCell: { minWidth: 140, flex: 1, padding: space.xs },
  kpi: {
    backgroundColor: color.surface,
    borderRadius: radius.card,
    borderWidth: 1,
    borderColor: color.line,
    padding: space.md,
    gap: space.xs,
  },

  // Beneficiaries
  benefRow: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm, marginTop: space.sm },
  benef: { flex: 1, minWidth: 90, alignItems: 'center', borderRadius: radius.control, borderWidth: 1, paddingVertical: space.md, gap: 2 },

  // Worker row
  rowHead: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  miniRow: { flexDirection: 'row', marginTop: space.md },
  mini: { flex: 1, alignItems: 'center' },
  miniLbl: { fontSize: 11, fontWeight: '600', color: color.muted, lineHeight: 15 },
  footRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: space.xs,
    marginTop: space.md,
    paddingTop: space.sm,
    borderTopWidth: 1,
    borderTopColor: color.lineSoft,
    minHeight: 36,
  },
  dailySubRow: { marginTop: space.xs },
  attChipsWrap: { marginTop: space.sm },

  // Sheet
  sheetScroll: { maxHeight: 620 },
  sheetBody: { gap: space.lg, paddingBottom: space.xl },

  chart: { flexDirection: 'row', alignItems: 'flex-end', height: 120, gap: 3 },
  chartCol: { flex: 1, alignItems: 'center', height: '100%' },
  chartVal: { fontSize: 10, fontWeight: '700', color: color.muted, height: 14 },
  chartTrack: { flex: 1, width: '100%', justifyContent: 'flex-end' },
  chartBar: { width: '100%', borderRadius: 3, minHeight: 3 },
  chartDay: { fontSize: 10, color: color.faint, marginTop: 2 },

  trail: { gap: space.md },
  trailRow: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  trailDot: { width: 10, height: 10, borderRadius: 5 },
});
