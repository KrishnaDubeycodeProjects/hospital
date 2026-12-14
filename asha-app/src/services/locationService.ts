/**
 * Geodesic location capture, Haversine distance calculation, 500m family edit validation,
 * baseline capture for legacy households, fast background cache, and 500m nearby discovery helpers.
 */
import { Linking, NativeModules, PermissionsAndroid, Platform } from 'react-native';
import { GeoPointRecord, LocationEvidence } from '../types/storage';
import { cachedLanguage } from '../utils/storedLanguage';

export const FAMILY_EDIT_RADIUS_METERS = 500;
export const NEARBY_DISCOVERY_RADIUS_METERS = 500;
export const MAX_ACCEPTABLE_ACCURACY_METERS = 35;

const FAST_CACHE_TTL_MS = 60_000;
let cachedFastPoint: { point: GeoPointRecord; storedAt: number } | null = null;
let warmUpInFlight: Promise<LocationAcquisitionResult> | null = null;

export function getCachedLocationPoint(maxAgeMs = FAST_CACHE_TTL_MS): GeoPointRecord | null {
  if (!cachedFastPoint) return null;
  if (Date.now() - cachedFastPoint.storedAt > maxAgeMs) return null;
  return cachedFastPoint.point;
}

export type LocationPermissionStatus = 'granted' | 'denied' | 'blocked_permanent';

export interface VerifiedLocationEvidence extends LocationEvidence {
  evidenceNonce: string;
  operationTimestamp: string;
  captureType?: 'PROXIMITY_VERIFIED' | 'BASELINE_CAPTURE';
}

export interface LocationAcquisitionResult {
  ok: boolean;
  point?: GeoPointRecord;
  permissionStatus: LocationPermissionStatus;
  gpsEnabled: boolean;
  errorCode?:
    | 'permission_denied'
    | 'permission_blocked'
    | 'gps_disabled'
    | 'accuracy_poor'
    | 'mock_location'
    | 'unavailable';
  message?: string;
}

export interface FamilyProximityResult {
  valid: boolean;
  requiresOverride?: boolean;
  requiresBaselineCapture?: boolean;
  distanceMeters?: number;
  accuracy?: number;
  currentPoint?: GeoPointRecord;
  evidence?: VerifiedLocationEvidence;
  mockDetected?: boolean;
  permissionStatus: LocationPermissionStatus;
  gpsEnabled: boolean;
  errorCode?:
    | 'permission_denied'
    | 'permission_blocked'
    | 'gps_disabled'
    | 'accuracy_poor'
    | 'mock_location'
    | 'baseline_required'
    | 'out_of_range'
    | 'unavailable';
  message: string;
}

const msg = (en: string, mr: string) => (cachedLanguage() === 'mr' ? mr : en);

function generateEvidenceNonce(): string {
  const bytes = new Uint8Array(16);
  const gCrypto = typeof globalThis !== 'undefined' ? (globalThis as any).crypto : undefined;
  if (gCrypto && typeof gCrypto.getRandomValues === 'function') {
    gCrypto.getRandomValues(bytes);
  } else {
    let loaded = false;
    try {
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const expoCrypto = require('expo-crypto');
      if (expoCrypto && typeof expoCrypto.getRandomBytes === 'function') {
        const rand = expoCrypto.getRandomBytes(16);
        if (rand instanceof Uint8Array && rand.length === 16) {
          bytes.set(rand);
          loaded = true;
        }
      }
    } catch {
      // Fall through to fail-closed error
    }
    if (!loaded && typeof process !== 'undefined' && process.versions?.node) {
      try {
        // eslint-disable-next-line @typescript-eslint/no-var-requires
        const nodeCrypto = require('crypto');
        if (nodeCrypto && typeof nodeCrypto.randomBytes === 'function') {
          const buf = nodeCrypto.randomBytes(16);
          if (buf && buf.length === 16) {
            bytes.set(buf);
            loaded = true;
          }
        }
      } catch {
        // Fall through to fail-closed error
      }
    }
    if (!loaded) {
      throw new Error('CSPRNG_UNAVAILABLE: Cannot generate GPS evidence nonce without secure random source.');
    }
  }
  let hex = '';
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i].toString(16).padStart(2, '0');
  }
  return hex;
}

