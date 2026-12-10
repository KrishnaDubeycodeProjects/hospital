/**
 * ANM home — three bottom-tab views on the shared design kit:
 *   Today   (queue)   : survey forms ASHAs sent to this ANM, grouped per ASHA, awaiting review
 *   Workers (workers) : ASHAs assigned to this ANM
 *   Session (session) : VHND session folders, create, session QR, receive ASHA data QR
 * ANM is the clinical validator (BP, Hb, vaccines with batch). Only real data is shown.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BroadcastInbox } from '../components/BroadcastInbox';
import { View, Text, StyleSheet, Platform } from 'react-native';
import {
  ClipboardList,
  Users,
  QrCode,
  Plus,
  ScanLine,
  Syringe,
  HeartPulse,
  Activity,
  Trash2,
  MapPin,
  CircleCheck,
  CloudOff,
  RotateCcw,
  Inbox,
  type LucideIcon,
} from 'lucide-react-native';
import { scanQrFromImageFile } from '../utils/qrScannerHelper';
import { SyncApi, AnmAshaWorker } from '../api/syncApi';
import { useOfflineData } from '../context/OfflineDataContext';
import { RealQrCode } from '../components/RealQrCode';
import { MetricStrip, MiniColumnChart } from '../components/VisualCharts';
import { AnmSessionFolder } from '../types/storage';
import {
  Screen,
  Card,
  ListRow,
  StatusPill,
  SectionTitle,
  EmptyState,
  SkeletonRows,
  Button,
  IconButton,
  Chips,
  Field,
  Sheet,
  Stat,
  Tone,
  color,
  space,
  text,
  useTr,
} from '../ui';

interface AnmOpenFormsScreenProps {
  onSelectAsha?: (worker: { name: string; village: string; phone: string }) => void;
  /** Bottom-tab view: queue (form queue), workers, or VHND session QR. */
  view?: 'queue' | 'workers' | 'session';
}

type Category = AnmSessionFolder['category'];

interface IncomingRow {
  asha_worker_phone: string;
  count: number;
}

const last10 = (p?: string) => (p || '').replace(/[^0-9]/g, '').slice(-10);

