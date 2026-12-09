import React, { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { CheckCircle2, MapPin, RefreshCw, Settings, ShieldAlert } from 'lucide-react-native';
import { FamilyUnit, LocationEvidence } from '../types/storage';
import {
  FAMILY_EDIT_RADIUS_METERS,
  FamilyProximityResult,
  openDeviceLocationSettings,
  validateProximityToFamily,
} from '../services/locationService';
import { color, useTr } from '../ui';
import { SpeakButton } from './SpeakButton';

interface LocationGateBannerProps {
  family?: FamilyUnit | null;
  autoCheck?: boolean;
  onStatusChange?: (result: FamilyProximityResult | null) => void;
}

export const LocationGateBanner: React.FC<LocationGateBannerProps> = ({
  family,
  autoCheck = true,
  onStatusChange,
}) => {
  const tr = useTr();
  const [checking, setChecking] = useState(false);
  const [result, setResult] = useState<FamilyProximityResult | null>(null);

  const runCheck = useCallback(async () => {
    setChecking(true);
    try {
      const res = await validateProximityToFamily(family?.location);
      setResult(res);
      onStatusChange?.(res);
      return res;
    } finally {
      setChecking(false);
    }
  }, [family?.location, onStatusChange]);

  useEffect(() => {
    if (autoCheck && family) {
      runCheck().catch(() => {});
    }
  }, [autoCheck, family?.id, runCheck]);

  const hasSavedGps = Boolean(
    family?.location &&
      Number.isFinite(family.location.latitude) &&
      Number.isFinite(family.location.longitude)
  );

  const message = result
    ? result.message
    : hasSavedGps
    ? tr(
        `Be within ${FAMILY_EDIT_RADIUS_METERS}m of this house to save changes.`,
        `बदल जतन करण्यासाठी या घरापासून ${FAMILY_EDIT_RADIUS_METERS} मीटरच्या आत असणे आवश्यक आहे.`
      )
    : tr(
        'No saved house location yet. Your current location will be saved with this record.',
        'या घराचे पूर्वीचे ठिकाण नोंदवलेले नाही. सध्याचे ठिकाण या नोंदीसोबत जतन केले जाईल.'
      );

  const isPass = result?.valid === true;
  const isBlocked = result != null && !result.valid;

  return (
    <View
      style={[
        styles.box,
        isPass && styles.boxOk,
        isBlocked && styles.boxFail,
      ]}
    >
      <View style={styles.topRow}>
        <View style={styles.titleRow}>
          {checking ? (
            <ActivityIndicator size="small" color={color.accent} />
          ) : isPass ? (
            <CheckCircle2 size={18} color={color.green} />
          ) : isBlocked ? (
            <ShieldAlert size={18} color={color.red} />
          ) : (
            <MapPin size={18} color={color.accent} />
          )}
          <Text
            style={[
              styles.title,
              isPass && { color: color.greenText },
              isBlocked && { color: color.redText },
            ]}
          >
            {tr('Location Check (50m)', 'ठिकाण तपासणी (५० मी.)')}
          </Text>
        </View>
        <SpeakButton id={`loc-gate-${family?.id || 'none'}`} text={message} />
      </View>

      <Text style={styles.msg}>{message}</Text>

      {result?.currentPoint ? (
        <Text style={styles.meta}>
          {tr('Location:', 'ठिकाण:')} {result.currentPoint.latitude.toFixed(5)},{' '}
          {result.currentPoint.longitude.toFixed(5)}
          {result.currentPoint.accuracy != null
            ? ` · ${tr('Signal', 'सिग्नल')}: ±${Math.round(result.currentPoint.accuracy)}m`
            : ''}
          {result.distanceMeters != null
            ? ` · ${tr('Distance', 'अंतर')}: ${Math.round(result.distanceMeters)}m / ${FAMILY_EDIT_RADIUS_METERS}m`
            : ''}
        </Text>
      ) : null}

      <View style={styles.actions}>
        <TouchableOpacity
          onPress={runCheck}
          disabled={checking}
          style={styles.retryBtn}
          accessibilityRole="button"
          accessibilityLabel={tr('Check Location', 'ठिकाण तपासा')}
        >
          <RefreshCw size={14} color={color.accent} />
          <Text style={styles.retryText}>
            {checking ? tr('Checking location...', 'ठिकाण तपासत आहे...') : tr('Check Location', 'ठिकाण तपासा')}
          </Text>
        </TouchableOpacity>
        {result &&
        (result.errorCode === 'permission_denied' ||
          result.errorCode === 'permission_blocked' ||
          result.errorCode === 'gps_disabled') ? (
          <TouchableOpacity
            onPress={() => openDeviceLocationSettings()}
            style={styles.settingsBtn}
            accessibilityRole="button"
            accessibilityLabel={tr('Open Location Settings', 'ठिकाण सेटिंग्ज उघडा')}
          >
            <Settings size={14} color={color.ink} />
            <Text style={styles.settingsText}>{tr('Open Settings', 'सेटिंग्ज उघडा')}</Text>
          </TouchableOpacity>
        ) : null}
      </View>
    </View>
  );
};

export function extractLocationEvidence(res: FamilyProximityResult | null): LocationEvidence | undefined {
  return res?.evidence;
}

const styles = StyleSheet.create({
  box: {
    borderRadius: 12,
    borderWidth: 1,
    borderColor: color.line,
    backgroundColor: color.canvas,
    padding: 12,
    marginBottom: 12,
    gap: 6,
  },
  boxOk: {
    borderColor: color.green,
    backgroundColor: color.greenSoft,
  },
  boxFail: {
    borderColor: color.red,
    backgroundColor: color.redSoft,
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flex: 1,
    minWidth: 0,
  },
  title: {
    fontSize: 13,
    fontWeight: '700',
    color: color.ink,
    flexShrink: 1,
  },
  msg: {
    fontSize: 13,
    color: color.ink,
    lineHeight: 19,
  },
  meta: {
    fontSize: 12,
    color: color.muted,
    fontVariant: ['tabular-nums'],
  },
  actions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 2,
  },
  retryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 10,
    minHeight: 44,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: color.accent,
    backgroundColor: color.surface,
  },
  retryText: {
    fontSize: 13,
    fontWeight: '700',
    color: color.accent,
  },
  settingsBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 10,
    minHeight: 44,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: color.line,
    backgroundColor: color.surface,
  },
  settingsText: {
    fontSize: 13,
    fontWeight: '600',
    color: color.ink,
  },
});