function isAccuracyAcceptable(accuracy: unknown): accuracy is number {
  return (
    typeof accuracy === 'number' &&
    Number.isFinite(accuracy) &&
    accuracy > 0 &&
    accuracy <= MAX_ACCEPTABLE_ACCURACY_METERS
  );
}

function hasValidCoordinates(point: { latitude?: unknown; longitude?: unknown } | null | undefined): boolean {
  if (!point) return false;
  const lat = point.latitude;
  const lon = point.longitude;
  return (
    typeof lat === 'number' &&
    typeof lon === 'number' &&
    Number.isFinite(lat) &&
    Number.isFinite(lon) &&
    lat >= -90 &&
    lat <= 90 &&
    lon >= -180 &&
    lon <= 180
  );
}

/** Reliable geodesic Haversine distance in metres between two WGS84 coordinates. */
export function haversineMeters(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

interface NativeGpsBridge {
  hasServicesEnabled: () => Promise<boolean>;
  getLastKnownPosition?: (maxAgeMs: number) => Promise<any>;
  getCurrentPosition: (highAccuracy: boolean, timeoutMs: number) => Promise<any>;
}

function getNativeGps(): NativeGpsBridge | null {
  if (Platform.OS !== 'android') return null;
  try {
    const mod = NativeModules?.NativeGps;
    if (
      mod &&
      typeof mod.hasServicesEnabled === 'function' &&
      typeof mod.getCurrentPosition === 'function'
    ) {
      return mod as NativeGpsBridge;
    }
  } catch {
    // Ignore
  }
  return null;
}

function getExpoLocation(): typeof import('expo-location') | null {
  if (Platform.OS === 'web') return null;
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    return require('expo-location');
  } catch {
    return null;
  }
}

function withLocationTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  if (typeof setTimeout !== 'function') return promise;
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error('LOCATION_TIMEOUT'));
    }, timeoutMs);
    promise.then(
      (val) => {
        if (typeof clearTimeout === 'function') clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        if (typeof clearTimeout === 'function') clearTimeout(timer);
        reject(err);
      }
    );
  });
}

export async function openDeviceLocationSettings(): Promise<void> {
  if (Platform.OS === 'web') return;
  await Linking.openSettings().catch(() => {});
}

