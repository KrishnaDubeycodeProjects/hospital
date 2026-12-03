/**
 * CHO sector screen. Bottom-tab view selects the content:
 *   - 'referrals' (रेफरल): sector KPIs + open referrals with approve / clinical advice.
 *   - 'workers'   (आशा):   ASHA & ANM roster + CHO onboarding (the only way workers are registered).
 */
import React, { useEffect, useState } from 'react';
import { View, Text, StyleSheet, Pressable, Linking, ScrollView } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  Activity,
  Check,
  CircleCheck,
  Phone,
  Pill,
  Clock,
  ShieldCheck,
  UserPlus,
  FileText,
  Calendar,
  AlertTriangle,
  ChevronRight,
  MapPin,
  ClipboardList,
  Users,
  RefreshCw,
} from 'lucide-react-native';
import { useAuth } from '../context/AuthContext';
import { useOfflineData } from '../context/OfflineDataContext';
import { SyncApi, ChoSectorWorker } from '../api/syncApi';
import { ChoBroadcastPanel } from '../components/ChoBroadcastPanel';
import {
  Screen,
  Card,
  Stat,
  SectionTitle,
  StatusPill,
  Button,
  ListRow,
  Field,
  Segmented,
  EmptyState,
  Sheet,
  color,
  radius,
  space,
  text,
  useTr,
} from '../ui';

const AUTH_WORKERS_KEY = '@cho_authorized_workers_v6';

type WorkerRow = {
  id: string;
  name: string;
  role: 'ASHA' | 'ANM';
  village: string;
  phone: string;
  families: number;
  surveys: number;
  referrals: number;
  todayVisits?: number;
  todaySurveys?: number;
  totalWorkLogs?: number;
  lastLogDate?: string | null;
  isChoAdded: boolean;
};

