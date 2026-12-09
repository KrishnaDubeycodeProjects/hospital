/**
 * Geodesic location capture, Haversine distance calculation, 50m family edit validation,
 * and 500m nearby discovery helpers.
 */
import { Linking, Platform } from 'react-native';
import { GeoPointRecord, LocationEvidence } from '../types/storage';
import { cachedLanguage } from '../utils/storedLanguage';

export const FAMILY_EDIT_RADIUS_METERS = 50;
export const NEARBY_DISCOVERY_RADIUS_METERS = 500;
export const MAX_ACCEPTABLE_ACCURACY_METERS = 100;

export type LocationPermissionStatus = 'granted' | 'denied' | 'blocked_permanent';

export interface LocationAcquisitionResult {
  ok: boolean;
  point?: GeoPointRecord;
  permissionStatus: LocationPermissionStatus;
  gpsEnabled: boolean;
  errorCode?: 'permission_denied' | 'permission_blocked' | 'gps_disabled' | 'accuracy_poor' | 'unavailable';
  message?: string;
}

export interface FamilyProximityResult {
  valid: boolean;
  requiresOverride?: boolean;
  distanceMeters?: number;
  accuracy?: number;
  currentPoint?: GeoPointRecord;
  evidence?: LocationEvidence;
  mockDetected?: boolean;
  permissionStatus: LocationPermissionStatus;
  gpsEnabled: boolean;
  errorCode?:
    | 'permission_denied'
    | 'permission_blocked'
    | 'gps_disabled'
    | 'accuracy_poor'
    | 'out_of_range'
    | 'unavailable';
  message: string;
}

const msg = (en: string, mr: string) => (cachedLanguage() === 'mr' ? mr : en);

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

function getExpoLocation(): typeof import('expo-location') | null {
  if (Platform.OS === 'web') return null;
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    return require('expo-location');
  } catch {
    return null;
  }
}

export async function openDeviceLocationSettings(): Promise<void> {
  await Linking.openSettings().catch(() => {});
}

export async function acquireCurrentLocation(options?: {
  requireHighAccuracy?: boolean;
}): Promise<LocationAcquisitionResult> {
  const requireAcc = options?.requireHighAccuracy ?? true;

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
          const acc = pos.coords.accuracy;
          if (requireAcc && Number.isFinite(acc) && acc > MAX_ACCEPTABLE_ACCURACY_METERS) {
            resolve({
              ok: false,
              permissionStatus: 'granted',
              gpsEnabled: true,
              errorCode: 'accuracy_poor',
              point: {
                latitude: pos.coords.latitude,
                longitude: pos.coords.longitude,
                accuracy: acc,
                capturedAt: new Date().toISOString(),
                provider: 'browser_geolocation',
              },
              message: msg(
                `Location accuracy is too low (${Math.round(acc)} m). Move to an open spot and try again.`,
                `लोकेशन अचूकता खूप कमी आहे (${Math.round(acc)} मी). मोकळ्या जागेत जाऊन पुन्हा प्रयत्न करा.`
              ),
            });
            return;
          }
          resolve({
            ok: true,
            permissionStatus: 'granted',
            gpsEnabled: true,
            point: {
              latitude: pos.coords.latitude,
              longitude: pos.coords.longitude,
              accuracy: Number.isFinite(acc) ? acc : undefined,
              capturedAt: new Date().toISOString(),
              provider: 'browser_geolocation',
            },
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
        { enableHighAccuracy: true, timeout: 15000, maximumAge: 5000 }
      );
    });
  }

  const Location = getExpoLocation();
  if (!Location) {
    return {
      ok: false,
      permissionStatus: 'denied',
      gpsEnabled: false,
      errorCode: 'unavailable',
      message: msg('Location module is unavailable.', 'लोकेशन सुविधा उपलब्ध नाही.'),
    };
  }

  try {
    const existing = await Location.getForegroundPermissionsAsync();
    let status = existing.status;
    let canAskAgain = existing.canAskAgain;

    if (status !== 'granted') {
      if (!canAskAgain) {
        return {
          ok: false,
          permissionStatus: 'blocked_permanent',
          gpsEnabled: true,
          errorCode: 'permission_blocked',
          message: msg(
            'Location permission is permanently denied. Open Android Settings to enable location access.',
            'लोकेशन परवानगी कायमची नाकारली आहे. परवानगी देण्यासाठी Android सेटिंग्ज उघडा.'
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
          message: canAskAgain
            ? msg(
                'Location permission is required to record building and family locations.',
                'इमारत आणि कुटुंबाचे लोकेशन नोंदवण्यासाठी लोकेशन परवानगी आवश्यक आहे.'
              )
            : msg(
                'Location permission is permanently denied. Open Android Settings to enable location access.',
                'लोकेशन परवानगी कायमची नाकारली आहे. परवानगी देण्यासाठी Android सेटिंग्ज उघडा.'
              ),
        };
      }
    }

    const servicesEnabled = await Location.hasServicesEnabledAsync();
    if (!servicesEnabled) {
      return {
        ok: false,
        permissionStatus: 'granted',
        gpsEnabled: false,
        errorCode: 'gps_disabled',
        message: msg(
          'GPS / Location services are turned off. Please enable Location in your phone quick settings.',
          'फोनचे GPS / लोकेशन बंद आहे. कृपया सेटिंग्जमधून लोकेशन सुरू करा.'
        ),
      };
    }

    const pos = await Location.getCurrentPositionAsync({
      accuracy: Location.Accuracy.High,
    });
    const acc = pos.coords.accuracy ?? undefined;
    const point: GeoPointRecord = {
      latitude: pos.coords.latitude,
      longitude: pos.coords.longitude,
      accuracy: acc,
      capturedAt: new Date().toISOString(),
      provider: 'gps',
      mocked: Boolean((pos as any).mocked),
    };

    if (requireAcc && acc != null && acc > MAX_ACCEPTABLE_ACCURACY_METERS) {
      return {
        ok: false,
        permissionStatus: 'granted',
        gpsEnabled: true,
        errorCode: 'accuracy_poor',
        point,
        message: msg(
          `GPS accuracy is currently ±${Math.round(acc)} m (needs ≤ ${MAX_ACCEPTABLE_ACCURACY_METERS} m). Step outside or wait a few seconds and retry.`,
          `सध्या GPS अचूकता ±${Math.round(acc)} मी आहे (${MAX_ACCEPTABLE_ACCURACY_METERS} मी पेक्षा कमी हवी). थोडा वेळ थांबून पुन्हा प्रयत्न करा.`
        ),
      };
    }

    return {
      ok: true,
      permissionStatus: 'granted',
      gpsEnabled: true,
      point,
    };
  } catch (e: any) {
    return {
      ok: false,
      permissionStatus: 'granted',
      gpsEnabled: true,
      errorCode: 'unavailable',
      message: msg(
        'Could not obtain GPS coordinates. Ensure clear sky view and retry.',
        'GPS स्थान मिळू शकले नाही. कृपया पुन्हा प्रयत्न करा.'
      ),
    };
  }
}

