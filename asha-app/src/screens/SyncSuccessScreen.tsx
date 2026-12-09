/**
 * Sent — upload result: uploaded to server or offline QR handoff ready.
 */
import React, { useState } from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { CircleCheck, QrCode, Send, House, ChevronUp } from 'lucide-react-native';
import { useOfflineData } from '../context/OfflineDataContext';
import { RealQrCode } from '../components/RealQrCode';
import { AppBar, Screen, Card, Button, StatusPill, color, space, text, type, useTr } from '../ui';

interface SyncSuccessScreenProps {
  onSendAnother: () => void;
  onBackToHome: () => void;
}

export const SyncSuccessScreen: React.FC<SyncSuccessScreenProps> = ({ onSendAnother, onBackToHome }) => {
  const tr = useTr();
  const { lastSyncResult } = useOfflineData();
  const [showQr, setShowQr] = useState(false);
  const online = lastSyncResult?.mode === 'ONLINE_SYNCED';

  return (
    <View style={styles.flex}>
      <AppBar title={tr('Send data', 'डेटा पाठवा')} onBack={onBackToHome} backLabel={tr('Back', 'मागे')} />
      <Screen>
        <View style={styles.hero}>
          <CircleCheck size={80} color={color.green} strokeWidth={1.8} />
          <Text style={styles.title}>{online ? tr('Data sent', 'डेटा पाठवला') : tr('QR ready', 'QR तयार')}</Text>
          <View style={styles.pills}>
            <StatusPill tone={online ? 'green' : 'amber'} label={online ? tr('Online', 'ऑनलाइन') : tr('Offline', 'ऑफलाइन')} />
            {lastSyncResult?.syncedCount !== undefined ? (
              <StatusPill tone="accent" label={`${lastSyncResult.syncedCount} ${tr(lastSyncResult.syncedCount === 1 ? 'Record' : 'Records', lastSyncResult.syncedCount === 1 ? 'नोंद' : 'नोंदी')}`} />
            ) : null}
          </View>
        </View>

        {lastSyncResult?.qrPayload ? (
          <Card>
            <Button
              label={showQr ? tr('Hide QR', 'QR लपवा') : tr('View QR', 'QR पहा')}
              icon={showQr ? ChevronUp : QrCode}
              variant="secondary"
              onPress={() => setShowQr(!showQr)}
            />
            {showQr ? (
              <View style={styles.qr}>
                <RealQrCode value={lastSyncResult.qrPayload} size={200} />
                <Text style={[text.caption, styles.center]}>{tr('Ask ANM to scan this QR', 'एएनएमने हा QR स्कॅन करावा')}</Text>
              </View>
            ) : null}
          </Card>
        ) : null}

        <Button label={tr('Send more', 'आणखी पाठवा')} icon={Send} onPress={onSendAnother} />
        <Button label={tr('Home', 'होम')} icon={House} variant="secondary" onPress={onBackToHome} />
      </Screen>
    </View>
  );
};

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: color.canvas },
  hero: { alignItems: 'center', gap: space.md, paddingVertical: space.xl },
  title: { ...type(24, '800'), textAlign: 'center' },
  pills: { flexDirection: 'row', gap: space.sm, flexWrap: 'wrap', justifyContent: 'center' },
  qr: { alignItems: 'center', gap: space.md, marginTop: space.lg },
  center: { textAlign: 'center' },
});
