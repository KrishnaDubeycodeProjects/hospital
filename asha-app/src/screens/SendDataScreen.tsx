/**
 * Send records — offline ANM QR handoff (scan ANM session / show ASHA data QR) and upload/download updates.
 */
import React, { useState, useRef } from 'react';
import { View, Text, StyleSheet, ActivityIndicator, Platform } from 'react-native';
import {
  QrCode,
  Keyboard,
  Info,
  Syringe,
  Baby,
  Activity,
  Send,
  Camera,
  Image as ImageIcon,
  RefreshCw,
  ArrowDownCircle,
  ArrowUpCircle,
  Clock,
  Maximize2,
  CircleCheck,
  Scan,
  LucideIcon,
} from 'lucide-react-native';
import { scanQrFromImageFile, parseQrIdentifier } from '../utils/qrScannerHelper';
import { validateAnmIdentifier } from '../services/syncValidation';
import { useOfflineData } from '../context/OfflineDataContext';
import { useAuth } from '../context/AuthContext';
import { RealQrCode } from '../components/RealQrCode';
import { OfflineStorageService } from '../storage/OfflineStorageService';
import {
  AppBar,
  Screen,
  Card,
  Button,
  IconButton,
  IconBadge,
  StatusPill,
  Stat,
  Segmented,
  Chips,
  Field,
  Tone,
  color,
  radius,
  space,
  text,
  useTr,
} from '../ui';

type Cluster = 'CHILD_VAX' | 'ANC' | 'NCD';

interface SendDataScreenProps {
  onBack: () => void;
  onSuccess: () => void;
}