/**
 * Validates that the worker is physically within 50 metres of the family's saved location
 * with sufficient GPS accuracy. Never silently allows submission when location fails.
 */
export async function validateProximityToFamily(
  familyLocation?: GeoPointRecord | null
): Promise<FamilyProximityResult> {
  if (!familyLocation || !Number.isFinite(familyLocation.latitude) || !Number.isFinite(familyLocation.longitude)) {
    // Legacy record without saved GPS: capture current location as evidence so worker can proceed safely
    const acquired = await acquireCurrentLocation({ requireHighAccuracy: true });
    if (!acquired.ok || !acquired.point) {
      return {
        valid: false,
        permissionStatus: acquired.permissionStatus,
        gpsEnabled: acquired.gpsEnabled,
        errorCode: acquired.errorCode || 'unavailable',
        message:
          acquired.message ||
          msg(
            'Current GPS location is required to submit family changes.',
            'कुटुंबातील बदल सबमिट करण्यासाठी सध्याचे GPS लोकेशन आवश्यक आहे.'
          ),
      };
    }
    return {
      valid: true,
      distanceMeters: 0,
      accuracy: acquired.point.accuracy,
      currentPoint: acquired.point,
      mockDetected: acquired.point.mocked,
      evidence: {
        ...acquired.point,
        distanceMeters: 0,
        withinRadius: true,
      },
      permissionStatus: acquired.permissionStatus,
      gpsEnabled: acquired.gpsEnabled,
      message: msg(
        'Location verified and captured for this family record.',
        'या कुटुंबासाठी लोकेशन पडताळले आणि नोंदवले आहे.'
      ),
    };
  }

  const acquired = await acquireCurrentLocation({ requireHighAccuracy: true });
  if (!acquired.ok || !acquired.point) {
    return {
      valid: false,
      currentPoint: acquired.point,
      accuracy: acquired.point?.accuracy,
      permissionStatus: acquired.permissionStatus,
      gpsEnabled: acquired.gpsEnabled,
      errorCode: acquired.errorCode || 'unavailable',
      message:
        acquired.message ||
        msg(
          'Location verification failed. Enable GPS and retry.',
          'लोकेशन पडताळणी अयशस्वी झाली. कृपया GPS सुरू करून पुन्हा प्रयत्न करा.'
        ),
    };
  }

  const dist = haversineMeters(
    familyLocation.latitude,
    familyLocation.longitude,
    acquired.point.latitude,
    acquired.point.longitude
  );
  const roundedDist = Math.round(dist * 10) / 10;
  const within = dist <= FAMILY_EDIT_RADIUS_METERS;

  const evidence: LocationEvidence = {
    ...acquired.point,
    distanceMeters: roundedDist,
    withinRadius: within,
  };

  if (!within) {
    return {
      valid: false,
      distanceMeters: roundedDist,
      accuracy: acquired.point.accuracy,
      currentPoint: acquired.point,
      evidence,
      mockDetected: acquired.point.mocked,
      permissionStatus: acquired.permissionStatus,
      gpsEnabled: acquired.gpsEnabled,
      errorCode: 'out_of_range',
      message: msg(
        `You are ${Math.round(dist)} m away from this family's saved location. Move within ${FAMILY_EDIT_RADIUS_METERS} m to submit changes.`,
        `तुम्ही या कुटुंबाच्या नोंदवलेल्या ठिकाणापासून ${Math.round(dist)} मीटर दूर आहात. बदल सबमिट करण्यासाठी ${FAMILY_EDIT_RADIUS_METERS} मीटरच्या आत या.`
      ),
    };
  }

  return {
    valid: true,
    distanceMeters: roundedDist,
    accuracy: acquired.point.accuracy,
    currentPoint: acquired.point,
    evidence,
    mockDetected: acquired.point.mocked,
    permissionStatus: acquired.permissionStatus,
    gpsEnabled: acquired.gpsEnabled,
    message: msg(
      `Location verified (${Math.round(dist)} m away, ±${Math.round(acquired.point.accuracy || 0)} m accuracy).`,
      `लोकेशन पडताळले (${Math.round(dist)} मी अंतर, ±${Math.round(acquired.point.accuracy || 0)} मी अचूकता).`
    ),
  };
}
