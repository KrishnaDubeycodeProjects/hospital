import React, { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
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
import { SpeakButton } from './SpeakButton';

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
  autoCheck = true,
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
    ? result?.message ||
      tr(
        'Mock or simulated GPS detected. Disable fake location apps and use real device GPS.',
        'बनावट (Mock) GPS आढळले आहे. बनावट लोकेशन अ‍ॅप बंद करून खरे GPS वापरा.'
      )
    : isPoorAccuracy
    ? result?.message ||
      tr(
        'GPS signal accuracy is missing or poorer than 35 m. Step outside and retry.',
        'GPS अचूकता उपलब्ध नाही किंवा ३५ मीटरपेक्षा जास्त आहे. मोकळ्या जागेत जाऊन पुन्हा प्रयत्न करा.'
      )
    : result
    ? result.message
    : hasSavedGps
    ? tr(
        `Be within ${FAMILY_EDIT_RADIUS_METERS}m of this house (GPS accuracy ≤ 35m) to save changes.`,
        `बदल जतन करण्यासाठी या घरापासून ${FAMILY_EDIT_RADIUS_METERS} मीटरच्या आत (GPS अचूकता ≤ ३५ मी) असणे आवश्यक आहे.`
      )
    : tr(
        'Baseline house GPS location is missing. Stand at this house and tap "Capture Baseline House Location" before saving.',
        'या घराचे मूळ GPS ठिकाण नोंदवलेले नाही. घरावर उभे राहून "घराचे मूळ ठिकाण नोंदवा" दाबा.'
      );

  const isPass = result?.valid === true && !isMockRejected && !isPoorAccuracy;
  const isBlocked = (result != null && !result.valid) || isMockRejected || isPoorAccuracy || (!result && !hasSavedGps);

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
        {needsBaseline && family ? (
          <TouchableOpacity
            onPress={handleCaptureBaseline}
            disabled={capturingBaseline || checking}
            style={styles.baselineBtn}
            accessibilityRole="button"
            accessibilityLabel={tr('Capture Baseline House Location', 'घराचे मूळ ठिकाण नोंदवा')}
          >
            <MapPin size={14} color={color.white} />
            <Text style={styles.baselineText}>
              {capturingBaseline
                ? tr('Capturing Baseline...', 'मूळ ठिकाण घेत आहे...')
                : tr('Capture Baseline House Location', 'घराचे मूळ ठिकाण नोंदवा')}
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
  baselineBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 10,
    minHeight: 44,
    borderRadius: 10,
    backgroundColor: color.accent,
  },
  baselineText: {
    fontSize: 13,
    fontWeight: '700',
    color: color.white,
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