export async function acquireCurrentLocation(options?: {
  requireHighAccuracy?: boolean;
  promptPermission?: boolean;
}): Promise<LocationAcquisitionResult> {
  const requireAcc = options?.requireHighAccuracy ?? true;
  const promptPermission = options?.promptPermission ?? true;

  if (Platform.OS === 'web') {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      return {
        ok: false,
        permissionStatus: 'denied',
        gpsEnabled: false,
        errorCode: 'unavailable',
        message: msg(
          'Location services are unavailable on this browser.',
          'या ब्राउझरवर लोकेशन सेवा उपलब्ध नाही.'
        ),
      };
    }
    return new Promise<LocationAcquisitionResult>((resolve) => {
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          const rawAcc = pos.coords.accuracy;
          const acc = typeof rawAcc === 'number' && Number.isFinite(rawAcc) ? rawAcc : undefined;
          const point: GeoPointRecord = {
            latitude: pos.coords.latitude,
            longitude: pos.coords.longitude,
            accuracy: acc,
            capturedAt: new Date().toISOString(),
            provider: 'browser_geolocation',
            mocked: Boolean((pos as any).mocked),
          };
          if (!hasValidCoordinates(point)) {
            resolve({
              ok: false,
              permissionStatus: 'granted',
              gpsEnabled: true,
              errorCode: 'unavailable',
              message: msg(
                'Could not detect valid coordinates. Please retry.',
                'वैध लोकेशन निर्देशांक मिळाले नाहीत. कृपया पुन्हा प्रयत्न करा.'
              ),
            });
            return;
          }
          if (point.mocked) {
            resolve({
              ok: false,
              permissionStatus: 'granted',
              gpsEnabled: true,
              errorCode: 'mock_location',
              point,
              message: msg(
                'Mock or fake GPS location detected. Disable mock location apps and try again.',
                'बनावट (मॉक) GPS लोकेशन आढळले आहे. कृपया बनावट लोकेशन बंद करून पुन्हा प्रयत्न करा.'
              ),
            });
            return;
          }
          if (requireAcc && !isAccuracyAcceptable(acc)) {
            const accLabel = acc != null ? `±${Math.round(acc)} m` : msg('unavailable', 'उपलब्ध नाही');
            resolve({
              ok: false,
              permissionStatus: 'granted',
              gpsEnabled: true,
              errorCode: 'accuracy_poor',
              point,
              message: msg(
                `Location accuracy (${accLabel}) is not accurate enough (needs ≤ ${MAX_ACCEPTABLE_ACCURACY_METERS} m). Move to an open spot and try again.`,
                `लोकेशन अचूकता (${accLabel}) पुरेशी नाही (${MAX_ACCEPTABLE_ACCURACY_METERS} मी किंवा कमी हवी). मोकळ्या जागेत जाऊन पुन्हा प्रयत्न करा.`
              ),
            });
            return;
          }
          resolve({
            ok: true,
            permissionStatus: 'granted',
            gpsEnabled: true,
            point,
          });
        },
        (err) => {
          const permDenied = err.code === 1;
          resolve({
            ok: false,
            permissionStatus: permDenied ? 'denied' : 'granted',
            gpsEnabled: err.code !== 2,
            errorCode: permDenied ? 'permission_denied' : 'unavailable',
            message: permDenied
              ? msg(
                  'Location permission was denied. Enable location access in browser settings.',
                  'लोकेशन परवानगी नाकारली आहे. ब्राउझर सेटिंग्जमध्ये परवानगी द्या.'
                )
              : msg(
                  'Could not detect current location. Please check GPS and retry.',
                  'सध्याचे लोकेशन मिळाले नाही. कृपया GPS तपासून पुन्हा प्रयत्न करा.'
                ),
          });
        },
        { enableHighAccuracy: requireAcc, timeout: 15000, maximumAge: requireAcc ? 5000 : 60000 }
      );
    });
  }

  const nativeGps = getNativeGps();
  let Location = nativeGps ? null : getExpoLocation();
  if (!nativeGps && !Location) {
    return {
      ok: false,
      permissionStatus: 'denied',
      gpsEnabled: false,
      errorCode: 'unavailable',
      message: msg('Location module is unavailable.', 'लोकेशन सुविधा उपलब्ध नाही.'),
    };
  }

  try {
    let status: string = 'denied';
    let canAskAgain = true;

    const canUseRnPerm =
      Platform.OS === 'android' &&
      PermissionsAndroid != null &&
      typeof PermissionsAndroid.check === 'function' &&
      typeof PermissionsAndroid.requestMultiple === 'function';

    if (canUseRnPerm) {
      const fineOk = await PermissionsAndroid.check(
        PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION
      ).catch(() => false);
      const coarseOk = fineOk
        ? true
        : await PermissionsAndroid.check(
            PermissionsAndroid.PERMISSIONS.ACCESS_COARSE_LOCATION
          ).catch(() => false);
      // Require ACCESS_FINE_LOCATION (Precise) for high-accuracy verification
      const permSatisfied = requireAcc ? fineOk : fineOk || coarseOk;
      if (permSatisfied) {
        status = 'granted';
      } else if (!promptPermission) {
        return {
          ok: false,
          permissionStatus: 'denied',
          gpsEnabled: true,
          errorCode: 'permission_denied',
          message: msg(
            'Location permission is required.',
            'लोकेशन परवानगी आवश्यक आहे.'
          ),
        };
      } else {
        const reqMap = await PermissionsAndroid.requestMultiple([
          PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION,
          PermissionsAndroid.PERMISSIONS.ACCESS_COARSE_LOCATION,
        ]);
        const fineRes = reqMap[PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION];
        const coarseRes = reqMap[PermissionsAndroid.PERMISSIONS.ACCESS_COARSE_LOCATION];
        const granted = requireAcc
          ? fineRes === PermissionsAndroid.RESULTS.GRANTED
          : fineRes === PermissionsAndroid.RESULTS.GRANTED ||
            coarseRes === PermissionsAndroid.RESULTS.GRANTED;
        if (!granted) {
          const blocked =
            requireAcc
              ? fineRes === PermissionsAndroid.RESULTS.NEVER_ASK_AGAIN
              : fineRes === PermissionsAndroid.RESULTS.NEVER_ASK_AGAIN &&
                coarseRes === PermissionsAndroid.RESULTS.NEVER_ASK_AGAIN;
          return {
            ok: false,
            permissionStatus: blocked ? 'blocked_permanent' : 'denied',
            gpsEnabled: true,
            errorCode: blocked ? 'permission_blocked' : 'permission_denied',
            message: blocked
              ? msg(
                  'Location access is blocked in device settings.',
                  'डिव्हाइस सेटिंग्जमध्ये लोकेशन बंद आहे.'
                )
              : msg(
                  'Location permission is required.',
                  'लोकेशन परवानगी आवश्यक आहे.'
                ),
          };
        }
        status = 'granted';
      }
      } else if (Location) {
        const existing = await Location.getForegroundPermissionsAsync();
        status = existing.status;
        canAskAgain = existing.canAskAgain;

        if (status !== 'granted') {
          if (!canAskAgain) {
            return {
              ok: false,
              permissionStatus: 'blocked_permanent',
              gpsEnabled: true,
              errorCode: 'permission_blocked',
              message: msg(
                'Location access is blocked in device settings.',
                'डिव्हाइस सेटिंग्जमध्ये लोकेशन बंद आहे.'
              ),
            };
          }
          if (!promptPermission) {
            return {
              ok: false,
              permissionStatus: 'denied',
              gpsEnabled: true,
              errorCode: 'permission_denied',
              message: msg(
                'Location permission is required.',
                'लोकेशन परवानगी आवश्यक आहे.'
              ),
            };
          }
          const req = await Location.requestForegroundPermissionsAsync();
          status = req.status;
          canAskAgain = req.canAskAgain;
          if (status !== 'granted') {
            return {
              ok: false,
              permissionStatus: canAskAgain ? 'denied' : 'blocked_permanent',
              gpsEnabled: true,
              errorCode: canAskAgain ? 'permission_denied' : 'permission_blocked',
              message: msg(
                'Location permission is required.',
                'लोकेशन परवानगी आवश्यक आहे.'
              ),
            };
          }
        }
      } else {
        return {
          ok: false,
          permissionStatus: 'denied',
          gpsEnabled: false,
          errorCode: 'permission_denied',
          message: msg('Location permission required.', 'लोकेशन परवानगी आवश्यक आहे.'),
        };
      }

    const servicesEnabled = nativeGps
      ? await nativeGps.hasServicesEnabled()
      : await Location!.hasServicesEnabledAsync();
    if (!servicesEnabled) {
      return {
        ok: false,
        permissionStatus: 'granted',
        gpsEnabled: false,
        errorCode: 'gps_disabled',
        message: msg(
          'Location service is currently unavailable.',
          'सध्या लोकेशन सेवा उपलब्ध नाही.'
        ),
      };
    }

    let pos: any = null;
    if (nativeGps) {
      if (typeof nativeGps.getLastKnownPosition === 'function') {
        try {
          const lastKnown = await nativeGps.getLastKnownPosition(requireAcc ? 120000 : 300000);
          if (lastKnown && hasValidCoordinates(lastKnown.coords) && !lastKnown.mocked) {
            const lkAcc = lastKnown.coords?.accuracy;
            const freshTs =
              typeof lastKnown.timestamp === 'number' &&
              Number.isFinite(lastKnown.timestamp) &&
              Date.now() - lastKnown.timestamp <= (requireAcc ? 120000 : 300000);
            if (!requireAcc || (freshTs && isAccuracyAcceptable(lkAcc))) {
              pos = lastKnown;
            }
          }
        } catch {
          // Fall through to live NativeGps acquisition
        }
      }
      if (!pos) {
        try {
          const timeoutMs = requireAcc ? 12000 : 7000;
          pos = await withLocationTimeout(
            nativeGps.getCurrentPosition(requireAcc, timeoutMs),
            timeoutMs + 1500
          );
        } catch (nativeErr: any) {
          const errCode = String(nativeErr?.code || nativeErr?.message || '');
          if (errCode.includes('GPS_DISABLED')) {
            return {
              ok: false,
              permissionStatus: 'granted',
              gpsEnabled: false,
              errorCode: 'gps_disabled',
              message: msg(
                'Location service is currently unavailable.',
                'सध्या लोकेशन सेवा उपलब्ध नाही.'
              ),
            };
          }
          if (errCode.includes('PERMISSION_DENIED')) {
            return {
              ok: false,
              permissionStatus: 'denied',
              gpsEnabled: true,
              errorCode: 'permission_denied',
              message: msg(
                'Location permission required.',
                'लोकेशन परवानगी आवश्यक आहे.'
              ),
            };
          }
          if (!requireAcc && typeof nativeGps.getLastKnownPosition === 'function') {
            pos = await nativeGps.getLastKnownPosition(600000).catch(() => null);
          }
        }
      }
    } else if (Location) {
      let expoPos: any = null;
      if (!requireAcc && typeof Location.getLastKnownPositionAsync === 'function') {
        try {
          const lastKnown = await Location.getLastKnownPositionAsync({ maxAge: 180000 });
          if (lastKnown && hasValidCoordinates(lastKnown.coords)) {
            expoPos = lastKnown;
          }
        } catch {
          // Fall through to live position fetch
        }
      }

      if (!expoPos) {
        const accuracyOption = requireAcc
          ? Location.Accuracy?.High ?? 4
          : Location.Accuracy?.Balanced ?? Location.Accuracy?.High ?? 3;
        try {
          expoPos = await withLocationTimeout(
            Location.getCurrentPositionAsync({
              accuracy: accuracyOption,
              mayShowUserSettingsDialog: false,
            } as any),
            requireAcc ? 12000 : 7000
          );
        } catch {
          if (!requireAcc && typeof Location.getLastKnownPositionAsync === 'function') {
            expoPos = await Location.getLastKnownPositionAsync({ maxAge: 600000 }).catch(() => null);
          }
        }
      }
      pos = expoPos;
    }

    if (!pos || !pos.coords) {
      return {
        ok: false,
        permissionStatus: 'granted',
        gpsEnabled: true,
        errorCode: 'unavailable',
        message: msg(
          'Location fix timed out indoors. Move briefly near a window or retry.',
          'घरामध्ये लोकेशन मिळण्यास विलंब झाला. खिडकीजवळ जाऊन किंवा पुन्हा प्रयत्न करा.'
        ),
      };
    }
    const rawAcc = pos?.coords?.accuracy;
    const acc = typeof rawAcc === 'number' && Number.isFinite(rawAcc) ? rawAcc : undefined;
    const isMocked = Boolean((pos as any)?.mocked || (pos as any)?.coords?.mocked);
    const point: GeoPointRecord = {
      latitude: pos.coords.latitude,
      longitude: pos.coords.longitude,
      accuracy: acc,
      capturedAt: new Date().toISOString(),
      provider: 'gps',
      mocked: isMocked,
    };

    if (!hasValidCoordinates(point)) {
      return {
        ok: false,
        permissionStatus: 'granted',
        gpsEnabled: true,
        errorCode: 'unavailable',
        message: msg(
          'Location fix timed out indoors. Move briefly near a window or retry.',
          'वैध लोकेशन मिळाले नाही. कृपया खिडकीजवळ जाऊन पुन्हा प्रयत्न करा.'
        ),
      };
    }

    if (isMocked) {
      return {
        ok: false,
        permissionStatus: 'granted',
        gpsEnabled: true,
        errorCode: 'mock_location',
        point,
        message: msg(
          'Mock or fake GPS location detected. Disable mock location apps and try again.',
          'बनावट (मॉक) GPS लोकेशन आढळले आहे. कृपया बनावट लोकेशन अॅप बंद करून पुन्हा प्रयत्न करा.'
        ),
      };
    }

    if (requireAcc && !isAccuracyAcceptable(acc)) {
      const accLabel = acc != null ? `±${Math.round(acc)} m` : msg('missing', 'उपलब्ध नाही');
      return {
        ok: false,
        permissionStatus: 'granted',
        gpsEnabled: true,
        errorCode: 'accuracy_poor',
        point,
        message: msg(
          `GPS accuracy is currently ${accLabel} (needs > 0 and ≤ ${MAX_ACCEPTABLE_ACCURACY_METERS} m). Step outside or wait a few seconds and retry.`,
          `सध्या GPS अचूकता ${accLabel} आहे (${MAX_ACCEPTABLE_ACCURACY_METERS} मी किंवा कमी हवी). थोडा वेळ थांबून पुन्हा प्रयत्न करा.`
        ),
      };
    }

    cachedFastPoint = { point, storedAt: Date.now() };
    return {
      ok: true,
      permissionStatus: 'granted',
      gpsEnabled: true,
      point,
    };
  } catch {
    return {
      ok: false,
      permissionStatus: 'granted',
      gpsEnabled: true,
      errorCode: 'unavailable',
      message: msg(
        'Location fix timed out indoors. Move briefly near a window or retry.',
        'लोकेशन मिळू शकले नाही. कृपया पुन्हा प्रयत्न करा.'
      ),
    };
  }
}