export const SendDataScreen: React.FC<SendDataScreenProps> = ({
  onBack,
  onSuccess,
}) => {
  const {
    childVaccinations,
    surveys,
    members,
    followUps,
    outbox,
    anmSessions,
    pendingSyncCount,
    isSyncing,
    triggerSync,
    sendToAnm,
  } = useOfflineData();
  const tr = useTr();
  const { user } = useAuth();
  // Assigned ANM from the worker profile. Used when the ANM scans "My QR".
  const assignedAnmPhone = (() => {
    const d = (user.assignedAnm || '').replace(/[^0-9]/g, '');
    return d.length >= 10 ? d.slice(-10) : '';
  })();
  const [handoffError, setHandoffError] = useState<string | null>(null);

  const [syncMode, setSyncMode] = useState<'IN_OUT' | 'ANM_QR'>('ANM_QR');
  const [qrSubMode, setQrSubMode] = useState<'SCAN' | 'SHOW'>('SCAN');
  const [ashaQrData, setAshaQrData] = useState<string>('');
  const [isQrZoomed, setIsQrZoomed] = useState(false);
  const [syncFeedback, setSyncFeedback] = useState<string | null>(null);
  const [selectedCluster, setSelectedCluster] = useState<Cluster>('CHILD_VAX');
  const [showManualInput, setShowManualInput] = useState(false);
  const [manualCode, setManualCode] = useState('');
  const [scanStatusMessage, setScanStatusMessage] = useState('');
  const [isDecoding, setIsDecoding] = useState(false);
  const fileInputRef = useRef<any>(null);
  const cameraInputRef = useRef<any>(null);

  React.useEffect(() => {
    OfflineStorageService.exportClusterDataJson(selectedCluster).then((data) => {
      setAshaQrData(data);
    });
  }, [selectedCluster]);

  const handleInwardsSync = async () => {
    setSyncFeedback(tr('Fetching data…', 'डेटा येत आहे…'));
    const res = await triggerSync();
    setSyncFeedback(res.message || tr('Data received', 'डेटा मिळाला'));
  };

  const handleOutwardsSync = async () => {
    setSyncFeedback(tr('Sending…', 'पाठवत आहे…'));
    const res = await triggerSync();
    setSyncFeedback(res.message || tr('All data sent', 'सर्व डेटा पाठवला'));
  };

  const handleQrImageFile = async (e: any) => {
    const file = e.target?.files?.[0];
    if (!file) return;

    setIsDecoding(true);
    setScanStatusMessage(tr('Reading QR…', 'QR वाचत आहे…'));

    try {
      const decodedRaw = await scanQrFromImageFile(file);
      const parsed = parseQrIdentifier(decodedRaw);
      setIsDecoding(false);
      setManualCode(parsed);
      setScanStatusMessage(`${tr('QR found', 'QR सापडला')}: ${parsed}`);
      await handleDirectScan(parsed);
    } catch (err: any) {
      setIsDecoding(false);
      setScanStatusMessage(tr('QR not found — take a clear photo', 'QR सापडला नाही — स्पष्ट फोटो घ्या'));
    }
  };

  // Accurate counts for each clustered category
  const childVaxCount = childVaccinations.length || members.filter((m) => m.isChild || (m.age && m.age <= 5)).length;
  // Strictly female pregnant members
  const ancCount = members.filter((m) => m.gender === 'Female' && m.isPregnant && (!m.age || m.age >= 12)).length;
  const ncdCount = members.filter((m) => m.hasChronicCondition || m.isNcdPatient).length || surveys.filter((s) => s.categoryCode === 'DISEASE').length;

  /** Send this category to the ANM whose session QR was scanned / typed (or the assigned ANM). */
  const handleDirectScan = async (codeToUse?: string) => {
    setHandoffError(null);
    const raw = (codeToUse || manualCode).trim();
    const code = parseQrIdentifier(raw) || raw || assignedAnmPhone;
    const codeErr = validateAnmIdentifier(code, tr);
    if (codeErr) {
      setHandoffError(codeErr);
      return;
    }
    const res = await sendToAnm(selectedCluster, code);
    if (!res.success) {
      setHandoffError(
        res.message === 'ANM_NOT_FOUND'
          ? tr('This ANM code was not found. Scan the correct QR.', 'हा एएनएम कोड सापडला नाही. योग्य QR स्कॅन करा.')
          : res.message === 'SESSION_EXPIRED'
          ? tr('Please sign in again. Your records are safe on this phone.', 'कृपया पुन्हा साइन इन करा. तुमची माहिती फोनवर सुरक्षित आहे.')
          : tr('Could not send. Try again.', 'पाठवता आले नाही. पुन्हा प्रयत्न करा.')
      );
      return;
    }
    onSuccess();
  };

  /**
   * "My QR": the ANM scanned this phone's QR with her own app (offline handoff). Record it so the
   * same records are marked as given to the assigned ANM — online now, or queued until signal.
   */
  const handleAnmScannedMyQr = () => handleDirectScan(assignedAnmPhone);

  const setTestCode = (code: string, cluster: Cluster) => {
    setSelectedCluster(cluster);
    setManualCode(code);
    setShowManualInput(true);
    setScanStatusMessage('');
  };

  const clusters: { key: Cluster; icon: LucideIcon; tone: Tone; label: string; count: number }[] = [
    { key: 'CHILD_VAX', icon: Syringe, tone: 'accent', label: tr('Child immunisation', 'बाल लसीकरण'), count: childVaxCount },
    { key: 'ANC', icon: Baby, tone: 'red', label: tr('Pregnancy check-up', 'गरोदर तपासणी'), count: ancCount },
    { key: 'NCD', icon: Activity, tone: 'amber', label: tr('Disease screening', 'आजार तपासणी'), count: ncdCount },
  ];
  const current = clusters.find((c) => c.key === selectedCluster)!;
  const busy = isSyncing || isDecoding;
  const openPicker = (ref: React.MutableRefObject<any>) => {
    if (Platform.OS === 'web' && ref.current) ref.current.click();
    else handleDirectScan();
  };

  return (
    <View style={styles.flex}>
      <AppBar title={tr('Send data', 'डेटा पाठवा')} onBack={onBack} backLabel={tr('Back', 'मागे')} />
      <Screen>
        <Segmented
          value={syncMode}
          onChange={setSyncMode}
          options={[
            { key: 'ANM_QR', label: tr('ANM QR', 'एएनएम QR'), icon: QrCode },
            { key: 'IN_OUT', label: tr('Upload & Fetch', 'पाठवा व घ्या'), icon: RefreshCw },
          ]}
        />

        {syncFeedback ? (
          <Card tone="green">
            <View style={styles.inline}>
              <CircleCheck size={18} color={color.green} strokeWidth={2} />
              <Text style={[text.body, styles.flex]}>{syncFeedback}</Text>
            </View>
          </Card>
        ) : null}

        {syncMode === 'IN_OUT' ? (
          <>
            {/* Inwards: referrals & prescriptions from facility */}
            <Card>
              <View style={styles.inline}>
                <IconBadge icon={ArrowDownCircle} tone="accent" />
                <Text style={[text.heading, styles.flex]}>{tr('Received from hospital', 'रुग्णालयाकडून प्राप्त')}</Text>
              </View>
              {followUps.slice(0, 3).map((f) => (
                <View key={f.id} style={styles.preview}>
                  <Text style={[text.label, styles.flex]} numberOfLines={1}>
                    {f.name}
                  </Text>
                  {f.prescriptionDeadline ? (
                    <View style={styles.inline}>
                      <Clock size={14} color={color.red} strokeWidth={2} />
                      <Text style={[text.caption, { color: color.redText }]}>{f.prescriptionDeadline}</Text>
                    </View>
                  ) : null}
                </View>
              ))}
              <View style={styles.gapTop}>
                <Button label={tr('Fetch data', 'डेटा घ्या')} icon={RefreshCw} loading={isSyncing} onPress={handleInwardsSync} />
              </View>
            </Card>

            {/* Outwards: outbox to server / CHO */}
            <Card>
              <View style={styles.inline}>
                <IconBadge icon={ArrowUpCircle} tone="green" />
                <Text style={[text.heading, styles.flex]}>{tr('Send to server', 'सर्व्हरला पाठवा')}</Text>
              </View>
              <View style={styles.stats}>
                <Stat value={pendingSyncCount} label={tr('Pending', 'बाकी')} tone={pendingSyncCount ? 'amber' : 'green'} />
                <Stat value={followUps.filter((f) => f.referredToCho).length} label={tr('CHO referral', 'सीएचओ संदर्भ')} tone="accent" />
                <Stat value={followUps.filter((f) => f.isCompleted).length} label={tr('Done', 'पूर्ण')} tone="green" />
              </View>
              <Button label={tr('Send now', 'आता पाठवा')} icon={Send} loading={isSyncing} onPress={handleOutwardsSync} />
            </Card>
          </>
        ) : (
          <>
            <Text style={text.label}>{tr('Select category', 'श्रेणी निवडा')}</Text>
            {clusters.map((c) => {
              const selected = c.key === selectedCluster;
              return (
                <Card
                  key={c.key}
                  onPress={() => setSelectedCluster(c.key)}
                  accessibilityLabel={`${c.label}, ${c.count}`}
                  style={selected ? styles.selected : undefined}
                >
                  <View style={styles.inline}>
                    <IconBadge icon={c.icon} tone={c.tone} />
                    <Text style={[text.heading, styles.flex]}>{c.label}</Text>
                    <StatusPill tone={selected ? 'accent' : 'neutral'} label={`${c.count}`} />
                    {selected ? <CircleCheck size={22} color={color.accent} strokeWidth={2.2} /> : null}
                  </View>
                </Card>
              );
            })}

            {handoffError ? (
              <Card tone="red">
                <Text style={[text.body, { color: color.redText }]}>{handoffError}</Text>
              </Card>
            ) : null}

            <Segmented
              value={qrSubMode}
              onChange={setQrSubMode}
              options={[
                { key: 'SCAN', label: tr('Scan QR', 'QR स्कॅन'), icon: Scan },
                { key: 'SHOW', label: tr('My QR', 'माझा QR'), icon: QrCode },
              ]}
            />

            {qrSubMode === 'SHOW' ? (
              <Card>
                <View style={styles.inline}>
                  <Text style={[text.heading, styles.flex]}>{current.label}</Text>
                  <IconButton
                    icon={Maximize2}
                    label={isQrZoomed ? tr('Shrink', 'लहान करा') : tr('Enlarge', 'मोठे करा')}
                    onPress={() => setIsQrZoomed(!isQrZoomed)}
                  />
                </View>
                <View style={styles.qr}>
                  {ashaQrData ? (
                    <RealQrCode value={ashaQrData} size={isQrZoomed ? 260 : 200} />
                  ) : (
                    <ActivityIndicator size="large" color={color.accent} />
                  )}
                  <StatusPill tone="accent" label={`${current.count} ${tr(current.count === 1 ? 'Record' : 'Records', current.count === 1 ? 'नोंद' : 'नोंदी')}`} />
                  <Text style={[text.caption, styles.center]}>{tr('Ask ANM to scan this QR', 'एएनएमने हा QR स्कॅन करावा')}</Text>
                </View>
                {/* After the ANM scans: mark these records as handed over to her (no fake code). */}
                <Text style={[text.caption, styles.center]}>
                  {assignedAnmPhone
                    ? tr('Press below after the ANM scans — these records will be marked as handed over to them.', 'एएनएमने स्कॅन केल्यानंतर खाली दाबा — या नोंदी त्यांना दिल्या आहेत असे नोंदवले जाईल.')
                    : tr('Your ANM is not assigned — please contact the CHO.', 'तुमची एएनएम नेमलेली नाही — कृपया CHO शी संपर्क साधा.')}
                </Text>
                <Button
                  label={tr('ANM has scanned', 'एएनएमने स्कॅन केले')}
                  icon={CircleCheck}
                  loading={isSyncing}
                  disabled={!assignedAnmPhone || !ashaQrData || current.count === 0}
                  onPress={handleAnmScannedMyQr}
                />
              </Card>
            ) : (
              <>
                {Platform.OS === 'web' ? (
                  <>
                    <input type="file" accept="image/*" capture="environment" ref={cameraInputRef} style={{ display: 'none' }} onChange={handleQrImageFile} />
                    <input type="file" accept="image/*" ref={fileInputRef} style={{ display: 'none' }} onChange={handleQrImageFile} />
                  </>
                ) : null}

                <Card>
                  <View style={styles.reticle}>
                    {busy ? <ActivityIndicator size="large" color={color.accent} /> : <QrCode size={64} color={color.accent} strokeWidth={1.6} />}
                  </View>
                  <View style={styles.row2}>
                    <View style={styles.flex}>
                      <Button label={tr('Camera', 'कॅमेरा')} icon={Camera} disabled={busy} onPress={() => openPicker(cameraInputRef)} />
                    </View>
                    <View style={styles.flex}>
                      <Button label={tr('Photo', 'फोटो')} icon={ImageIcon} variant="secondary" disabled={busy} onPress={() => openPicker(fileInputRef)} />
                    </View>
                  </View>
                </Card>

                {scanStatusMessage ? (
                  <View style={styles.inline}>
                    <Info size={16} color={color.muted} strokeWidth={2} />
                    <Text style={[text.caption, styles.flex]}>{scanStatusMessage}</Text>
                  </View>
                ) : null}

                {anmSessions && anmSessions.length > 0 ? (
                  <>
                    <Text style={text.label}>{tr('Active session', 'सक्रिय सत्र')}</Text>
                    <Chips
                      value={manualCode}
                      onChange={(code: string) => {
                        const s = anmSessions.find((x) => x.qrCodeValue === code);
                        if (s) setTestCode(s.qrCodeValue, s.category);
                      }}
                      options={anmSessions.map((s) => ({ key: s.qrCodeValue, label: s.title }))}
                    />
                  </>
                ) : null}

                {showManualInput ? (
                  <Field label={tr('Session code', 'सत्र कोड')} value={manualCode} onChangeText={setManualCode} />
                ) : null}

                <Button label={tr('Send to ANM', 'एएनएमला पाठवा')} icon={Send} loading={isSyncing} onPress={() => handleDirectScan()} />
                <Button
                  label={showManualInput ? tr('Hide code', 'कोड लपवा') : tr('Enter code', 'कोड लिहा')}
                  icon={Keyboard}
                  variant="ghost"
                  onPress={() => setShowManualInput(!showManualInput)}
                />
              </>
            )}
          </>
        )}
      </Screen>
    </View>
  );
};

const styles = StyleSheet.create({
  flex: { flex: 1, minWidth: 0 },
  inline: { flexDirection: 'row', alignItems: 'center', gap: space.sm, flexWrap: 'wrap' },
  gapTop: { marginTop: space.md },
  preview: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    marginTop: space.md,
    paddingTop: space.md,
    borderTopWidth: 1,
    borderTopColor: color.lineSoft,
  },
  stats: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm, marginVertical: space.md },
  selected: { borderColor: color.accent, borderWidth: 2, backgroundColor: color.accentSoft },
  qr: { alignItems: 'center', gap: space.md, marginVertical: space.lg },
  center: { textAlign: 'center' },
  reticle: {
    height: 180,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2,
    borderStyle: 'dashed',
    borderColor: color.accentLine,
    borderRadius: radius.card,
    backgroundColor: color.accentSoft,
    marginBottom: space.md,
  },
  row2: { flexDirection: 'row', flexWrap: 'wrap', gap: space.md },
});
