/**
 * CHO sector performance dashboard (bottom tab "Performance").
 *
 *   - Sector summary: average score, active workers, families, surveys, pending referrals, overdue tasks.
 *   - Ranked ASHA list with a 0–100 performance score, coverage, weekly activity and last-active time.
 *   - Worker detail: score breakdown, beneficiaries, task status, 14-day activity chart, recent work trail.
 *
 * Score (all from GET /api/asha/cho/workers):
 *   40% household coverage (families visited in 30 days / families)
 *   30% task completion   (done / (done + open))
 *   20% survey activity   (surveys in 30 days vs. a target of 20)
 *   10% punctuality       (penalised for overdue tasks)
 */
import React, { useEffect, useMemo, useState } from 'react';
import { View, Text, StyleSheet, Linking, ActivityIndicator, ScrollView } from 'react-native';
import {
  Activity,
  AlertTriangle,
  Baby,
  CalendarClock,
  CircleCheck,
  ClipboardCheck,
  Clock,
  Download,
  HeartPulse,
  Home,
  MapPin,
  Phone,
  RefreshCw,
  Route,
  TrendingUp,
  Trophy,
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
  ListRow,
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

type Filter = 'all' | 'attention' | 'top';

type Scored = ChoSectorWorker & {
  score: number;
  coverage: number; // 0..100
  completion: number; // 0..100
  activity: number; // 0..100
  daysIdle: number | null;
};

const SURVEY_TARGET_30D = 20;

const pct = (num: number, den: number) => (den > 0 ? Math.round((num / den) * 100) : 0);
const clamp = (n: number) => Math.max(0, Math.min(100, n));

function scoreWorker(w: ChoSectorWorker): Scored {
  const coverage = pct(w.familiesVisited30d, w.familyCount);
  const totalTasks = w.tasksDone + w.tasksOpen;
  const completion = totalTasks > 0 ? pct(w.tasksDone, totalTasks) : w.familyCount > 0 ? 50 : 0;
  const activity = clamp(pct(w.surveys30d, SURVEY_TARGET_30D));
  const punctuality = clamp(100 - w.tasksOverdue * 20);
  const score = Math.round(coverage * 0.4 + completion * 0.3 + activity * 0.2 + punctuality * 0.1);
  const last = w.lastActive ? new Date(w.lastActive) : null;
  const daysIdle = last && !isNaN(last.getTime()) ? Math.max(0, Math.floor((Date.now() - last.getTime()) / 86400000)) : null;
  return { ...w, score: w.familyCount === 0 && w.surveyCount === 0 ? 0 : score, coverage, completion, activity, daysIdle };
}

function scoreTone(score: number): Tone {
  if (score >= 75) return 'green';
  if (score >= 50) return 'accent';
  if (score >= 30) return 'amber';
  return 'red';
}

const needsAttention = (w: Scored) => w.score < 50 || w.tasksOverdue > 0 || w.daysIdle == null || w.daysIdle > 7;

export const ChoPerformanceScreen: React.FC = () => {
  const tr = useTr();
  const [workers, setWorkers] = useState<ChoSectorWorker[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [filter, setFilter] = useState<Filter>('all');
  const [selected, setSelected] = useState<Scored | null>(null);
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
        .map(scoreWorker)
        .sort((a, b) => b.score - a.score),
    [workers],
  );

  const summary = useMemo(() => {
    const n = ashas.length;
    const sum = (f: (w: Scored) => number) => ashas.reduce((s, w) => s + f(w), 0);
    return {
      avgScore: n ? Math.round(sum((w) => w.score) / n) : 0,
      active7d: ashas.filter((w) => w.daysIdle != null && w.daysIdle <= 7).length,
      families: sum((w) => w.familyCount),
      visited: sum((w) => w.familiesVisited30d),
      surveys30d: sum((w) => w.surveys30d),
      surveys7d: sum((w) => w.surveys7d),
      pendingRef: sum((w) => w.pendingReferralCount),
      overdue: sum((w) => w.tasksOverdue),
      pregnant: sum((w) => w.pregnantCount),
      ncd: sum((w) => w.ncdCount),
      children: sum((w) => w.childCount),
      attention: ashas.filter(needsAttention).length,
    };
  }, [ashas]);

  const visible =
    filter === 'attention' ? ashas.filter(needsAttention) : filter === 'top' ? ashas.filter((w) => w.score >= 75) : ashas;

  const gradeLabel = (score: number) =>
    score >= 75
      ? tr('Excellent', 'उत्कृष्ट')
      : score >= 50
      ? tr('Good', 'चांगले')
      : score >= 30
      ? tr('Needs improvement', 'सुधारणा हवी')
      : tr('Weak', 'कमकुवत');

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
      ? tr('OD (On Duty)', 'ऑन ड्युटी (OD)')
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
          coverage: w.coverage,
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
          inactive: w.daysIdle == null || w.daysIdle > 7,
          score: w.score,
          grade: gradeLabel(w.score),
        })),
        {
          lang: language === 'mr' ? 'mr' : 'en',
          choName: user?.name || '',
          block: user?.blockName,
          district: user?.districtName,
          generatedAt: new Date(),
          avgScore: summary.avgScore,
          avgGrade: gradeLabel(summary.avgScore),
          active: `${summary.active7d}/${ashas.length}`,
          coverage: `${pct(summary.visited, summary.families)}%`,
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
      {/* ---- Sector hero ---- */}
      <View style={styles.hero}>
        <View style={styles.heroTop}>
          <View style={styles.flex}>
            <Text style={styles.heroKicker}>{tr('Sector performance', 'सेक्टर कामगिरी')}</Text>
            <View style={styles.heroScoreRow}>
              <Text style={styles.heroScore}>{summary.avgScore}</Text>
              <Text style={styles.heroScoreMax}>/100</Text>
            </View>
            <Text style={styles.heroSub}>
              {tr('Average ASHA score', 'सरासरी आशा गुण')} · {gradeLabel(summary.avgScore)}
            </Text>
          </View>
          <Button label={tr('Refresh', 'रिफ्रेश')} icon={RefreshCw} variant="secondary" loading={loading} onPress={load} />
        </View>
        <ProgressBar value={summary.avgScore} track="rgba(255,255,255,0.25)" fill={color.white} />
        <View style={styles.heroStats}>
          <HeroStat value={`${summary.active7d}/${ashas.length}`} label={tr('Active (7 days)', 'सक्रिय (7 दिवस)')} />
          <HeroStat value={`${pct(summary.visited, summary.families)}%`} label={tr('Home coverage', 'घर व्याप्ती')} />
          <HeroStat value={summary.surveys7d} label={tr('Surveys (7 days)', 'सर्वे (7 दिवस)')} />
        </View>
      </View>

      {error ? (
        <Card tone="amber">
          <Text style={text.body}>{tr('Data not loaded', 'डेटा लोड झाला नाही')}</Text>
          <Button label={tr('Try again', 'पुन्हा प्रयत्न करा')} icon={RefreshCw} variant="secondary" onPress={load} />
        </Card>
      ) : null}

      {/* ---- KPI grid ---- */}
      <View style={styles.grid}>
        <Kpi icon={Home} tone="accent" value={summary.families} label={tr('Families', 'कुटुंबे')} />
        <Kpi icon={ClipboardCheck} tone="green" value={summary.surveys30d} label={tr('Surveys (30 days)', 'सर्वे (30 दिवस)')} />
        <Kpi
          icon={Route}
          tone={summary.pendingRef > 0 ? 'amber' : 'neutral'}
          value={summary.pendingRef}
          label={tr('Pending referrals', 'प्रलंबित रेफरल')}
        />
        <Kpi
          icon={CalendarClock}
          tone={summary.overdue > 0 ? 'red' : 'neutral'}
          value={summary.overdue}
          label={tr('Overdue tasks', 'थकीत कामे')}
        />
      </View>

      {/* ---- Visual Beneficiary Column Chart & Worker Health Bar ---- */}
      <MiniColumnChart
        title={tr('Sector Beneficiaries', 'लाभार्थी व संदर्भ')}
        data={[
          { key: 'preg', label: tr('Pregnant', 'गर्भवती'), value: summary.pregnant, tone: 'red' },
          { key: 'child', label: tr('Children', 'मुले'), value: summary.children, tone: 'accent' },
          { key: 'ncd', label: tr('NCD', 'एनसीडी'), value: summary.ncd, tone: 'amber' },
          { key: 'ref', label: tr('Referrals', 'रेफरल'), value: summary.pendingRef, tone: summary.pendingRef > 0 ? 'red' : 'green' },
        ]}
      />

      {ashas.length > 0 ? (
        <StackedBarChart
          title={tr('Team Health', 'कार्यकर्ता गट')}
          totalLabel={`${ashas.length}`}
          segments={[
            { key: 'top', label: tr('Top 75+', 'उत्तम'), value: ashas.filter((w) => w.score >= 75).length, tone: 'green', onPress: () => setFilter('top') },
            { key: 'mid', label: tr('Good', 'चांगले'), value: ashas.filter((w) => w.score >= 50 && w.score < 75).length, tone: 'accent', onPress: () => setFilter('all') },
            { key: 'att', label: tr('Attention', 'लक्ष द्या'), value: summary.attention, tone: 'red', onPress: () => setFilter('attention') },
          ]}
        />
      ) : null}

      {/* ---- Ranked workers ---- */}
      <SectionTitle label={tr('ASHA ranking', 'आशा क्रमवारी')} count={visible.length} />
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
          { key: 'attention', label: `${tr('Needs attention', 'लक्ष द्या')} (${summary.attention})` },
          { key: 'top', label: tr('Top', 'उत्तम') },
        ]}
        value={filter}
        onChange={setFilter}
      />

      {!loading && !error && visible.length === 0 ? (
        <EmptyState icon={Users} title={tr('No ASHAs', 'कोणतीही आशा नाही')} />
      ) : null}

      <View style={styles.list}>
        {visible.map((w) => {
          const rank = ashas.indexOf(w) + 1;
          const tone = scoreTone(w.score);
          const p = tonePalette(tone);
          return (
            <Card key={w.phone} onPress={() => setSelected(w)} accessibilityLabel={`${w.name} ${w.score}`}>
              <View style={styles.rowHead}>
                <View style={[styles.rank, rank <= 3 && styles.rankTop]}>
                  {rank === 1 ? (
                    <Trophy size={16} color={color.amber} strokeWidth={2} />
                  ) : (
                    <Text style={[styles.rankText, rank <= 3 && styles.rankTextTop]}>{rank}</Text>
                  )}
                </View>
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
                <View style={[styles.scoreBadge, { backgroundColor: p.bg, borderColor: p.line }]}>
                  <Text style={[styles.scoreBadgeNum, { color: p.fg }]}>{w.score}</Text>
                  <Text style={[styles.scoreBadgeLbl, { color: p.text }]}>{gradeLabel(w.score)}</Text>
                </View>
              </View>

              <ProgressBar value={w.score} fill={p.fg} />

              <View style={styles.miniRow}>
                <Mini value={`${w.coverage}%`} label={tr('Coverage', 'व्याप्ती')} />
                <Mini value={w.surveys7d} label={tr('Surveys/week', 'सर्वे/आठवडा')} />
                <Mini value={`${w.completion}%`} label={tr('Tasks done', 'काम पूर्ण')} />
                <Mini value={w.tasksOverdue} label={tr('Overdue', 'थकीत')} tone={w.tasksOverdue > 0 ? 'red' : undefined} />
              </View>

              <View style={styles.footRow}>
                <View style={styles.inline}>
                  <Clock size={13} color={w.daysIdle != null && w.daysIdle <= 2 ? color.green : color.muted} strokeWidth={2} />
                  <Text style={[text.micro, w.daysIdle != null && w.daysIdle <= 2 && { color: color.greenText }]}>
                    {w.firstCheckIn ? `${fmtTime(w.firstCheckIn)}–${fmtTime(w.latestTimestamp)}` : idleLabel(w.daysIdle)}
                  </Text>
                </View>
                <StatusPill tone={attendanceTone(w.attendanceStatus)} label={attLabel(w.attendanceStatus)} />
                <StatusPill
                  tone={(w.completedFlatsToday || 0) > 0 ? 'green' : 'neutral'}
                  label={`${w.completedFlatsToday || 0}/${w.familyCount} ${tr('Flats', 'फ्लॅट')} · ${pct(w.completedFlatsToday || 0, w.familyCount)}%`}
                />
                {w.pendingReferralCount > 0 ? (
                  <StatusPill tone="amber" icon={Route} label={`${w.pendingReferralCount} ${tr('Referrals', 'रेफरल')}`} />
                ) : null}
              </View>
              <View style={styles.dailySubRow}>
                <Text style={text.micro}>
                  {tr('Duration', 'फील्ड वेळ')}: {fmtDuration(w.totalFieldMinsToday)} · {tr('Drives', 'ड्राईव्ह')}:{' '}
                  {w.completedDrivesToday || 0} · {tr('Surveys', 'आजचे सर्वे')}: {w.completedSurveysToday || 0}
                </Text>
              </View>
            </Card>
          );
        })}
      </View>

      <WorkerSheet
        worker={selected}
        onClose={() => setSelected(null)}
        gradeLabel={gradeLabel}
        idleLabel={idleLabel}
        attLabel={attLabel}
        onAttendanceSaved={(phone, status) => {
          setWorkers((prev) => prev.map((x) => (x.phone === phone ? { ...x, attendanceStatus: status, attendanceSource: 'MANUAL' } : x)));
          setSelected((prev) => (prev && prev.phone === phone ? { ...prev, attendanceStatus: status, attendanceSource: 'MANUAL' } : prev));
        }}
      />
    </Screen>
  );
};

