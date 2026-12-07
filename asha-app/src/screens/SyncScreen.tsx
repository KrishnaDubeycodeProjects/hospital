/**
 * सिंक (Sync) — one place for the offline outbox:
 * connection state · pending / failed counts · sync now · resend failed · send to ANM (QR).
 */
import React, { useState } from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { CloudOff, Wifi, RefreshCw, RotateCcw, QrCode, CircleCheck, AlertTriangle, Clock } from 'lucide-react-native';
import { useLanguage } from '../context/LanguageContext';
import { useOfflineData } from '../context/OfflineDataContext';
import { formatSyncFailureReason } from '../services/syncValidation';
import { Screen, Card, IconBadge, Stat, Button, ListRow, SectionTitle, StatusPill, color, space, text, useTr } from '../ui';

interface SyncScreenProps {
  onOpenSendToAnm: () => void;
}

export const SyncScreen: React.FC<SyncScreenProps> = ({ onOpenSendToAnm }) => {
  const tr = useTr();
  const { localeCode } = useLanguage();
  const { isOnline, isSyncing, pendingSyncCount, failedSyncCount, outbox, triggerSync, retryFailedRecords, lastSyncResult } =
    useOfflineData();
  const [busy, setBusy] = useState(false);

  const syncedCount = outbox.filter((o) => o.status === 'SYNCED').length;
  const lastSynced = outbox
    .filter((o) => o.syncedAt)
    .map((o) => o.syncedAt as string)
    .sort()
    .pop();
  const lastSyncedText = lastSynced
    ? new Date(lastSynced).toLocaleString(localeCode, { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })
    : '—';

  const allClear = pendingSyncCount === 0 && failedSyncCount === 0;
  const heroTone = failedSyncCount > 0 ? 'red' : pendingSyncCount > 0 ? 'amber' : 'green';

  const run = async (fn: () => Promise<unknown>) => {
    if (busy) return;
    setBusy(true);
    try {
      await fn();
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen>
      <Card tone={heroTone}>
        <View style={styles.hero}>
          <IconBadge icon={allClear ? CircleCheck : isOnline ? RefreshCw : CloudOff} tone={heroTone} size="lg" />
          <View style={styles.heroText}>
            <Text style={text.title}>
              {allClear ? tr('All safe', 'सर्व सुरक्षित') : failedSyncCount > 0 ? tr('Needs attention', 'लक्ष द्या') : tr('Ready to send', 'पाठवणे बाकी')}
            </Text>
            <StatusPill
              tone={isOnline ? 'green' : 'amber'}
              icon={isOnline ? Wifi : CloudOff}
              label={isOnline ? tr('Online', 'ऑनलाइन') : tr('Offline', 'ऑफलाइन')}
            />
          </View>
        </View>
        <View style={styles.stats}>
          <Stat value={pendingSyncCount} label={tr('Pending', 'बाकी')} tone="amber" />
          <Stat value={failedSyncCount} label={tr('Failed', 'पाठवले नाहीत')} tone="red" />
          <Stat value={syncedCount} label={tr('Synced', 'पाठवले')} tone="green" />
        </View>
      </Card>

      <Button
        label={tr('Send now', 'आता पाठवा')}
        icon={RefreshCw}
        loading={isSyncing || busy}
        disabled={isSyncing || busy}
        onPress={() => run(triggerSync)}
      />
      {!isOnline ? (
        <Text style={styles.note}>{tr('Syncs automatically when network is available', 'नेटवर्क मिळताच आपोआप सिंक होईल')}</Text>
      ) : null}

      {failedSyncCount > 0 ? (
        <>
          <Button label={tr('Resend', 'पुन्हा पाठवा')} icon={RotateCcw} variant="danger" loading={busy} onPress={() => run(retryFailedRecords)} />
          <Text style={styles.note}>
            {formatSyncFailureReason(outbox.find((o) => o.status === 'FAILED')?.lastError, tr)}
          </Text>
          <Text style={styles.note}>
            {tr('Data is safe on this device', 'डेटा फोनमध्ये सुरक्षित आहे')}
          </Text>
        </>
      ) : null}

      {lastSyncResult?.message ? (
        <Card tone={lastSyncResult.success ? 'green' : 'amber'}>
          <View style={styles.msgRow}>
            {lastSyncResult.success ? (
              <CircleCheck size={18} color={color.green} />
            ) : (
              <AlertTriangle size={18} color={color.amber} />
            )}
            <Text style={[text.body, styles.flex]}>{lastSyncResult.message}</Text>
          </View>
        </Card>
      ) : null}

      <SectionTitle label={tr('Other', 'इतर')} />
      <ListRow icon={QrCode} title={tr('Send to ANM', 'एएनएमला पाठवा')} subtitle={tr('QR or code', 'QR किंवा कोड')} onPress={onOpenSendToAnm} />
      <ListRow icon={Clock} tone="neutral" title={tr('Last sync', 'शेवटचा सिंक')} right={<Text style={text.label}>{lastSyncedText}</Text>} />
    </Screen>
  );
};

const styles = StyleSheet.create({
  hero: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  heroText: { flex: 1, gap: space.sm },
  stats: { flexDirection: 'row', marginTop: space.lg, gap: space.md },
  note: { ...text.caption, textAlign: 'center' },
  msgRow: { flexDirection: 'row', gap: space.sm, alignItems: 'flex-start' },
  flex: { flex: 1 },
});
