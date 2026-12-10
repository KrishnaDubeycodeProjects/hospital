import React, { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Platform, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { CheckCircle2, MapPin, RefreshCw, Settings, ShieldAlert } from 'lucide-react-native';
import { FamilyUnit, LocationEvidence } from '../types/storage';
import * as locationService from '../services/locationService';
import {
  FAMILY_EDIT_RADIUS_METERS,
  FamilyProximityResult,
  openDeviceLocationSettings,
  validateProximityToFamily,
} from '../services/locationService';
import { useOptionalOfflineData } from '../context/OfflineDataContext';
import { color, useTr } from '../ui';

type ExtendedProximityResult = FamilyProximityResult & {
  requiresBaselineCapture?: boolean;
};

interface LocationGateBannerProps {
  family?: FamilyUnit | null;
  autoCheck?: boolean;
  onStatusChange?: (result: FamilyProximityResult | null) => void;
  onBaselineCaptured?: (result: FamilyProximityResult) => void;
}

export const LocationGateBanner: React.FC<LocationGateBannerProps> = ({
  family,
  autoCheck = false,
  onStatusChange,
  onBaselineCaptured,
}) => {
  const tr = useTr();
  const offline = useOptionalOfflineData();
  const [checking, setChecking] = useState(false);
  const [capturingBaseline, setCapturingBaseline] = useState(false);
  const [result, setResult] = useState<ExtendedProximityResult | null>(null);

  const runCheck = useCallback(async (promptPermission = true) => {
    setChecking(true);
    try {
      const res = (await validateProximityToFamily(family?.location, {
        promptPermission,
      })) as ExtendedProximityResult;
      setResult(res);
      onStatusChange?.(res);
      return res;
    } catch (e: any) {
      const failRes: ExtendedProximityResult = {
        valid: false,
        permissionStatus: 'denied',
        gpsEnabled: false,
        errorCode: 'unavailable',
        message:
          e?.message ||
          tr(
            'Could not verify GPS location. Check GPS settings and retry.',
            'GPS ठिकाण तपासता आले नाही. कृपया GPS तपासून पुन्हा प्रयत्न करा.'
          ),
      };
      setResult(failRes);
      onStatusChange?.(failRes);
      return failRes;
    } finally {
      setChecking(false);
    }
  }, [family?.location, onStatusChange, tr]);

  const handleCaptureBaseline = useCallback(async () => {
    setCapturingBaseline(true);
    try {
      const captureFn = (
        locationService as typeof locationService & {
          captureFamilyBaselineLocation?: () => Promise<ExtendedProximityResult>;
        }
      ).captureFamilyBaselineLocation;

      const res: ExtendedProximityResult =
        typeof captureFn === 'function'
          ? await captureFn()
          : ((await validateProximityToFamily(null)) as ExtendedProximityResult);

      if (res.valid && res.currentPoint && family && offline?.updateFamily) {
        await offline.updateFamily(
          {
            ...family,
            location: res.currentPoint,
          },
          res.evidence
        );
      }
      setResult(res);
      onStatusChange?.(res);
      if (res.valid) {
        onBaselineCaptured?.(res);
      }
      return res;
    } catch (e: any) {
      const failRes: ExtendedProximityResult = {
        valid: false,
        requiresBaselineCapture: true,
        permissionStatus: 'granted',
        gpsEnabled: true,
        errorCode: 'unavailable',
        message:
          e?.message ||
          tr(
            'Could not save baseline house location. Ensure clear sky view (accuracy ≤ 35m) and try again.',
            'घराचे मूळ GPS ठिकाण नोंदवता आले नाही. मोकळ्या जागेत जाऊन (अचूकता ≤ 35 मी) पुन्हा प्रयत्न करा.'
          ),
      };
      setResult(failRes);
      onStatusChange?.(failRes);
      return failRes;
    } finally {
      setCapturingBaseline(false);
    }
  }, [family, offline, onBaselineCaptured, onStatusChange, tr]);

  useEffect(() => {
    if (!autoCheck || !family) return;
    let cancelled = false;
    // Defer auto-check slightly so Android Modal dialogs finish presenting before querying GPS
    const timer = setTimeout(() => {
      if (!cancelled) {
        runCheck(false).catch(() => {});
      }
    }, 300);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [autoCheck, family?.id, runCheck]);

  const hasSavedGps = Boolean(
    family?.location &&
      Number.isFinite(family.location.latitude) &&
      Number.isFinite(family.location.longitude)
  );

  const errCode = result?.errorCode as string | undefined;
  const needsBaseline = Boolean(
    !hasSavedGps || result?.requiresBaselineCapture || errCode === 'baseline_required'
  );
  const isMockRejected = Boolean(errCode === 'mock_location' || result?.mockDetected);
  const isPoorAccuracy = Boolean(errCode === 'accuracy_poor');

  const message = isMockRejected
    ? tr('Mock GPS detected. Disable fake GPS.', 'बनावट GPS आढळले. ते बंद करा.')
    : isPoorAccuracy
    ? tr(
        `Weak GPS (${result?.currentPoint?.accuracy != null ? `±${Math.round(result.currentPoint.accuracy)}m` : '>35m'}). Step outside.`,
        `GPS सिग्नल कमी (${result?.currentPoint?.accuracy != null ? `±${Math.round(result.currentPoint.accuracy)} मी` : '>35 मी'}). मोकळ्या जागेत या.`
      )
    : result
    ? result.message
    : hasSavedGps
    ? tr(`50m GPS required on save`, `जतन करताना ५० मी. GPS आवश्यक`)
    : tr(`No house GPS saved yet`, `घराचे GPS नोंदवलेले नाही`);

  const isPass = result?.valid === true && !isMockRejected && !isPoorAccuracy;
  const isBlocked = Boolean(result && !result.valid) || isMockRejected || isPoorAccuracy || (!result && !hasSavedGps);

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
            <CheckCircle2 size={16} color={color.green} />
          ) : isBlocked ? (
            <ShieldAlert size={16} color={color.red} />
          ) : (
            <MapPin size={16} color={color.accent} />
          )}
          <Text
            style={[
              styles.title,
              isPass && { color: color.greenText },
              isBlocked && { color: color.redText },
            ]}
            numberOfLines={2}
          >
            {message}
          </Text>
        </View>

        <View style={styles.actions}>
          {needsBaseline && family ? (
            <TouchableOpacity
              onPress={handleCaptureBaseline}
              disabled={capturingBaseline || checking}
              style={styles.baselineBtn}
              accessibilityRole="button"
              accessibilityLabel={tr('Save House GPS', 'घर GPS जतन करा')}
            >
              <MapPin size={13} color={color.white} />
              <Text style={styles.baselineText}>
                {capturingBaseline ? '...' : tr('Set GPS', 'GPS नोंदवा')}
              </Text>
            </TouchableOpacity>
          ) : null}
          <TouchableOpacity
            onPress={() => runCheck(true)}
            disabled={checking || capturingBaseline}
            style={styles.retryBtn}
            accessibilityRole="button"
            accessibilityLabel={tr('Check Location', 'ठिकाण तपासा')}
          >
            <RefreshCw size={13} color={color.accent} />
            <Text style={styles.retryText}>
              {checking ? '...' : tr('Check', 'तपासा')}
            </Text>
          </TouchableOpacity>
          {Platform.OS !== 'web' &&
          result &&
          (result.errorCode === 'permission_denied' ||
            result.errorCode === 'permission_blocked' ||
            result.errorCode === 'gps_disabled') ? (
            <TouchableOpacity
              onPress={() => openDeviceLocationSettings()}
              style={styles.settingsBtn}
              accessibilityRole="button"
              accessibilityLabel={tr('Open Location Settings', 'ठिकाण सेटिंग्ज उघडा')}
            >
              <Settings size={13} color={color.ink} />
            </TouchableOpacity>
          ) : null}
        </View>
      </View>

      {result?.currentPoint ? (
        <Text style={styles.meta}>
          ±{result.currentPoint.accuracy != null ? Math.round(result.currentPoint.accuracy) : '?'}m
          {result.distanceMeters != null ? ` · ${Math.round(result.distanceMeters)}m / ${FAMILY_EDIT_RADIUS_METERS}m` : ''}
        </Text>
      ) : null}
    </View>
  );
};