function failFromAcquisition(
  acquired: LocationAcquisitionResult,
  extra?: Partial<FamilyProximityResult>
): FamilyProximityResult {
  const isMock = acquired.errorCode === 'mock_location' || acquired.point?.mocked === true;
  return {
    valid: false,
    currentPoint: acquired.point,
    accuracy: acquired.point?.accuracy,
    mockDetected: isMock,
    permissionStatus: acquired.permissionStatus,
    gpsEnabled: acquired.gpsEnabled,
    errorCode: isMock ? 'mock_location' : acquired.errorCode || 'unavailable',
    message:
      acquired.message ||
      msg(
        'Location verification failed. Enable GPS and retry.',
        'लोकेशन पडताळणी अयशस्वी झाली. कृपया GPS सुरू करून पुन्हा प्रयत्न करा.'
      ),
    ...extra,
  };
}

/**
 * Explicitly captures baseline coordinates for a legacy household that has no saved GPS location yet.
 * Enforces high accuracy (<= 35m), non-mocked coordinates, and attaches a fresh CSPRNG nonce.
 */
export async function captureFamilyBaselineLocation(): Promise<FamilyProximityResult> {
  const acquired = await acquireCurrentLocation({ requireHighAccuracy: true });
  if (!acquired.ok || !acquired.point) {
    return failFromAcquisition(acquired, { requiresBaselineCapture: true });
  }
  if (acquired.point.mocked === true) {
    return failFromAcquisition({
      ...acquired,
      ok: false,
      errorCode: 'mock_location',
      message: msg(
        'Mock or fake GPS location detected. Disable mock location apps and try again.',
        'बनावट (मॉक) GPS लोकेशन आढळले आहे. कृपया बनावट लोकेशन अॅप बंद करून पुन्हा प्रयत्न करा.'
      ),
    }, { requiresBaselineCapture: true });
  }
  if (!isAccuracyAcceptable(acquired.point.accuracy)) {
    return failFromAcquisition({
      ...acquired,
      ok: false,
      errorCode: 'accuracy_poor',
      message: msg(
        `GPS accuracy must be ≤ ${MAX_ACCEPTABLE_ACCURACY_METERS} m to capture baseline location.`,
        `मूळ लोकेशन नोंदवण्यासाठी GPS अचूकता ${MAX_ACCEPTABLE_ACCURACY_METERS} मी किंवा कमी हवी.`
      ),
    }, { requiresBaselineCapture: true });
  }

  const evidence: VerifiedLocationEvidence = {
    ...acquired.point,
    distanceMeters: 0,
    withinRadius: true,
    captureType: 'BASELINE_CAPTURE',
    evidenceNonce: generateEvidenceNonce(),
    operationTimestamp: new Date().toISOString(),
  };

  return {
    valid: true,
    distanceMeters: 0,
    accuracy: acquired.point.accuracy,
    currentPoint: acquired.point,
    evidence,
    mockDetected: false,
    permissionStatus: acquired.permissionStatus,
    gpsEnabled: acquired.gpsEnabled,
    message: msg(
      `House baseline location captured (±${Math.round(acquired.point.accuracy)} m accuracy).`,
      `घराचे मूळ लोकेशन नोंदवले (±${Math.round(acquired.point.accuracy)} मी अचूकता).`
    ),
  };
}