// ---------------------------------------------------------------------------------------------
// Worker detail
// ---------------------------------------------------------------------------------------------

const WorkerSheet: React.FC<{
  worker: Scored | null;
  onClose: () => void;
  gradeLabel: (s: number) => string;
  idleLabel: (d: number | null) => string;
  attLabel: (st?: string) => string;
  onAttendanceSaved: (phone: string, status: 'PRESENT' | 'OD' | 'ABSENT') => void;
}> = ({ worker, onClose, gradeLabel, idleLabel, attLabel, onAttendanceSaved }) => {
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
  const tone = scoreTone(worker.score);
  const p = tonePalette(tone);
  const maxDay = Math.max(1, ...(activity?.daily || []).map((d) => d.surveys + d.tasksDone));

  return (
    <Sheet visible onClose={onClose} title={worker.name} closeLabel={tr('Close', 'बंद करा')}>
      <ScrollView style={styles.sheetScroll} contentContainerStyle={styles.sheetBody}>
        {/* Score */}
        <View style={[styles.detailScore, { backgroundColor: p.bg, borderColor: p.line }]}>
          <View>
            <Text style={[styles.detailScoreNum, { color: p.fg }]}>{worker.score}</Text>
            <Text style={[text.label, { color: p.text }]}>{gradeLabel(worker.score)}</Text>
          </View>
          <View style={[styles.flex, styles.breakdown]}>
            <Breakdown label={tr('Home coverage', 'घर व्याप्ती')} value={worker.coverage} />
            <Breakdown label={tr('Tasks done', 'काम पूर्ण')} value={worker.completion} />
            <Breakdown label={tr('Survey activity', 'सर्वे क्रिया')} value={worker.activity} />
          </View>
        </View>

        <View style={styles.inline}>
          <MapPin size={14} color={color.muted} strokeWidth={2} />
          <Text style={[text.caption, styles.flex]}>{worker.villageName || '—'}</Text>
          <Clock size={14} color={color.muted} strokeWidth={2} />
          <Text style={text.caption}>{idleLabel(worker.daysIdle)}</Text>
        </View>

        {/* Work numbers */}
        <View style={styles.grid}>
          <Kpi icon={Home} tone="accent" value={`${worker.completedFlatsToday || 0}/${worker.familyCount}`} label={tr('Flats today', 'आजचे फ्लॅट')} />
          <Kpi icon={Clock} tone="green" value={fmtDuration(worker.totalFieldMinsToday)} label={tr('Field duration', 'फील्ड वेळ')} />
          <Kpi icon={ClipboardCheck} tone="green" value={worker.completedSurveysToday || 0} label={tr('Surveys today', 'आजचे सर्वे')} />
          <Kpi
            icon={CalendarClock}
            tone={worker.tasksOverdue > 0 ? 'red' : 'neutral'}
            value={`${worker.tasksOverdue}/${worker.tasksOpen}`}
            label={tr('Overdue / open', 'थकीत / खुले')}
          />
        </View>

        {/* Attendance & Manual OD Override */}
        <Card>
          <View style={styles.inline}>
            <Text style={[text.label, styles.flex]}>{tr('Attendance / OD', 'आजची हजेरी / OD')}</Text>
            <StatusPill tone={attendanceTone(worker.attendanceStatus)} label={attLabel(worker.attendanceStatus)} />
          </View>
          <Text style={text.micro}>
            {tr('First check-in', 'चेक-इन')}: {fmtTime(worker.firstCheckIn)} · {tr('Latest', 'शेवटचा')}: {fmtTime(worker.latestTimestamp)}
          </Text>
          <View style={styles.attChipsWrap}>
            <Chips
              value={(worker.attendanceStatus as 'PRESENT' | 'OD' | 'ABSENT') || 'PRESENT'}
              onChange={(st) => !savingAtt && handleSetAttendance(st)}
              options={[
                { key: 'PRESENT', label: tr('Present', 'हजर'), tone: 'green' },
                { key: 'OD', label: tr('OD', 'ऑन ड्युटी (OD)'), tone: 'accent' },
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
          <Benef icon={HeartPulse} tone="red" value={worker.pregnantCount} label={tr('Pregnant', 'गर्भवती')} />
          <Benef icon={Activity} tone="amber" value={worker.ncdCount} label={tr('NCD', 'एनसीडी')} />
          <Benef icon={Route} tone={worker.pendingReferralCount > 0 ? 'amber' : 'neutral'} value={worker.pendingReferralCount} label={tr('Pending referrals', 'प्रलंबित रेफरल')} />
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

        <ListRow
          icon={Phone}
          title={worker.phone}
          subtitle={tr('Call', 'कॉल करा')}
          onPress={() => Linking.openURL(`tel:${worker.phone}`)}
        />
      </ScrollView>
    </Sheet>
  );
};

// ---------------------------------------------------------------------------------------------
// Small pieces
// ---------------------------------------------------------------------------------------------

const ProgressBar: React.FC<{ value: number; fill: string; track?: string }> = ({ value, fill, track = color.lineSoft }) => (
  <View style={[styles.bar, { backgroundColor: track }]}>
    <View style={[styles.barFill, { width: `${clamp(value)}%`, backgroundColor: fill }]} />
  </View>
);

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

const Breakdown: React.FC<{ label: string; value: number }> = ({ label, value }) => (
  <View style={styles.breakRow}>
    <View style={styles.breakHead}>
      <Text style={text.micro}>{label}</Text>
      <Text style={[text.micro, { color: color.ink }]}>{value}%</Text>
    </View>
    <ProgressBar value={value} fill={tonePalette(scoreTone(value)).fg} track={color.white} />
  </View>
);

const styles = StyleSheet.create({
  flex: { flex: 1 },
  inline: { flexDirection: 'row', alignItems: 'center', gap: space.xs },
  list: { gap: space.md },

  // Hero
  hero: { backgroundColor: color.accent, borderRadius: radius.card, padding: space.lg, gap: space.md },
  heroTop: { flexDirection: 'row', alignItems: 'flex-start', flexWrap: 'wrap', gap: space.md },
  heroKicker: { fontSize: 13, fontWeight: '700', color: color.accentLine, lineHeight: 18 },
  heroScoreRow: { flexDirection: 'row', alignItems: 'flex-end', gap: 2, marginTop: space.xs },
  heroScore: { fontSize: 40, fontWeight: '800', color: color.white, lineHeight: 46 },
  heroScoreMax: { fontSize: 16, fontWeight: '700', color: color.accentLine, marginBottom: 8 },
  heroSub: { fontSize: 13, fontWeight: '600', color: color.white, lineHeight: 18 },
  heroStats: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  heroStat: { flex: 1, minWidth: 90, backgroundColor: 'rgba(255,255,255,0.14)', borderRadius: radius.control, padding: space.sm },
  heroStatVal: { fontSize: 18, fontWeight: '800', color: color.white, lineHeight: 24 },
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
  rank: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: color.lineSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rankTop: { backgroundColor: color.amberSoft, borderWidth: 1, borderColor: color.amberLine },
  rankText: { fontSize: 14, fontWeight: '800', color: color.muted },
  rankTextTop: { color: color.amberText },
  scoreBadge: { alignItems: 'center', borderRadius: radius.control, borderWidth: 1, paddingHorizontal: space.sm, paddingVertical: 4, minWidth: 64 },
  scoreBadgeNum: { fontSize: 20, fontWeight: '800', lineHeight: 24 },
  scoreBadgeLbl: { fontSize: 10, fontWeight: '700', lineHeight: 14 },
  bar: { height: 6, borderRadius: 3, overflow: 'hidden', marginTop: space.md },
  barFill: { height: '100%', borderRadius: 3 },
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
  detailScore: { flexDirection: 'row', alignItems: 'center', gap: space.lg, borderRadius: radius.card, borderWidth: 1, padding: space.lg },
  detailScoreNum: { fontSize: 44, fontWeight: '800', lineHeight: 50 },
  breakdown: { gap: space.sm },
  breakRow: { gap: 2 },
  breakHead: { flexDirection: 'row', justifyContent: 'space-between' },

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