export const ChoDashboardScreen: React.FC<{ view?: 'referrals' | 'workers' }> = ({ view = 'referrals' }) => {
  const { addWorkerByCho } = useAuth();
  const { families, members, followUps, surveys, approveReferralByCho } = useOfflineData();
  const tr = useTr();

  // ---- Workers ----
  const [authorizedWorkers, setAuthorizedWorkers] = useState<any[]>([]);
  const [selectedWorker, setSelectedWorker] = useState<WorkerRow | null>(null);
  const [showAdd, setShowAdd] = useState(false);
  const [newName, setNewName] = useState('');
  const [newPhone, setNewPhone] = useState('');
  const [newRole, setNewRole] = useState<'ASHA' | 'ANM'>('ASHA');
  const [newVillage, setNewVillage] = useState('');
  const [newLang, setNewLang] = useState<'hi' | 'mr' | 'en'>('hi');
  const [addLoading, setAddLoading] = useState(false);
  const [addStatus, setAddStatus] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const loadAuthorizedWorkers = async () => {
    try {
      const raw = await AsyncStorage.getItem(AUTH_WORKERS_KEY);
      if (raw) setAuthorizedWorkers(JSON.parse(raw));
    } catch {}
  };

  // Live sector roster from GET /api/asha/cho/workers.
  const [sectorWorkers, setSectorWorkers] = useState<ChoSectorWorker[]>([]);
  const [workersLoading, setWorkersLoading] = useState(true);
  const [workersError, setWorkersError] = useState(false);

  const loadSectorWorkers = async () => {
    setWorkersLoading(true);
    setWorkersError(false);
    try {
      setSectorWorkers(await SyncApi.getChoSectorWorkers());
    } catch {
      setWorkersError(true);
    } finally {
      setWorkersLoading(false);
    }
  };

  const [dailyLogs, setDailyLogs] = useState<any[]>([]);
  const [logsLoading, setLogsLoading] = useState(false);
  const [showDailyLogsSheet, setShowDailyLogsSheet] = useState(false);
  const [logFilterPhone, setLogFilterPhone] = useState<string | null>(null);

  const loadDailyLogs = async (phone?: string) => {
    setLogsLoading(true);
    try {
      const api = SyncApi as any;
      if (typeof api.getChoDailyLogs === 'function') {
        const rows = await api.getChoDailyLogs({ phone });
        setDailyLogs(Array.isArray(rows) ? rows : []);
      }
    } catch {
      // Keep existing cached logs if offline
    } finally {
      setLogsLoading(false);
    }
  };

  useEffect(() => {
    loadAuthorizedWorkers();
    loadSectorWorkers();
    loadDailyLogs();
  }, []);

  const resetAddForm = () => {
    setNewName('');
    setNewPhone('');
    setNewVillage('');
    setNewRole('ASHA');
    setNewLang('hi');
    setAddStatus(null);
  };

  const handleAddWorker = async () => {
    if (!newName.trim()) {
      setAddStatus({ type: 'error', text: tr('नाम डालें', 'नाव टाका', 'Enter name') });
      return;
    }
    const digits = newPhone.replace(/[^0-9]/g, '');
    if (digits.length !== 10) {
      setAddStatus({ type: 'error', text: tr('10 अंकों का नंबर डालें', '10 अंकी नंबर टाका', 'Enter a 10-digit number') });
      return;
    }
    setAddLoading(true);
    setAddStatus(null);
    const result = await addWorkerByCho({
      name: newName.trim(),
      phone: digits,
      role: newRole,
      village: newVillage.trim(),
      preferredLanguage: newLang,
    });
    setAddLoading(false);
    if (result.success) {
      setAddStatus({ type: 'success', text: result.message });
      await loadAuthorizedWorkers();
      loadSectorWorkers();
      setTimeout(() => {
        setShowAdd(false);
        resetAddForm();
      }, 1600);
    } else {
      setAddStatus({ type: 'error', text: result.message });
    }
  };

  // ---- Referrals ----
  const [approvedIds, setApprovedIds] = useState<Set<string>>(new Set());
  const [adviceTask, setAdviceTask] = useState<any>(null);
  const [adviceNotes, setAdviceNotes] = useState('');
  const [adviceSaved, setAdviceSaved] = useState(false);

  const markApproved = (id: string) =>
    setApprovedIds((prev) => {
      const next = new Set(prev);
      next.add(id);
      return next;
    });

  const handleApprove = async (id: string) => {
    markApproved(id);
    await approveReferralByCho(id);
  };

  const handleSaveAdvice = async () => {
    if (!adviceTask) return;
    await approveReferralByCho(adviceTask.id, adviceNotes);
    markApproved(adviceTask.id);
    setAdviceSaved(true);
    setTimeout(() => {
      setAdviceSaved(false);
      setAdviceTask(null);
      setAdviceNotes('');
    }, 1500);
  };

  // ---- Metrics (all derived from live data; nothing typed in by hand) ----
  const sectorReferrals = followUps.filter((f) => f.referredToCho || f.choStatus);
  const isApprovedTask = (f: { id: string; choStatus?: string }) => approvedIds.has(f.id) || f.choStatus === 'APPROVED_CHO';
  const pendingReferralCount = sectorReferrals.filter((f) => !f.isCompleted && !isApprovedTask(f)).length;
  const approvedReferralCount = sectorReferrals.filter((f) => isApprovedTask(f)).length;
  const urgentTasks = followUps.filter((f) => !f.isCompleted);

  const tenDigits = (p: string) => (p || '').replace(/[^0-9]/g, '').slice(-10);
  const serverPhones = new Set(sectorWorkers.map((w) => tenDigits(w.phone)));

const allWorkers: WorkerRow[] = [
    ...sectorWorkers.map((w: any) => ({
      id: `s-${tenDigits(w.phone)}`,
      name: w.name,
      role: (String(w.role).toUpperCase() === 'ANM' ? 'ANM' : 'ASHA') as 'ASHA' | 'ANM',
      village: w.villageName || w.village_name || '',
      phone: w.phone,
      families: w.familyCount ?? w.family_count ?? 0,
      surveys: w.surveyCount ?? w.survey_count ?? 0,
      referrals: w.pendingReferralCount ?? w.referral_missed_count ?? 0,
      todayVisits: Number(w.todayVisits ?? w.today_visits ?? 0),
      todaySurveys: Number(w.todaySurveys ?? w.today_surveys ?? 0),
      totalWorkLogs: Number(w.totalWorkLogs ?? w.total_work_logs ?? 0),
      lastLogDate: w.lastLogDate ?? w.last_log_date ?? null,
      isChoAdded: false,
    })),
    // Workers this CHO just authorized on this device that the server list doesn't show yet.
    ...authorizedWorkers
      .filter((w) => w?.phone && !serverPhones.has(tenDigits(w.phone)))
      .map((w) => ({
        id: w.id || `w-${w.phone}`,
        name: w.name,
        role: (w.role === 'ANM' ? 'ANM' : 'ASHA') as 'ASHA' | 'ANM',
        village: w.village || '',
        phone: w.phone,
        families: 0,
        surveys: 0,
        referrals: 0,
        isChoAdded: true,
      })),
  ];

  const roleLabel = (r: 'ASHA' | 'ANM') => (r === 'ANM' ? tr('एएनएम', 'एएनएम', 'ANM') : tr('आशा', 'आशा', 'ASHA'));

  // =============================================================================================
  // Workers view
  // =============================================================================================
  if (view === 'workers') {
    return (
      <Screen>
        <Button
          label={tr('कार्यकर्ता जोड़ें', 'कार्यकर्ता जोडा', 'Add worker')}
          icon={UserPlus}
          onPress={() => {
            resetAddForm();
            setShowAdd(true);
          }}
        />

        {/* NHM work messages to the sector (compose · read / done counts · withdraw) */}
        <ChoBroadcastPanel />

        <Button
          label={tr('दैनिक कार्य लॉग', 'दैनिक काम लॉग', 'Daily work logs')}
          icon={ClipboardList}
          variant="secondary"
          onPress={() => {
            setLogFilterPhone(null);
            loadDailyLogs();
            setShowDailyLogsSheet(true);
          }}
        />

        <SectionTitle label={tr('कार्यकर्ता', 'कार्यकर्ते', 'Workers')} count={allWorkers.length} />
        {workersError ? (
          <Card tone="amber">
            <Text style={text.body}>{tr('कार्यकर्ता सूची लोड नहीं हुई', 'कार्यकर्ता यादी लोड झाली नाही', 'Worker list not loaded')}</Text>
            <Button label={tr('फिर से कोशिश करें', 'पुन्हा प्रयत्न करा', 'Try again')} icon={RefreshCw} variant="secondary" onPress={loadSectorWorkers} />
          </Card>
        ) : null}
        {!workersLoading && !workersError && allWorkers.length === 0 ? (
          <EmptyState icon={Users} title={tr('कोई आशा कार्यकर्ता पंजीकृत नहीं है', 'कोणतीही आशा कार्यकर्ती नोंदणीकृत नाही', 'No ASHA workers registered')} />
        ) : null}
        <View style={styles.list}>
          {allWorkers.map((w) => (
            <Card key={w.id} onPress={() => setSelectedWorker(w)} accessibilityLabel={w.name}>
              <View style={styles.workerHead}>
                <View style={[styles.avatar, w.role === 'ANM' && styles.avatarAnm]}>
                  <Text style={[styles.avatarText, w.role === 'ANM' && styles.avatarTextAnm]}>
                    {w.name
                      .split(' ')
                      .map((p) => p[0])
                      .join('')
                      .slice(0, 2)}
                  </Text>
                </View>
                <View style={styles.flex}>
                  <Text style={text.heading} numberOfLines={1}>
                    {w.name}
                  </Text>
                  {w.village ? (
                    <Text style={text.caption} numberOfLines={1}>
                      {w.village}
                    </Text>
                  ) : null}
                </View>
                <StatusPill tone={w.role === 'ANM' ? 'neutral' : 'accent'} label={roleLabel(w.role)} />
                <ChevronRight size={20} color={color.faint} strokeWidth={2} />
              </View>
              <View style={styles.statRow}>
                <Stat value={w.families} label={tr('परिवार', 'कुटुंबे', 'Families')} />
                <Stat value={w.surveys} label={tr('सर्वे', 'सर्वे', 'Surveys')} />
                <Stat value={w.referrals} label={tr('रेफरल', 'रेफरल', 'Referrals')} tone={w.referrals > 0 ? 'red' : 'neutral'} />
              </View>
              {w.isChoAdded ? (
                <View style={styles.pillLeft}>
                  <StatusPill tone="green" icon={ShieldCheck} label={tr('सीएचओ अधिकृत', 'सीएचओ अधिकृत', 'CHO authorised')} />
                </View>
              ) : null}
            </Card>
          ))}
        </View>

        {/* Worker detail */}
        <Sheet
          visible={!!selectedWorker}
          onClose={() => setSelectedWorker(null)}
          title={selectedWorker?.name}
          closeLabel={tr('बंद करें', 'बंद करा', 'Close')}
        >
          {selectedWorker ? (
            <View style={styles.sheetBody}>
              <ListRow icon={MapPin} title={selectedWorker.village || '—'} subtitle={roleLabel(selectedWorker.role)} />
              <ListRow
                icon={Phone}
                title={selectedWorker.phone}
                subtitle={tr('कॉल करें', 'कॉल करा', 'Call')}
                onPress={() => Linking.openURL(`tel:${selectedWorker.phone}`)}
              />
              <View style={styles.statRow}>
                <Stat value={selectedWorker.families} label={tr('परिवार', 'कुटुंबे', 'Families')} />
                <Stat value={selectedWorker.surveys} label={tr('सर्वे', 'सर्वे', 'Surveys')} />
                <Stat value={selectedWorker.referrals} label={tr('रेफरल', 'रेफरल', 'Referrals')} tone={selectedWorker.referrals > 0 ? 'red' : 'neutral'} />
              </View>
            </View>
          ) : null}
        </Sheet>

        {/* CHO onboarding */}
        <Sheet
          visible={showAdd}
          onClose={() => setShowAdd(false)}
          title={tr('नया कार्यकर्ता', 'नवीन कार्यकर्ता', 'New worker')}
          closeLabel={tr('बंद करें', 'बंद करा', 'Close')}
        >
          <ScrollView contentContainerStyle={styles.sheetBody} keyboardShouldPersistTaps="handled">
            {addStatus ? <StatusBanner type={addStatus.type} message={addStatus.text} /> : null}

            <Text style={text.label}>{tr('पद', 'पद', 'Role')}</Text>
            <Segmented
              options={[
                { key: 'ASHA', label: tr('आशा', 'आशा', 'ASHA') },
                { key: 'ANM', label: tr('एएनएम', 'एएनएम', 'ANM') },
              ]}
              value={newRole}
              onChange={setNewRole}
            />
            <Field label={tr('पूरा नाम', 'पूर्ण नाव', 'Full name')} voice="name" value={newName} onChangeText={setNewName} />
            <Field
              label={tr('मोबाइल नंबर', 'मोबाइल नंबर', 'Mobile number')} voice="phone"
              value={newPhone}
              onChangeText={(v) => setNewPhone(v.replace(/[^0-9]/g, '').slice(0, 10))}
              keyboardType="number-pad"
              maxLength={10}
              placeholder="98765 43210"
            />
            <Field label={tr('गाँव / उपकेंद्र', 'गाव / उपकेंद्र', 'Village / sub-centre')} voice="text" value={newVillage} onChangeText={setNewVillage} />
            <Text style={text.label}>{tr('ऐप भाषा', 'ॲप भाषा', 'App language')}</Text>
            <Segmented
              options={[
                { key: 'hi', label: 'हिंदी' },
                { key: 'mr', label: 'मराठी' },
                { key: 'en', label: 'English' },
              ]}
              value={newLang}
              onChange={setNewLang}
            />
            <Button label={tr('अधिकृत करें', 'अधिकृत करा', 'Authorise')} icon={ShieldCheck} loading={addLoading} onPress={handleAddWorker} />
          </ScrollView>
        </Sheet>

        {/* Daily work logs */}
        <Sheet
          visible={showDailyLogsSheet}
          onClose={() => {
            setShowDailyLogsSheet(false);
            setLogFilterPhone(null);
          }}
          title={tr('दैनिक कार्य लॉग', 'दैनिक काम लॉग', 'Daily work logs')}
          closeLabel={tr('बंद करें', 'बंद करा', 'Close')}
        >
          <ScrollView contentContainerStyle={styles.sheetBody} keyboardShouldPersistTaps="handled">
            {logsLoading ? (
              <Text style={text.caption}>{tr('लोड हो रहा है...', 'लोड होत आहे...', 'Loading...')}</Text>
            ) : null}
            {(logFilterPhone
              ? dailyLogs.filter((l) => tenDigits(l.asha_worker_phone || l.ashaWorkerPhone || '') === tenDigits(logFilterPhone))
              : dailyLogs
            ).length === 0 && !logsLoading ? (
              <EmptyState
                icon={ClipboardList}
                title={tr('कोई दैनिक लॉग नहीं मिला', 'कोणताही दैनिक लॉग आढळला नाही', 'No daily work logs found')}
              />
            ) : (
              (logFilterPhone
                ? dailyLogs.filter((l) => tenDigits(l.asha_worker_phone || l.ashaWorkerPhone || '') === tenDigits(logFilterPhone))
                : dailyLogs
              ).map((item: any, idx: number) => (
                <Card key={item.id ?? item.offline_id ?? idx}>
                  <View style={styles.refHead}>
                    <View style={styles.flex}>
                      <Text style={text.heading}>
                        {item.worker_name || item.asha_worker_name || item.asha_worker_phone || tr('आशा कार्यकर्ता', 'आशा कार्यकर्ती', 'ASHA Worker')}
                      </Text>
                      <Text style={text.caption}>
                        {[item.log_date || item.logDate, item.village_or_ward || item.villageOrWard].filter(Boolean).join(' • ')}
                      </Text>
                    </View>
                    <StatusPill
                      tone="accent"
                      label={`${tr('भेंट', 'भेटी', 'Visits')}: ${item.visits_conducted ?? item.visitsConducted ?? 0}`}
                    />
                  </View>
                  <View style={styles.statRow}>
                    <Stat value={item.visits_conducted ?? item.visitsConducted ?? 0} label={tr('भेंट', 'भेटी', 'Visits')} />
                    <Stat value={item.surveys_completed ?? item.surveysCompleted ?? 0} label={tr('सर्वे', 'सर्वे', 'Surveys')} />
                    <Stat value={item.follow_ups_resolved ?? item.followUpsResolved ?? 0} label={tr('फॉलो-अप', 'फॉलो-अप', 'Follow-ups')} />
                  </View>
                  {item.work_summary || item.workSummary ? (
                    <Text style={[text.body, styles.reason]}>{item.work_summary || item.workSummary}</Text>
                  ) : null}
                  {item.challenges_faced || item.challengesFaced ? (
                    <Text style={[text.caption, styles.reason]}>
                      {tr('चुनौती', 'आव्हान', 'Challenge')}: {item.challenges_faced || item.challengesFaced}
                    </Text>
                  ) : null}
                </Card>
              ))
            )}
          </ScrollView>
        </Sheet>
      </Screen>
    );
  }

  // =============================================================================================
  // Referrals view
  // =============================================================================================
  return (
    <Screen>
      <View style={styles.statGrid}>
        <View style={styles.statCell}>
          <Card tone="amber">
            <Stat value={pendingReferralCount} label={tr('लंबित रेफरल', 'प्रलंबित रेफरल', 'Pending referrals')} tone="amber" />
          </Card>
        </View>
        <View style={styles.statCell}>
          <Card tone="green">
            <Stat value={approvedReferralCount} label={tr('सत्यापित रेफरल', 'सत्यापित रेफरल', 'Verified referrals')} tone="green" />
          </Card>
        </View>
      </View>

      <SectionTitle label={tr('खुले रेफरल', 'खुले रेफरल', 'Open referrals')} count={urgentTasks.length} />

      {urgentTasks.length === 0 ? (
        <EmptyState icon={CircleCheck} title={tr('कोई रेफरल नहीं', 'रेफरल नाही', 'No referrals')} />
      ) : (
        <View style={styles.list}>
          {urgentTasks.map((task: any) => {
            const isApproved = approvedIds.has(task.id) || task.choStatus === 'APPROVED_CHO';
            return (
              <Card key={task.id} tone={isApproved ? 'green' : 'red'}>
                {/* Patient */}
                <View style={styles.refHead}>
                  <View style={styles.flex}>
                    <Text style={text.heading} numberOfLines={2}>
                      {task.name}
                    </Text>
                    <Text style={text.caption} numberOfLines={1}>
                      {[
                        task.age ? `${task.age} ${tr('वर्ष', 'वर्षे', 'yrs')}` : null,
                        task.gender || null,
                        task.houseNumber ? `${tr('घर', 'घर', 'House')} ${task.houseNumber}` : null,
                        task.villageName || null,
                      ]
                        .filter(Boolean)
                        .join(' • ')}
                    </Text>
                  </View>
                  <StatusPill
                    tone={isApproved ? 'green' : 'red'}
                    icon={isApproved ? Check : AlertTriangle}
                    label={isApproved ? tr('स्वीकृत', 'मंजूर', 'Approved') : tr('अति-आवश्यक', 'अति-तातडीचे', 'Urgent')}
                  />
                </View>

                <Text style={[text.body, styles.reason]}>{task.taskType}</Text>

                {/* Contact + ABHA */}
                {task.phone || task.abhaNumber ? (
                  <View style={styles.chipRow}>
                    {task.phone ? (
                      <Pressable
                        onPress={() => Linking.openURL(`tel:${task.phone}`)}
                        accessibilityRole="button"
                        accessibilityLabel={`${tr('कॉल करें', 'कॉल करा', 'Call')} ${task.phone}`}
                        style={({ pressed }) => [styles.callChip, pressed && styles.pressed]}
                      >
                        <Phone size={16} color={color.accent} strokeWidth={2} />
                        <Text style={[text.label, { color: color.accentPressed }]}>{task.phone}</Text>
                      </Pressable>
                    ) : null}
                    {task.abhaNumber ? <StatusPill tone="green" icon={ShieldCheck} label={`ABHA ${task.abhaNumber}`} /> : null}
                  </View>
                ) : null}

                {/* Condition & vitals */}
                {task.condition || task.vitals ? (
                  <View style={[styles.infoBox, styles.infoNeutral]}>
                    {task.condition ? (
                      <InfoLine icon={Activity} label={tr('निदान', 'निदान', 'Diagnosis')} value={task.condition} />
                    ) : null}
                    {task.vitals ? (
                      <InfoLine icon={ClipboardList} label={tr('जाँच', 'तपासणी', 'Check-up')} value={task.vitals} />
                    ) : null}
                  </View>
                ) : null}

                {/* Prescription */}
                {task.prescriptionDetails ? (
                  <View style={[styles.infoBox, styles.infoAmber]}>
                    <InfoLine icon={Pill} label={tr('दवा', 'औषध', 'Medicine')} value={task.prescriptionDetails} tint={color.amberText} />
                    {task.prescriptionDeadline ? (
                      <InfoLine icon={Clock} label={tr('समयसीमा', 'मुदत', 'Deadline')} value={task.prescriptionDeadline} tint={color.redText} />
                    ) : null}
                  </View>
                ) : null}

                {/* Source + due */}
                <View style={styles.metaRow}>
                  <Text style={[text.caption, styles.flex]} numberOfLines={1}>
                    {task.doctorName
                      ? `${tr('डॉक्टर', 'डॉक्टर', 'Doctor')} ${task.doctorName}`
                      : `${tr('आशा', 'आशा', 'ASHA')} ${task.ashaWorkerPhone || ''}`}
                  </Text>
                  {task.dueDate ? (
                    <View style={styles.inline}>
                      <Calendar size={14} color={color.muted} strokeWidth={2} />
                      <Text style={text.caption}>{task.dueDate}</Text>
                    </View>
                  ) : null}
                </View>

                {task.choAdvice ? (
                  <View style={[styles.infoBox, styles.infoAccent]}>
                    <InfoLine icon={FileText} label={tr('सीएचओ सलाह', 'सीएचओ सल्ला', 'CHO advice')} value={task.choAdvice} tint={color.accentPressed} />
                  </View>
                ) : null}

                {/* Actions */}
                <View style={styles.actions}>
                  <View style={styles.flex}>
                    <Button
                      label={isApproved ? tr('स्वीकृत', 'मंजूर', 'Approved') : tr('स्वीकृत करें', 'मंजूर करा', 'Approve')}
                      icon={Check}
                      disabled={isApproved}
                      onPress={() => handleApprove(task.id)}
                    />
                  </View>
                  <View style={styles.flex}>
                    <Button
                      label={tr('सलाह लिखें', 'सल्ला लिहा', 'Write advice')}
                      icon={FileText}
                      variant="secondary"
                      onPress={() => {
                        setAdviceNotes('');
                        setAdviceTask(task);
                      }}
                    />
                  </View>
                </View>
              </Card>
            );
          })}
        </View>
      )}

      {/* Clinical advice */}
      <Sheet
        visible={!!adviceTask}
        onClose={() => setAdviceTask(null)}
        title={adviceTask?.name}
        closeLabel={tr('बंद करें', 'बंद करा', 'Close')}
      >
        <View style={styles.sheetBody}>
          <Field
            label={tr('नैदानिक सलाह', 'वैद्यकीय सल्ला', 'Clinical advice')} voice="long"
            value={adviceNotes}
            onChangeText={setAdviceNotes}
            multiline
            helper={tr('आशा को भेजी जाएगी', 'आशाला पाठवला जाईल', 'Will be sent to the ASHA')}
          />
          {adviceSaved ? <StatusBanner type="success" message={tr('सलाह भेजी गई', 'सल्ला पाठवला', 'Advice sent')} /> : null}
          <Button label={tr('सहेजें व स्वीकृत करें', 'जतन व मंजूर करा', 'Save & approve')} icon={Check} onPress={handleSaveAdvice} />
        </View>
      </Sheet>
    </Screen>
  );
};