/**
 * Builds a fresh BASELINE_CAPTURE evidence object with a unique CSPRNG nonce from an
 * already-validated recent high-accuracy point captured during the current creation session.
 */
export function buildBaselineEvidenceFromPoint(
  point?: GeoPointRecord | null,
  maxAgeMs = 180_000,
  maxAccuracyMeters = MAX_ACCEPTABLE_ACCURACY_METERS
): VerifiedLocationEvidence | null {
  if (!point || !hasValidCoordinates(point) || point.mocked === true) {
    return null;
  }
  const { latitude, longitude, accuracy } = point;
  if (typeof accuracy !== 'number' || !Number.isFinite(accuracy) || accuracy <= 0 || accuracy > maxAccuracyMeters) {
    return null;
  }
  const capturedMs = point.capturedAt ? Date.parse(point.capturedAt) : NaN;
  if (!Number.isFinite(capturedMs) || Date.now() - capturedMs > maxAgeMs) {
    return null;
  }
  return {
    ...point,
    latitude,
    longitude,
    accuracy,
    distanceMeters: 0,
    withinRadius: true,
    captureType: 'BASELINE_CAPTURE',
    evidenceNonce: generateEvidenceNonce(),
    operationTimestamp: new Date().toISOString(),
  };
}

/**
 * Silently warms up the device location cache in the background and requests
 * location permission automatically if not yet granted.
 */
