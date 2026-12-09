/**
 * CHO sector screen. Bottom-tab view selects the content:
 *   - 'referrals' : sector KPIs + open referrals with approve / clinical advice.
 *   - 'workers'   : ASHA & ANM roster + CHO onboarding (the only way workers are registered).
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
  Chips,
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
  isChoAdded: boolean;
  attendanceStatus?: string;
  completedFlatsToday?: number;
  totalFieldMinsToday?: number;
};

export const ChoDashboardScreen: React.FC<{ view?: 'referrals' | 'workers' }> = ({ view = 'referrals' }) => {
  const { addWorkerByCho, resetWorkerPasswordByCho } = useAuth();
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
  const [newLang, setNewLang] = useState<'en' | 'mr'>('en');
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

  useEffect(() => {
    loadAuthorizedWorkers();
    loadSectorWorkers();
  }, []);

  const resetAddForm = () => {
    setNewName('');
    setNewPhone('');
    setNewVillage('');
    setNewRole('ASHA');
    setNewLang('en');
    setAddStatus(null);
  };

  const handleAddWorker = async () => {
    if (!newName.trim()) {
      setAddStatus({ type: 'error', text: tr('Enter name', 'नाव टाका') });
      return;
    }
    const digits = newPhone.replace(/[^0-9]/g, '');
    if (digits.length !== 10) {
      setAddStatus({ type: 'error', text: tr('Enter a 10-digit number', '10 अंकी नंबर टाका') });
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
      if (!result.initialPassword) {
        setTimeout(() => {
          setShowAdd(false);
          resetAddForm();
        }, 1600);
      }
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
    ...sectorWorkers.map((w) => ({
      id: `s-${tenDigits(w.phone)}`,
      name: w.name,
      role: (String(w.role).toUpperCase() === 'ANM' ? 'ANM' : 'ASHA') as 'ASHA' | 'ANM',
      village: w.villageName || '',
      phone: w.phone,
      families: w.familyCount,
      surveys: w.surveyCount,
      referrals: w.pendingReferralCount,
      isChoAdded: false,
      attendanceStatus: w.attendanceStatus || 'NOT_MARKED',
      completedFlatsToday: w.completedFlatsToday || 0,
      totalFieldMinsToday: w.totalFieldMinsToday || 0,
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

  const roleLabel = (r: 'ASHA' | 'ANM') => (r === 'ANM' ? tr('ANM', 'एएनएम') : tr('ASHA', 'आशा'));

  // =============================================================================================
  // Workers view
  // =============================================================================================
  if (view === 'workers') {
    return (
      <Screen>
        <Button
          label={tr('Add worker', 'कार्यकर्ता जोडा')}
          icon={UserPlus}
          onPress={() => {
            resetAddForm();
            setShowAdd(true);
          }}
        />

        {/* NHM work messages to the sector (compose · read / done counts · withdraw) */}
        <ChoBroadcastPanel />

        <SectionTitle label={tr('Workers', 'कार्यकर्ते')} count={allWorkers.length} />
        {workersError ? (
          <Card tone="amber">
            <Text style={text.body}>{tr('Worker list not loaded', 'कार्यकर्ता यादी लोड झाली नाही')}</Text>
            <Button label={tr('Try again', 'पुन्हा प्रयत्न करा')} icon={RefreshCw} variant="secondary" onPress={loadSectorWorkers} />
          </Card>
        ) : null}
        {!workersLoading && !workersError && allWorkers.length === 0 ? (
          <EmptyState icon={Users} title={tr('No ASHA workers registered', 'कोणतीही आशा कार्यकर्ती नोंदणीकृत नाही')} />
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
                {w.role === 'ASHA' && w.attendanceStatus && w.attendanceStatus !== 'NOT_MARKED' ? (
                  <StatusPill
                    tone={w.attendanceStatus === 'PRESENT' ? 'green' : w.attendanceStatus === 'OD' ? 'accent' : 'red'}
                    label={w.attendanceStatus}
                  />
                ) : null}
                <ChevronRight size={20} color={color.faint} strokeWidth={2} />
              </View>
              <View style={styles.statRow}>
                <Stat value={w.families} label={tr('Families', 'कुटुंबे')} />
                <Stat value={w.completedFlatsToday ?? 0} label={tr('Today flats', 'आज फ्लॅट')} />
                <Stat value={w.referrals} label={tr('Referrals', 'रेफरल')} tone={w.referrals > 0 ? 'red' : 'neutral'} />
              </View>
              {w.isChoAdded ? (
                <View style={styles.pillLeft}>
                  <StatusPill tone="green" icon={ShieldCheck} label={tr('CHO authorised', 'सीएचओ अधिकृत')} />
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
          closeLabel={tr('Close', 'बंद करा')}
        >
          {selectedWorker ? (
            <View style={styles.sheetBody}>
              <ListRow icon={MapPin} title={selectedWorker.village || '—'} subtitle={roleLabel(selectedWorker.role)} />
              <ListRow
                icon={Phone}
                title={selectedWorker.phone}
                subtitle={tr('Call', 'कॉल करा')}
                onPress={() => Linking.openURL(`tel:${selectedWorker.phone}`)}
              />
              <View style={styles.statRow}>
                <Stat value={selectedWorker.families} label={tr('Families', 'कुटुंबे')} />
                <Stat value={selectedWorker.surveys} label={tr('Surveys', 'सर्वे')} />
                <Stat value={selectedWorker.referrals} label={tr('Referrals', 'रेफरल')} tone={selectedWorker.referrals > 0 ? 'red' : 'neutral'} />
              </View>
              {selectedWorker.role === 'ASHA' ? (
                <Card>
                  <Text style={text.label}>{tr('Today attendance / OD', 'आजची हजेरी / OD स्थिती')}</Text>
                  <Chips
                    value={(selectedWorker.attendanceStatus as 'PRESENT' | 'OD' | 'ABSENT') || 'PRESENT'}
                    onChange={async (st) => {
                      const ok = await SyncApi.markChoWorkerAttendance(selectedWorker.phone, st);
                      if (ok) {
                        setSelectedWorker((prev) => (prev ? { ...prev, attendanceStatus: st } : prev));
                        loadSectorWorkers();
                      }
                    }}
                    options={[
                      { key: 'PRESENT', label: tr('Present', 'हजर'), tone: 'green' },
                      { key: 'OD', label: tr('OD', 'ऑन ड्युटी (OD)'), tone: 'accent' },
                      { key: 'ABSENT', label: tr('Absent', 'गैरहजर'), tone: 'red' },
                    ]}
                  />
                </Card>
              ) : null}
            </View>
          ) : null}
        </Sheet>

        {/* CHO onboarding */}
        <Sheet
          visible={showAdd}
          onClose={() => setShowAdd(false)}
          title={tr('New worker', 'नवीन कार्यकर्ता')}
          closeLabel={tr('Close', 'बंद करा')}
        >
          <ScrollView contentContainerStyle={styles.sheetBody} keyboardShouldPersistTaps="handled">
            {addStatus ? <StatusBanner type={addStatus.type} message={addStatus.text} /> : null}

            <Text style={text.label}>{tr('Role', 'पद')}</Text>
            <Segmented
              options={[
                { key: 'ASHA', label: tr('ASHA', 'आशा') },
                { key: 'ANM', label: tr('ANM', 'एएनएम') },
              ]}
              value={newRole}
              onChange={setNewRole}
            />
            <Field label={tr('Full name', 'पूर्ण नाव')} voice="name" value={newName} onChangeText={setNewName} />
            <Field
              label={tr('Mobile number', 'मोबाइल नंबर')} voice="phone"
              value={newPhone}
              onChangeText={(v) => setNewPhone(v.replace(/[^0-9]/g, '').slice(0, 10))}
              keyboardType="number-pad"
              maxLength={10}
              placeholder="98765 43210"
            />
            <Field label={tr('Village / sub-centre', 'गाव / उपकेंद्र')} voice="text" value={newVillage} onChangeText={setNewVillage} />
            <Text style={text.label}>{tr('App language', 'ॲप भाषा')}</Text>
            <Segmented
              options={[
                { key: 'en', label: 'English' },
                { key: 'mr', label: 'मराठी' },
              ]}
              value={newLang}
              onChange={setNewLang}
            />
            <Button label={tr('Authorise', 'अधिकृत करा')} icon={ShieldCheck} loading={addLoading} onPress={handleAddWorker} />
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
            <Stat value={pendingReferralCount} label={tr('Pending referrals', 'प्रलंबित रेफरल')} tone="amber" />
          </Card>
        </View>
        <View style={styles.statCell}>
          <Card tone="green">
            <Stat value={approvedReferralCount} label={tr('Verified referrals', 'सत्यापित रेफरल')} tone="green" />
          </Card>
        </View>
      </View>

      <SectionTitle label={tr('Open referrals', 'प्रलंबित संदर्भ')} count={urgentTasks.length} />

      {urgentTasks.length === 0 ? (
        <EmptyState icon={CircleCheck} title={tr('No referrals', 'रेफरल नाही')} />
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
                        task.age ? `${task.age} ${tr('yrs', 'वर्षे')}` : null,
                        task.gender || null,
                        task.houseNumber ? `${tr('House', 'घर')} ${task.houseNumber}` : null,
                        task.villageName || null,
                      ]
                        .filter(Boolean)
                        .join(' • ')}
                    </Text>
                  </View>
                  <StatusPill
                    tone={isApproved ? 'green' : 'red'}
                    icon={isApproved ? Check : AlertTriangle}
                    label={isApproved ? tr('Approved', 'मंजूर') : tr('Urgent', 'अति-तातडीचे')}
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
                        accessibilityLabel={`${tr('Call', 'कॉल करा')} ${task.phone}`}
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
                      <InfoLine icon={Activity} label={tr('Diagnosis', 'निदान')} value={task.condition} />
                    ) : null}
                    {task.vitals ? (
                      <InfoLine icon={ClipboardList} label={tr('Check-up', 'तपासणी')} value={task.vitals} />
                    ) : null}
                  </View>
                ) : null}

                {/* Prescription */}
                {task.prescriptionDetails ? (
                  <View style={[styles.infoBox, styles.infoAmber]}>
                    <InfoLine icon={Pill} label={tr('Medicine', 'औषध')} value={task.prescriptionDetails} tint={color.amberText} />
                    {task.prescriptionDeadline ? (
                      <InfoLine icon={Clock} label={tr('Deadline', 'मुदत')} value={task.prescriptionDeadline} tint={color.redText} />
                    ) : null}
                  </View>
                ) : null}

                {/* Source + due */}
                <View style={styles.metaRow}>
                  <Text style={[text.caption, styles.flex]} numberOfLines={1}>
                    {task.doctorName
                      ? `${tr('Doctor', 'डॉक्टर')} ${task.doctorName}`
                      : `${tr('ASHA', 'आशा')} ${task.ashaWorkerPhone || ''}`}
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
                    <InfoLine icon={FileText} label={tr('CHO advice', 'सीएचओ सल्ला')} value={task.choAdvice} tint={color.accentPressed} />
                  </View>
                ) : null}

                {/* Actions */}
                <View style={styles.actions}>
                  <View style={styles.flex}>
                    <Button
                      label={isApproved ? tr('Approved', 'मंजूर') : tr('Approve', 'मंजूर करा')}
                      icon={Check}
                      disabled={isApproved}
                      onPress={() => handleApprove(task.id)}
                    />
                  </View>
                  <View style={styles.flex}>
                    <Button
                      label={tr('Write advice', 'सल्ला लिहा')}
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
        scrollable
        onClose={() => setAdviceTask(null)}
        title={adviceTask?.name}
        closeLabel={tr('Close', 'बंद करा')}
      >
        <View style={styles.sheetBody}>
          <Field
            label={tr('Clinical advice', 'वैद्यकीय सल्ला')} voice="long"
            value={adviceNotes}
            onChangeText={setAdviceNotes}
            multiline
            helper={tr('Will be sent to the ASHA', 'आशाला पाठवला जाईल')}
          />
          {adviceSaved ? <StatusBanner type="success" message={tr('Advice sent', 'सल्ला पाठवला')} /> : null}
          <Button label={tr('Save & approve', 'जतन व मंजूर करा')} icon={Check} onPress={handleSaveAdvice} />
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
  flex: { flex: 1, minWidth: 0 },
  list: { gap: space.md },
  pressed: { opacity: 0.85 },
  inline: { flexDirection: 'row', alignItems: 'center', gap: space.xs, flexWrap: 'wrap' },

  // KPI grid (2 × 2)
  statGrid: { flexDirection: 'row', flexWrap: 'wrap', marginHorizontal: -space.xs },
  statCell: { minWidth: 140, flex: 1, padding: space.xs },

  // Workers
  workerHead: { flexDirection: 'row', alignItems: 'center', gap: space.md, flexWrap: 'wrap' },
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
  statRow: { flexDirection: 'row', flexWrap: 'wrap', gap: space.md, marginTop: space.md },
  pillLeft: { flexDirection: 'row', marginTop: space.md },

  // Referrals
  refHead: { flexDirection: 'row', alignItems: 'flex-start', gap: space.md },
  reason: { marginTop: space.sm },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space.sm, marginTop: space.md },
  callChip: {
    minHeight: 44,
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
  metaRow: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: space.md, marginTop: space.md },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: space.md, marginTop: space.lg },

  // Sheets
  sheetBody: { gap: space.lg, paddingBottom: space.xxl },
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
