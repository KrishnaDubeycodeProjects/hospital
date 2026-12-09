import React, { useState } from 'react';
import { View, Text, StyleSheet, TouchableOpacity, ActivityIndicator } from 'react-native';
import { AlertTriangle, RotateCcw } from 'lucide-react-native';
import { useOfflineData } from '../context/OfflineDataContext';
import { formatSyncFailureReason } from '../services/syncValidation';
import { color, useTr } from '../ui';

/**
 * Status strip shown when some saved records have not uploaded yet.
 * Records are kept safely on the device — "Retry" uploads them again.
 */
export const FailedSyncBar: React.FC = () => {
  const { failedSyncCount, outbox, retryFailedRecords, isSyncing } = useOfflineData();
  const tr = useTr();
  const [busy, setBusy] = useState(false);

  if (failedSyncCount === 0) return null;

  const firstReason = outbox.find((o) => o.status === 'FAILED')?.lastError;
  const reasonLabel = formatSyncFailureReason(firstReason, tr);

  const onRetry = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await retryFailedRecords();
    } finally {
      setBusy(false);
    }
  };

  const working = busy || isSyncing;

  return (
    <View style={styles.bar} accessibilityRole="alert">
      <View style={styles.left}>
        <View style={styles.iconBadge}>
          <AlertTriangle size={14} color={color.red} />
        </View>
        <Text style={styles.countText}>{failedSyncCount}</Text>
        <View style={styles.reasonWrap}>
          <Text style={styles.labelText}>{tr('Pending uploads', 'पाठवणे बाकी')}</Text>
          <Text style={styles.reasonText} numberOfLines={2}>
            {reasonLabel}
          </Text>
        </View>
      </View>

      <TouchableOpacity
        style={[styles.retryBtn, working && styles.retryBtnBusy]}
        onPress={onRetry}
        disabled={working}
        activeOpacity={0.7}
        accessibilityRole="button"
        accessibilityLabel={tr('Retry', 'पुन्हा प्रयत्न करा')}
      >
        {working ? <ActivityIndicator size="small" color="#FFFFFF" /> : <RotateCcw size={16} color="#FFFFFF" />}
        <Text style={styles.retryText}>{tr('Retry', 'पुन्हा प्रयत्न करा')}</Text>
      </TouchableOpacity>
    </View>
  );
};

const styles = StyleSheet.create({
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 8,
    backgroundColor: color.redSoft,
    borderBottomWidth: 1,
    borderBottomColor: color.redLine,
    paddingHorizontal: 12,
    paddingVertical: 8,
    minHeight: 52,
  },
  left: { flex: 1, minWidth: 160, flexDirection: 'row', alignItems: 'center', gap: 8 },
  reasonWrap: { flex: 1, minWidth: 0 },
  reasonText: { fontSize: 12, color: color.redText, lineHeight: 16 },
  iconBadge: {
    width: 28,
    height: 28,
    borderRadius: 8,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: color.redLine,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  countText: { fontSize: 18, fontWeight: '800', color: color.redText },
  labelText: { fontSize: 13, fontWeight: '700', color: color.redText, lineHeight: 18 },
  retryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: 44,
    minWidth: 44,
    paddingHorizontal: 14,
    borderRadius: 12,
    backgroundColor: color.red,
    flexShrink: 0,
  },
  retryBtnBusy: { opacity: 0.7 },
  retryText: { color: '#FFFFFF', fontSize: 13, fontWeight: '700', lineHeight: 18 },
});