export const AnmOpenFormsScreen: React.FC<AnmOpenFormsScreenProps> = ({ onSelectAsha, view = 'queue' }) => {
  const tr = useTr();
  const { anmSessions, createAnmSession, receiveRecordsInAnmSession, deleteAnmSession, childVaccinations, isOnline } =
    useOfflineData();

  // ---------------------------------------------------------------- server data (queue + workers)
  const [workers, setWorkers] = useState<AnmAshaWorker[]>([]);
  const [incoming, setIncoming] = useState<IncomingRow[]>([]);
  const [loadState, setLoadState] = useState<'loading' | 'ready' | 'error'>('loading');

  const load = useCallback(async () => {
    setLoadState('loading');
    try {
      const [w, inc] = await Promise.all([SyncApi.getAnmAshas(), SyncApi.getAnmIncomingData()]);
      setWorkers(w);
      setIncoming(Array.isArray(inc) ? inc : []);
      setLoadState('ready');
    } catch {
      setLoadState('error');
    }
  }, []);

  useEffect(() => {
    if (view !== 'session') load();
  }, [view, load]);

  const workerByPhone = useMemo(() => new Map(workers.map((w) => [last10(w.phone), w])), [workers]);
  const queue = useMemo(
    () =>
      incoming
        .map((r) => ({ ...r, count: Number(r.count) || 0, worker: workerByPhone.get(last10(r.asha_worker_phone)) }))
        .filter((r) => r.count > 0)
        .sort((a, b) => b.count - a.count),
    [incoming, workerByPhone]
  );
  const totalForms = queue.reduce((s, r) => s + r.count, 0);

  // ---------------------------------------------------------------- sessions
  const [showCreate, setShowCreate] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newCategory, setNewCategory] = useState<Category>('CHILD_VAX');
  const [newLocation, setNewLocation] = useState('');
  const [newNotes, setNewNotes] = useState('');
  const [titleError, setTitleError] = useState<string | null>(null);
  const [qrSession, setQrSession] = useState<AnmSessionFolder | null>(null);
  const [inspected, setInspected] = useState<AnmSessionFolder | null>(null);

  const [showScan, setShowScan] = useState(false);
  const [scanNotice, setScanNotice] = useState<{ tone: Tone; msg: string } | null>(null);
  const [payload, setPayload] = useState('');
  const fileInputRef = useRef<any>(null);

  const catMeta = (c: Category): { icon: LucideIcon; tone: Tone; label: string } =>
    c === 'CHILD_VAX'
      ? { icon: Syringe, tone: 'accent', label: tr('Child immunisation', 'बाल लसीकरण') }
      : c === 'ANC'
      ? { icon: HeartPulse, tone: 'red', label: tr('Antenatal check-up', 'प्रसूतीपूर्व तपासणी') }
      : { icon: Activity, tone: 'amber', label: tr('NCD screening', 'NCD तपासणी') };

  const closeScanSoon = () =>
    setTimeout(() => {
      setShowScan(false);
      setScanNotice(null);
      setPayload('');
    }, 1800);

  /** ASHA data QR payload → add records to the matching session. Invalid codes add nothing. */
  const processPayload = async (raw: string) => {
    let data: any;
    try {
      data = JSON.parse(raw);
    } catch {
      setScanNotice({ tone: 'red', msg: tr('QR code could not be read', 'QR कोड वाचता आला नाही') });
      return;
    }
    const cat: Category = ['CHILD_VAX', 'ANC', 'NCD'].includes(data.c || data.cluster) ? data.c || data.cluster : 'CHILD_VAX';
    const cnt = Number(data.cnt ?? data.count ?? (Array.isArray(data.items) ? data.items.length : 0));
    if (!Number.isFinite(cnt) || cnt <= 0) {
      setScanNotice({ tone: 'amber', msg: tr('No records found in the code', 'कोडमध्ये नोंदी नाहीत') });
      return;
    }
    await receiveRecordsInAnmSession(cat, cnt);
    const who = data.n || data.ashaName;
    setScanNotice({
      tone: 'green',
      msg: `${who ? `${who}: ` : ''}${cnt} ${tr(cnt === 1 ? 'record received' : 'records received', cnt === 1 ? 'नोंद मिळाली' : 'नोंदी मिळाल्या')}`,
    });
    closeScanSoon();
  };

  const handleFileScan = async (e: any) => {
    const file = e.target?.files?.[0];
    if (!file) return;
    setScanNotice({ tone: 'accent', msg: tr('Scanning…', 'स्कॅन होत आहे…') });
    try {
      const decoded = await scanQrFromImageFile(file);
      await processPayload(decoded);
    } catch {
      setScanNotice({ tone: 'red', msg: tr('QR not found — take a clear photo', 'QR मिळाला नाही — स्पष्ट फोटो घ्या') });
    }
  };

  const handleCreate = async () => {
    if (!newTitle.trim()) {
      setTitleError(tr('Enter a title', 'शीर्षक लिहा'));
      return;
    }
    const created = await createAnmSession({
      title: newTitle.trim(),
      category: newCategory,
      studyType: catMeta(newCategory).label,
      notes: newNotes.trim(),
      location: newLocation.trim() || tr('Sub-centre', 'उपकेंद्र'),
    });
    setNewTitle('');
    setNewNotes('');
    setNewLocation('');
    setTitleError(null);
    setShowCreate(false);
    setQrSession(created); // show QR immediately so ASHAs can scan
  };

  // ---------------------------------------------------------------- shared states
  const serverState = (empty: React.ReactNode) =>
    loadState === 'loading' ? (
      <SkeletonRows count={4} />
    ) : loadState === 'error' ? (
      <EmptyState
        icon={CloudOff}
        tone="amber"
        title={isOnline ? tr('Data not loaded', 'डेटा लोड झाला नाही') : tr('No internet connection', 'इंटरनेट नाही')}
        action={<Button label={tr('Try again', 'पुन्हा प्रयत्न करा')} icon={RotateCcw} variant="secondary" full={false} onPress={load} />}
      />
    ) : (
      empty
    );

  // ---------------------------------------------------------------- views
  if (view === 'queue') {
    return (
      <Screen>
        <BroadcastInbox />
        <MetricStrip
          items={[
            { key: 'forms', value: totalForms, label: tr('Pending', 'प्रलंबित'), icon: ClipboardList, tone: totalForms > 0 ? 'amber' : 'green' },
            { key: 'ashas', value: queue.length, label: tr('ASHAs', 'आशा'), icon: Users, tone: 'accent' },
            { key: 'sess', value: anmSessions.length, label: tr('Sessions', 'सत्रे'), icon: QrCode, tone: 'neutral' },
            { key: 'vax', value: childVaccinations.length, label: tr('Child Vax', 'लसीकरण'), icon: Syringe, tone: 'green' },
          ]}
        />
        {queue.length > 0 ? (
          <MiniColumnChart
            title={tr('Forms per ASHA', 'आशा-निहाय फॉर्म')}
            data={queue.slice(0, 6).map((r) => ({
              key: r.asha_worker_phone,
              label: (r.worker?.name || tr('ASHA', 'आशा')).split(' ')[0],
              value: r.count,
              tone: r.count >= 5 ? 'red' : 'amber',
              onPress: () =>
                onSelectAsha?.({
                  name: r.worker?.name || tr('ASHA Worker', 'आशा कार्यकर्ती'),
                  village: r.worker?.villageName || '',
                  phone: r.asha_worker_phone,
                }),
            }))}
          />
        ) : null}
        <SectionTitle label={tr('Review Queue', 'पडताळणी यादी')} count={queue.length} />
        {loadState === 'ready' && queue.length === 0 ? (
          <EmptyState icon={CircleCheck} title={tr('No forms pending', 'कोणताही फॉर्म बाकी नाही')} />
        ) : loadState === 'ready' ? (
          <View style={styles.list}>
            {queue.map((r) => (
              <ListRow
                key={r.asha_worker_phone}
                icon={ClipboardList}
                tone="amber"
                title={r.worker?.name || tr('ASHA Worker', 'आशा कार्यकर्ती')}
                subtitle={r.worker?.villageName || undefined}
                onPress={() => onSelectAsha?.({ name: r.worker?.name || tr('ASHA Worker', 'आशा कार्यकर्ती'), village: r.worker?.villageName || '', phone: r.asha_worker_phone })}
                right={<StatusPill tone="amber" label={`${r.count} ${tr(r.count === 1 ? 'Form' : 'Forms', 'फॉर्म')}`} />}
              />
            ))}
          </View>
        ) : (
          serverState(null)
        )}
      </Screen>
    );
  }

  if (view === 'workers') {
    return (
      <Screen>
        <SectionTitle label={tr('My ASHAs', 'माझ्या आशा')} count={loadState === 'ready' ? workers.length : undefined} />
        {loadState === 'ready' ? (
          workers.length === 0 ? (
            <EmptyState icon={Users} tone="neutral" title={tr('No ASHA linked', 'कोणतीही आशा जोडलेली नाही')} />
          ) : (
            <View style={styles.list}>
              {workers.map((w) => {
                const pending = queue.find((q) => last10(q.asha_worker_phone) === last10(w.phone))?.count || 0;
                return (
                  <ListRow
                    key={w.phone}
                    icon={Users}
                    tone="accent"
                    title={w.name}
                    subtitle={w.villageName || undefined}
                    onPress={() => onSelectAsha?.({ name: w.name, village: w.villageName || '', phone: w.phone })}
                    right={
                      pending > 0 ? (
                        <StatusPill tone="amber" label={`${pending} ${tr(pending === 1 ? 'Form' : 'Forms', 'फॉर्म')}`} />
                      ) : (
                        <StatusPill tone="green" label={tr('Up to date', 'अद्ययावत')} />
                      )
                    }
                  />
                );
              })}
            </View>
          )
        ) : (
          serverState(null)
        )}
      </Screen>
    );
  }

  // session view
  return (
    <Screen>
      {Platform.OS === 'web' ? (
        <input type="file" accept="image/*" ref={fileInputRef} style={{ display: 'none' }} onChange={handleFileScan} />
      ) : null}

      <View style={styles.actionsRow}>
        <View style={styles.flex}>
          <Button label={tr('New session', 'नवीन सत्र')} icon={Plus} onPress={() => setShowCreate(true)} />
        </View>
        <View style={styles.flex}>
          <Button label={tr('Scan ASHA QR', 'आशा QR स्कॅन')} icon={ScanLine} variant="secondary" onPress={() => setShowScan(true)} />
        </View>
      </View>

      <SectionTitle label={tr('VHND sessions', 'VHND सत्रे')} count={anmSessions.length} />
      {anmSessions.length === 0 ? (
        <EmptyState icon={Inbox} tone="neutral" title={tr('No sessions yet', 'अजून सत्र नाही')} />
      ) : (
        <View style={styles.list}>
          {anmSessions.map((s) => {
            const meta = catMeta(s.category);
            const deletable = s.id.startsWith('sess-') && Number(s.id.replace('sess-', '')) > 1000;
            return (
              <Card key={s.id} tone={meta.tone}>
                <ListRow
                  icon={meta.icon}
                  tone={meta.tone}
                  title={s.title}
                  subtitle={[s.date, s.location].filter(Boolean).join(' • ')}
                  onPress={() => setInspected(s)}
                  right={
                    <StatusPill
                      tone={s.recordsCount > 0 ? 'green' : 'neutral'}
                      label={`${s.recordsCount} ${tr(s.recordsCount === 1 ? 'Record' : 'Records', s.recordsCount === 1 ? 'नोंद' : 'नोंदी')}`}
                    />
                  }
                />
                <View style={styles.sessionActions}>
                  <View style={styles.flex}>
                    <Button label={tr('Show QR', 'QR दाखवा')} icon={QrCode} variant="secondary" onPress={() => setQrSession(s)} />
                  </View>
                  {deletable ? (
                    <IconButton icon={Trash2} tone="red" filled label={tr('Delete session', 'सत्र काढा')} onPress={() => deleteAnmSession(s.id)} />
                  ) : null}
                </View>
              </Card>
            );
          })}
        </View>
      )}

      {/* Create session */}
      <Sheet visible={showCreate} scrollable onClose={() => setShowCreate(false)} title={tr('New session', 'नवीन सत्र')} closeLabel={tr('Close', 'बंद करा')}>
        <Chips
          value={newCategory}
          onChange={setNewCategory}
          options={(['CHILD_VAX', 'ANC', 'NCD'] as Category[]).map((c) => ({ key: c, label: catMeta(c).label, tone: catMeta(c).tone }))}
        />
        <Field
          label={tr('Session name', 'सत्राचे नाव')} voice="text"
          value={newTitle}
          onChangeText={(v) => {
            setNewTitle(v);
            if (titleError) setTitleError(null);
          }}
          error={titleError}
        />
        <Field
          label={tr('Location', 'ठिकाण')} voice="text"
          value={newLocation}
          onChangeText={setNewLocation}
          helper={tr('e.g. Anganwadi centre', 'उदा. अंगणवाडी केंद्र')}
          right={<MapPin size={18} color={color.faint} />}
        />
        <Field label={tr('Note', 'टीप')} value={newNotes} voice="long" onChangeText={setNewNotes} multiline />
        <Button label={tr('Create session', 'सत्र तयार करा')} icon={QrCode} onPress={handleCreate} />
      </Sheet>

      {/* Session QR for ASHAs to scan */}
      <Sheet
        visible={!!qrSession}
        onClose={() => setQrSession(null)}
        title={qrSession?.title}
        closeLabel={tr('Close', 'बंद करा')}
      >
        {qrSession ? (
          <View style={styles.qrWrap}>
            <StatusPill tone={catMeta(qrSession.category).tone} label={catMeta(qrSession.category).label} />
            <RealQrCode value={qrSession.qrCodeValue} size={220} label={qrSession.qrCodeValue} />
            <Text style={[text.body, styles.center]}>{tr('Scan this QR from the ASHA phone', 'आशा फोनवरून हा QR स्कॅन करा')}</Text>
            <Button label={tr('Done', 'पूर्ण')} icon={CircleCheck} onPress={() => setQrSession(null)} />
          </View>
        ) : null}
      </Sheet>

      {/* Session records */}
      <Sheet visible={!!inspected} onClose={() => setInspected(null)} title={inspected?.title} closeLabel={tr('Close', 'बंद करा')}>
        {inspected ? (
          inspected.category === 'CHILD_VAX' && childVaccinations.length > 0 ? (
            <View style={styles.list}>
              {childVaccinations.slice(0, 20).map((c) => {
                const statuses = Object.values(c.vaccines || {});
                const due = statuses.filter((v) => v === 'Due').length;
                const given = statuses.filter((v) => v === 'Given').length;
                return (
                  <ListRow
                    key={c.id}
                    icon={Syringe}
                    tone={due > 0 ? 'amber' : 'green'}
                    title={c.childName}
                    subtitle={`${c.ageMonths} ${tr(c.ageMonths === 1 ? 'month' : 'months', c.ageMonths === 1 ? 'महिना' : 'महिने')}${c.mctsCode ? ` • ${c.mctsCode}` : ''}`}
                    right={
                      due > 0 ? (
                        <StatusPill tone="amber" label={`${due} ${tr('Due', 'देय')}`} />
                      ) : (
                        <StatusPill tone="green" label={`${given} ${tr('Given', 'दिल्या')}`} />
                      )
                    }
                  />
                );
              })}
            </View>
          ) : (
            <EmptyState
              icon={inspected.recordsCount > 0 ? CircleCheck : Inbox}
              tone={inspected.recordsCount > 0 ? 'green' : 'neutral'}
              title={
                inspected.recordsCount > 0
                  ? `${inspected.recordsCount} ${tr(inspected.recordsCount === 1 ? 'record received' : 'records received', inspected.recordsCount === 1 ? 'नोंद मिळाली' : 'नोंदी मिळाल्या')}`
                  : tr('No records yet', 'अजून नोंद नाही')
              }
            />
          )
        ) : null}
      </Sheet>

      {/* Receive ASHA data QR */}
      <Sheet
        visible={showScan}
        scrollable
        onClose={() => {
          setShowScan(false);
          setScanNotice(null);
        }}
        title={tr('Scan ASHA QR', 'आशा QR स्कॅन')}
        closeLabel={tr('Close', 'बंद करा')}
      >
        {scanNotice ? <StatusPill tone={scanNotice.tone} label={scanNotice.msg} /> : null}
        {Platform.OS === 'web' ? (
          <Button
            label={tr('Choose QR photo', 'QR फोटो निवडा')}
            icon={ScanLine}
            onPress={() => fileInputRef.current && fileInputRef.current.click()}
          />
        ) : null}
        <Field label={tr('Or enter code', 'किंवा कोड लिहा')} value={payload} onChangeText={setPayload} multiline />
        <Button
          label={tr('Add data', 'डेटा जोडा')}
          icon={CircleCheck}
          disabled={!payload.trim()}
          onPress={() => processPayload(payload.trim())}
        />
      </Sheet>
    </Screen>
  );
};

const styles = StyleSheet.create({
  flex: { flex: 1, minWidth: 0 },
  center: { textAlign: 'center' },
  statsRow: { flexDirection: 'row', alignItems: 'center', gap: space.md, flexWrap: 'wrap' },
  vr: { width: 1, alignSelf: 'stretch', backgroundColor: color.line },
  list: { gap: space.sm },
  actionsRow: { flexDirection: 'row', flexWrap: 'wrap', gap: space.md },
  sessionActions: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space.sm, marginTop: space.md },
  qrWrap: { alignItems: 'center', gap: space.md },
});
