import React, { useCallback, useEffect } from 'react';
import { FamilyUnit, LocationEvidence } from '../types/storage';
import {
  FamilyProximityResult,
  validateOrCaptureFamilyLocation,
} from '../services/locationService';
import { useOptionalOfflineData } from '../context/OfflineDataContext';

interface LocationGateBannerProps {
  family?: FamilyUnit | null;
  autoCheck?: boolean;
  onStatusChange?: (result: FamilyProximityResult | null) => void;
  onBaselineCaptured?: (result: FamilyProximityResult) => void;
}

/**
 * Silent background location gate: automatically requests permission when needed,
 * captures baseline coordinates for legacy families, and verifies proximity without
 * rendering intrusive GPS/radius banners in the UI.
 */
export const LocationGateBanner: React.FC<LocationGateBannerProps> = ({
  family,
  autoCheck = true,
  onStatusChange,
  onBaselineCaptured,
}) => {
  const offline = useOptionalOfflineData();

  const runSilentCheck = useCallback(async () => {
    try {
      const res = await validateOrCaptureFamilyLocation(family?.location, async (point, evidence) => {
        if (family && offline?.updateFamily) {
          await offline.updateFamily({ ...family, location: point }, evidence);
        }
      });
      onStatusChange?.(res);
      if (res.valid && res.evidence?.captureType === 'BASELINE_CAPTURE') {
        onBaselineCaptured?.(res);
      }
      return res;
    } catch {
      onStatusChange?.(null);
      return null;
    }
  }, [family, offline, onBaselineCaptured, onStatusChange]);

  useEffect(() => {
    if (!autoCheck || !family) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      if (!cancelled) {
        runSilentCheck().catch(() => {});
      }
    }, 80);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [autoCheck, family?.id, runSilentCheck]);

  return null;
};

export function extractLocationEvidence(res: FamilyProximityResult | null): LocationEvidence | undefined {
  return res?.evidence;
}