export async function warmUpLocationCache(promptPermission = true): Promise<LocationAcquisitionResult> {
  if (warmUpInFlight) return warmUpInFlight;
  warmUpInFlight = acquireCurrentLocation({ requireHighAccuracy: false, promptPermission })
    .then(async (res) => {
      if (res.ok && res.permissionStatus === 'granted') {
        // Follow up with a non-blocking high-accuracy fix if needed
        acquireCurrentLocation({ requireHighAccuracy: true, promptPermission: false }).catch(() => {});
      }
      return res;
    })
    .finally(() => {
      warmUpInFlight = null;
    });
  return warmUpInFlight;
}

/**
 * Validates that the worker is within 500 metres of the family's saved location
 * with sufficient GPS accuracy (<= 35m) and non-mocked coordinates.
 * Legacy families without saved GPS fail closed with `requiresBaselineCapture: true`.
 */
export async function validateProximityToFamily(
  familyLocation?: GeoPointRecord | null,
  options?: { promptPermission?: boolean }
): Promise<FamilyProximityResult> {
  if (!hasValidCoordinates(familyLocation)) {
    return {
      valid: false,
      requiresBaselineCapture: true,
      permissionStatus: 'granted',
      gpsEnabled: true,
      errorCode: 'baseline_required',
      message: msg(
        'Capturing household location...',
        'घराचे लोकेशन नोंदवत आहे...'
      ),
    };
  }

  const acquired = await acquireCurrentLocation({
    requireHighAccuracy: true,
    promptPermission: options?.promptPermission ?? true,
  });
  if (!acquired.ok || !acquired.point) {
    return failFromAcquisition(acquired);
  }

  if (acquired.point.mocked === true) {
    return failFromAcquisition({
      ...acquired,
      ok: false,
      errorCode: 'mock_location',
      message: msg(
        'Mock or fake GPS location detected. Disable mock location apps and try again.',
        'बनावट (मॉक) GPS लोकेशन आढळले आहे. कृपया बनावट लोकेशन अॅप बंद करून पुन्हा प्रयत्न करा.'
      ),
    });
  }

  if (!isAccuracyAcceptable(acquired.point.accuracy)) {
    return failFromAcquisition({
      ...acquired,
      ok: false,
      errorCode: 'accuracy_poor',
      message: msg(
        `GPS accuracy must be > 0 and ≤ ${MAX_ACCEPTABLE_ACCURACY_METERS} m.`,
        `GPS अचूकता ${MAX_ACCEPTABLE_ACCURACY_METERS} मी किंवा कमी असणे आवश्यक आहे.`
      ),
    });
  }

  const dist = haversineMeters(
    familyLocation!.latitude,
    familyLocation!.longitude,
    acquired.point.latitude,
    acquired.point.longitude
  );
  const roundedDist = Math.round(dist * 10) / 10;
  const within = dist <= FAMILY_EDIT_RADIUS_METERS;

  const evidence: VerifiedLocationEvidence = {
    ...acquired.point,
    distanceMeters: roundedDist,
    withinRadius: within,
    captureType: 'PROXIMITY_VERIFIED',
    evidenceNonce: generateEvidenceNonce(),
    operationTimestamp: new Date().toISOString(),
  };

  if (!within) {
    return {
      valid: false,
      distanceMeters: roundedDist,
      accuracy: acquired.point.accuracy,
      currentPoint: acquired.point,
      evidence,
      mockDetected: false,
      permissionStatus: acquired.permissionStatus,
      gpsEnabled: acquired.gpsEnabled,
      errorCode: 'out_of_range',
      message: msg(
        'You are outside the permitted area for this household.',
        'तुम्ही या घराच्या निर्धारित परिसराबाहेर आहात.'
      ),
    };
  }

  return {
    valid: true,
    distanceMeters: roundedDist,
    accuracy: acquired.point.accuracy,
    currentPoint: acquired.point,
    evidence,
    mockDetected: false,
    permissionStatus: acquired.permissionStatus,
    gpsEnabled: acquired.gpsEnabled,
    message: msg(
      'Location verified.',
      'लोकेशन पडताळले.'
    ),
  };
}

export function withFreshEvidenceNonce(
  evidence: VerifiedLocationEvidence,
  captureType?: VerifiedLocationEvidence['captureType']
): VerifiedLocationEvidence {
  return {
    ...evidence,
    ...(captureType ? { captureType } : {}),
    evidenceNonce: generateEvidenceNonce(),
    operationTimestamp: new Date().toISOString(),
  };
}

/**
 * Background helper for UI saves: validates proximity if the family has saved coordinates,
 * or automatically captures the baseline location when missing.
 */
export async function validateOrCaptureFamilyLocation(
  familyLocation?: GeoPointRecord | null,
  onBaselineCaptured?: (point: GeoPointRecord, evidence: VerifiedLocationEvidence) => Promise<void> | void
): Promise<FamilyProximityResult> {
  if (!hasValidCoordinates(familyLocation)) {
    const base = await captureFamilyBaselineLocation();
    if (base.valid && base.currentPoint && base.evidence && onBaselineCaptured) {
      await Promise.resolve(onBaselineCaptured(base.currentPoint, base.evidence)).catch(() => {});
    }
    return base;
  }
  return validateProximityToFamily(familyLocation, { promptPermission: true });
}