export function extractLocationEvidence(res: FamilyProximityResult | null): LocationEvidence | undefined {
  return res?.evidence;
}

const styles = StyleSheet.create({
  box: {
    borderRadius: 10,
    borderWidth: 1,
    borderColor: color.line,
    backgroundColor: color.canvas,
    paddingHorizontal: 10,
    paddingVertical: 8,
    marginBottom: 8,
    gap: 4,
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
    gap: 6,
    flex: 1,
    minWidth: 0,
  },
  title: {
    fontSize: 12,
    fontWeight: '700',
    color: color.ink,
    flexShrink: 1,
  },
  meta: {
    fontSize: 11,
    color: color.muted,
    fontVariant: ['tabular-nums'],
  },
  actions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexShrink: 0,
  },
  retryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 6,
    minHeight: 36,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: color.accent,
    backgroundColor: color.surface,
  },
  baselineBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 6,
    minHeight: 36,
    borderRadius: 8,
    backgroundColor: color.accent,
  },
  baselineText: {
    fontSize: 12,
    fontWeight: '700',
    color: color.white,
  },
  retryText: {
    fontSize: 12,
    fontWeight: '700',
    color: color.accent,
  },
  settingsBtn: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 9,
    minHeight: 36,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: color.line,
    backgroundColor: color.surface,
  },
  settingsText: {
    fontSize: 12,
    fontWeight: '600',
    color: color.ink,
  },
});