// ---------------------------------------------------------------------------------------------

const InfoLine: React.FC<{ icon: React.ComponentType<any>; label: string; value: string; tint?: string }> = ({
  icon: Icon,
  label,
  value,
  tint = color.text,
}) => (
  <View style={styles.infoLine}>
    <Icon size={16} color={tint} strokeWidth={2} />
    <Text style={[text.body, styles.flex, { color: tint }]}>
      <Text style={styles.infoLabel}>{label}: </Text>
      {value}
    </Text>
  </View>
);

const StatusBanner: React.FC<{ type: 'success' | 'error'; message: string }> = ({ type, message }) => (
  <View style={[styles.banner, type === 'error' ? styles.bannerError : styles.bannerOk]} accessibilityLiveRegion="polite">
    {type === 'error' ? (
      <AlertTriangle size={18} color={color.red} strokeWidth={2} />
    ) : (
      <CircleCheck size={18} color={color.green} strokeWidth={2} />
    )}
    <Text style={[text.body, styles.flex, { color: type === 'error' ? color.redText : color.greenText }]}>{message}</Text>
  </View>
);

const styles = StyleSheet.create({
  flex: { flex: 1 },
  list: { gap: space.md },
  pressed: { opacity: 0.85 },
  inline: { flexDirection: 'row', alignItems: 'center', gap: space.xs },

  // KPI grid (2 × 2)
  statGrid: { flexDirection: 'row', flexWrap: 'wrap', marginHorizontal: -space.xs },
  statCell: { width: '50%', padding: space.xs },

  // Workers
  workerHead: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  avatar: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: color.accentSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarAnm: { backgroundColor: color.lineSoft },
  avatarText: { fontSize: 15, fontWeight: '800', color: color.accentPressed },
  avatarTextAnm: { color: color.text },
  statRow: { flexDirection: 'row', gap: space.md, marginTop: space.md },
  pillLeft: { flexDirection: 'row', marginTop: space.md },

  // Referrals
  refHead: { flexDirection: 'row', alignItems: 'flex-start', gap: space.md },
  reason: { marginTop: space.sm },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space.sm, marginTop: space.md },
  callChip: {
    minHeight: 40,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    paddingHorizontal: space.md,
    borderRadius: radius.pill,
    backgroundColor: color.accentSoft,
    borderWidth: 1,
    borderColor: color.accentLine,
  },
  infoBox: { marginTop: space.md, padding: space.md, borderRadius: radius.control, borderWidth: 1, gap: space.sm },
  infoNeutral: { backgroundColor: color.canvas, borderColor: color.line },
  infoAmber: { backgroundColor: color.amberSoft, borderColor: color.amberLine },
  infoAccent: { backgroundColor: color.accentSoft, borderColor: color.accentLine },
  infoLine: { flexDirection: 'row', alignItems: 'flex-start', gap: space.sm },
  infoLabel: { fontWeight: '700' },
  metaRow: { flexDirection: 'row', alignItems: 'center', gap: space.md, marginTop: space.md },
  actions: { flexDirection: 'row', gap: space.md, marginTop: space.lg },

  // Sheets
  sheetBody: { gap: space.lg, paddingBottom: space.lg },
  banner: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: space.sm,
    padding: space.md,
    borderRadius: radius.control,
    borderWidth: 1,
  },
  bannerError: { backgroundColor: color.redSoft, borderColor: color.redLine },
  bannerOk: { backgroundColor: color.greenSoft, borderColor: color.greenLine },
});
