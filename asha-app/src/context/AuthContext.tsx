import React, { createContext, useContext, useState, useEffect, useCallback, useRef, ReactNode } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import NetInfo from '@react-native-community/netinfo';
import { Platform } from 'react-native';
import { getStoredLanguage, normalizeAppLanguage, pick } from '../utils/storedLanguage';
import { getSecureItem, setSecureItem, deleteSecureItem } from '../utils/secureStorage';
import { setStorageWorkerPhone } from '../storage/OfflineStorageService';
import { setAuthToken, authHeader } from '../api/authSession';
import { BACKEND_BASE_URL, registerAuthSessionHandlers } from '../api/syncApi';
import { generateUUID } from '../storage/uuid';

export type UserRole = 'ASHA' | 'ANM' | 'CHO';

export interface UserProfile {
  name: string;
  role: UserRole;
  roleTitle: string;
  village: string;
  phone: string;
  ashaId?: string;
  workerId?: string;
  assignedAnm?: string;
  blockName?: string;
  districtName?: string;
  preferredLanguage?: 'en' | 'mr';
  phcId?: number;
  householdCount?: number;
}

interface StoredSecureSession {
  token: string;
  refreshToken: string;
  refreshExpiresAt?: string;
  lastOnlineAuthAt: string;
  deviceId: string;
  mustChangePassword: boolean;
  user: UserProfile;
}

interface AuthContextType {
  isAuthenticated: boolean;
  isLoading: boolean;
  isOfflineSession: boolean;
  mustChangePassword: boolean;
  lastOnlineAuthAt: string | null;
  rememberedWorkerId: string;
  user: UserProfile;
  token: string | null;
  loginWithWorkerId: (
    workerId: string,
    password: string,
    rememberId?: boolean
  ) => Promise<{ success: boolean; message: string; mustChangePassword?: boolean }>;
  changePassword: (
    currentPassword: string,
    newPassword: string
  ) => Promise<{ success: boolean; message: string }>;
  requestPasswordReset: (
    workerId: string,
    reason?: string
  ) => Promise<{ success: boolean; message: string }>;
  refreshSession: () => Promise<boolean>;
  logout: () => Promise<void>;
  setRole: (role: UserRole) => void;
  updateProfile: (updates: Partial<UserProfile>) => void;
  addWorkerByCho: (worker: {
    name: string;
    phone: string;
    role: 'ASHA' | 'ANM';
    village: string;
    workerId?: string;
    subcenter?: string;
    preferredLanguage?: 'en' | 'mr';
  }) => Promise<{ success: boolean; message: string; workerId?: string; initialPassword?: string }>;
  resetWorkerPasswordByCho: (
    workerId: string,
    temporaryPassword?: string
  ) => Promise<{ success: boolean; message: string; temporaryPassword?: string }>;
}

const SECURE_SESSION_KEY = 'asha_secure_worker_session_v1';
const SECURE_DEVICE_ID_KEY = 'asha_trusted_device_id_v1';
const REMEMBER_WORKER_ID_KEY = '@asha_remembered_worker_id_v1';
const LEGACY_KEYS = ['@asha_auth_token_v6', '@asha_auth_user_v6', '@asha_online_verified_phones_v1'];

/** Trusted-device offline continuity stays valid once logged in online until explicit logout or server revocation. */
const REVALIDATION_COOLDOWN_MS = 5 * 60 * 1000;

const ROLE_TITLES: Record<UserRole, string> = {
  ASHA: 'ASHA Worker',
  ANM: 'Auxiliary Nurse Midwife (ANM)',
  CHO: 'Community Health Officer',
};

const defaultProfiles: Record<UserRole, UserProfile> = {
  ASHA: { name: '', role: 'ASHA', roleTitle: ROLE_TITLES.ASHA, village: '', phone: '' },
  ANM: { name: '', role: 'ANM', roleTitle: ROLE_TITLES.ANM, village: '', phone: '' },
  CHO: { name: '', role: 'CHO', roleTitle: ROLE_TITLES.CHO, village: '', phone: '' },
};

export function isJwtStructurallyValid(tok: string | null | undefined): tok is string {
  if (!tok || typeof tok !== 'string') return false;
  const parts = tok.split('.');
  if (parts.length !== 3) return false;
  try {
    const b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const json = typeof atob === 'function' ? atob(b64) : null;
    if (!json) return true;
    const payload = JSON.parse(json);
    return typeof payload?.sub === 'string';
  } catch {
    return false;
  }
}

export function isJwtExpired(tok: string | null | undefined): boolean {
  if (!tok) return true;
  const parts = tok.split('.');
  if (parts.length !== 3) return true;
  try {
    const b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const json = typeof atob === 'function' ? atob(b64) : null;
    if (!json) return false;
    const payload = JSON.parse(json);
    if (typeof payload?.exp === 'number') {
      return payload.exp * 1000 < Date.now();
    }
    // Omitted `exp` claim = limitless server-revocation-backed worker JWT
    return false;
  } catch {
    return true;
  }
}

async function getOrCreateDeviceId(): Promise<string> {
  const existing = await getSecureItem(SECURE_DEVICE_ID_KEY);
  if (existing && existing.trim()) return existing.trim();
  const created = `${Platform.OS}-${generateUUID()}`;
  await setSecureItem(SECURE_DEVICE_ID_KEY, created);
  return created;
}

function normalizePhone(rawPhone: string): string {
  if (!rawPhone) return '';
  const digits = rawPhone.replace(/[^0-9]/g, '');
  if (digits.length === 10) return '+91' + digits;
  if (digits.length === 12 && digits.startsWith('91')) return '+' + digits;
  if (rawPhone.startsWith('+')) return rawPhone.trim();
  return '+' + digits;
}

function mapProfileFromServer(data: any, fallbackWorkerId: string): UserProfile {
  const role: UserRole =
    data?.role === 'CHO' || data?.profile?.role === 'CHO'
      ? 'CHO'
      : data?.role === 'ANM' || data?.profile?.role === 'ANM'
      ? 'ANM'
      : 'ASHA';
  const p = data?.profile || {};
  const workerId = String(p.workerId || data?.workerId || fallbackWorkerId).trim().toUpperCase();
  const phone = normalizePhone(String(p.phone || ''));
  return {
    name: String(p.name || ''),
    role,
    roleTitle: ROLE_TITLES[role],
    village: String(p.villageName || ''),
    phone,
    ashaId: workerId,
    workerId,
    assignedAnm: p.anmPhone ? String(p.anmPhone) : undefined,
    blockName: p.blockName ? String(p.blockName) : undefined,
    districtName: p.districtName ? String(p.districtName) : undefined,
    preferredLanguage: normalizeAppLanguage(p.preferredLanguage),
    phcId: p.phcId != null ? Number(p.phcId) : undefined,
    householdCount: p.householdCount != null ? Number(p.householdCount) : undefined,
  };
}

export const MIN_WORKER_PASSWORD_LENGTH = 8;

let inFlightServerRefresh: Promise<boolean> | null = null;

export async function performSilentWorkerRefresh(params: {
  refreshToken: string;
  deviceId: string;
  fallbackWorkerId?: string;
  baseUrl?: string;
  onSessionUpdated: (session: StoredSecureSession) => Promise<void>;
  onSessionRevoked: () => Promise<void>;
  onPasswordChangeRequired?: () => void;
}): Promise<boolean> {
  if (inFlightServerRefresh) return inFlightServerRefresh;
  const run = (async () => {
    try {
      const base = params.baseUrl || BACKEND_BASE_URL;
      const res = await fetch(`${base}/api/auth/worker/refresh`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'ngrok-skip-browser-warning': '1',
        },
        body: JSON.stringify({ refreshToken: params.refreshToken, deviceId: params.deviceId }),
      });

      if (res.status === 401 || res.status === 403) {
        const errBody = await res.json().catch(() => null);
        if (res.status === 403 && errBody?.error === 'PASSWORD_CHANGE_REQUIRED') {
          params.onPasswordChangeRequired?.();
          return false;
        }
        // Account deactivated, password changed, device mismatch, or refresh token revoked
        await params.onSessionRevoked();
        return false;
      }
      if (!res.ok) return false;

      const data = await res.json().catch(() => null);
      if (!data || !isJwtStructurallyValid(data.token) || !data.refreshToken) {
        return false;
      }
      const profile = mapProfileFromServer(data, params.fallbackWorkerId || '');
      const nextSession: StoredSecureSession = {
        token: data.token,
        refreshToken: data.refreshToken,
        refreshExpiresAt: data.refreshExpiresAt,
        lastOnlineAuthAt: new Date().toISOString(),
        deviceId: params.deviceId,
        mustChangePassword: Boolean(data.mustChangePassword),
        user: profile,
      };
      await params.onSessionUpdated(nextSession);
      return true;
    } catch {
      return false;
    }
  })().finally(() => {
    inFlightServerRefresh = null;
  });
  inFlightServerRefresh = run;
  return run;
}

export function validatePasswordChangeInput(
  currentPassword: string,
  newPassword: string,
  lang: 'en' | 'mr' = 'en'
): { valid: boolean; message?: string } {
  const L = (en: string, mr: string) => pick(lang, en, mr);
  if (!currentPassword || !currentPassword.trim()) {
    return {
      valid: false,
      message: L('Enter your current password.', 'कृपया तुमचा सध्याचा पासवर्ड टाका.'),
    };
  }
  if (!newPassword || newPassword.length < MIN_WORKER_PASSWORD_LENGTH) {
    return {
      valid: false,
      message: L(
        'New password must be at least 8 characters.',
        'नवीन पासवर्ड किमान ८ अक्षरांचा असावा.'
      ),
    };
  }
  if (newPassword === currentPassword) {
    return {
      valid: false,
      message: L(
        'New password must be different from your current password.',
        'नवीन पासवर्ड सध्याच्या पासवर्डपेक्षा वेगळा असावा.'
      ),
    };
  }
  return { valid: true };
}

const AuthContext = createContext<AuthContextType>({
  isAuthenticated: false,
  isLoading: true,
  isOfflineSession: false,
  mustChangePassword: false,
  lastOnlineAuthAt: null,
  rememberedWorkerId: '',
  user: defaultProfiles.ASHA,
  token: null,
  loginWithWorkerId: async () => ({ success: false, message: '' }),
  changePassword: async () => ({ success: false, message: '' }),
  requestPasswordReset: async () => ({ success: false, message: '' }),
  refreshSession: async () => false,
  logout: async () => {},
  setRole: () => {},
  updateProfile: () => {},
  addWorkerByCho: async () => ({ success: false, message: '' }),
  resetWorkerPasswordByCho: async () => ({ success: false, message: '' }),
});

export const AuthProvider = ({ children }: { children: ReactNode }) => {
  const [isAuthenticated, setIsAuthenticated] = useState<boolean>(false);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isOfflineSession, setIsOfflineSession] = useState<boolean>(false);
  const [mustChangePassword, setMustChangePassword] = useState<boolean>(false);
  const [lastOnlineAuthAt, setLastOnlineAuthAt] = useState<string | null>(null);
  const [rememberedWorkerId, setRememberedWorkerId] = useState<string>('');
  const [token, setToken] = useState<string | null>(null);
  const [refreshTokenValue, setRefreshTokenValue] = useState<string | null>(null);
  const [currentUser, setCurrentUser] = useState<UserProfile>(defaultProfiles.ASHA);
  const lastValidatedAtRef = useRef<number>(0);
  const wasConnectedRef = useRef<boolean | null>(null);
  const sessionStateRef = useRef({
    isAuthenticated: false,
    refreshTokenValue: null as string | null,
    token: null as string | null,
    lastOnlineAuthAt: null as string | null,
    mustChangePassword: false,
    currentUser: defaultProfiles.ASHA,
  });
  sessionStateRef.current = {
    isAuthenticated,
    refreshTokenValue,
    token,
    lastOnlineAuthAt,
    mustChangePassword,
    currentUser,
  };

  useEffect(() => {
    setAuthToken(token);
  }, [token]);

  const clearSessionStorage = useCallback(async () => {
    // Logout / token revocation clears ONLY session tokens. Encrypted beneficiary records,
    // pending outbox items, and the offline data encryption key are preserved on device.
    await deleteSecureItem(SECURE_SESSION_KEY);
    await AsyncStorage.multiRemove(LEGACY_KEYS).catch(() => {});
    setAuthToken(null);
    setToken(null);
    setRefreshTokenValue(null);
    setMustChangePassword(false);
    setIsOfflineSession(false);
    setLastOnlineAuthAt(null);
    setCurrentUser(defaultProfiles.ASHA);
    setIsAuthenticated(false);
  }, []);

  const persistSession = useCallback(async (session: StoredSecureSession) => {
    await setSecureItem(SECURE_SESSION_KEY, JSON.stringify(session));
    setAuthToken(session.token);
    setToken(session.token);
    setRefreshTokenValue(session.refreshToken);
    setMustChangePassword(session.mustChangePassword);
    setLastOnlineAuthAt(session.lastOnlineAuthAt);
    if (session.user.phone) {
      setStorageWorkerPhone(session.user.phone);
    }
    setCurrentUser(session.user);
    setIsAuthenticated(true);
  }, []);

  const markPasswordChangeRequired = useCallback(() => {
    setMustChangePassword(true);
    getSecureItem(SECURE_SESSION_KEY)
      .then((raw) => {
        if (!raw) return;
        const parsed: StoredSecureSession = JSON.parse(raw);
        parsed.mustChangePassword = true;
        return setSecureItem(SECURE_SESSION_KEY, JSON.stringify(parsed));
      })
      .catch(() => {});
  }, []);

  const performServerRefresh = useCallback(
    async (rt: string, deviceId: string, existingSession?: StoredSecureSession): Promise<boolean> => {
      return performSilentWorkerRefresh({
        refreshToken: rt,
        deviceId,
        fallbackWorkerId: existingSession?.user?.workerId || '',
        onSessionUpdated: async (nextSession) => {
          setIsOfflineSession(false);
          await persistSession(nextSession);
        },
        onSessionRevoked: clearSessionStorage,
        onPasswordChangeRequired: markPasswordChangeRequired,
      });
    },
    [clearSessionStorage, markPasswordChangeRequired, persistSession]
  );

  // Restore secure session on app start with controlled offline continuity
  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        // Purge any legacy plain AsyncStorage auth tokens from prior app builds
        await AsyncStorage.multiRemove(LEGACY_KEYS).catch(() => {});
        const savedWid = await AsyncStorage.getItem(REMEMBER_WORKER_ID_KEY);
        if (mounted && savedWid) setRememberedWorkerId(savedWid);

        const raw = await getSecureItem(SECURE_SESSION_KEY);
        if (!raw) {
          if (mounted) setIsAuthenticated(false);
          return;
        }
        const session: StoredSecureSession = JSON.parse(raw);
        const deviceId = await getOrCreateDeviceId();

        // Bind session strictly to the registered device
        if (!session?.deviceId || session.deviceId !== deviceId || !isJwtStructurallyValid(session.token)) {
          await clearSessionStorage();
          return;
        }

        // Persist trusted-device session immediately so ASHA works seamlessly offline after first login
        if (mounted) {
          await persistSession(session);
          const net = await NetInfo.fetch().catch(() => null);
          const connected = Boolean(net?.isConnected && net?.isInternetReachable !== false);
          wasConnectedRef.current = connected;

          if (!connected) {
            setIsOfflineSession(true);
          } else {
            setIsOfflineSession(false);
            const refreshExpired =
              session.refreshExpiresAt ? Date.parse(session.refreshExpiresAt) < Date.now() : false;
            const lastOnlineMs = Date.parse(session.lastOnlineAuthAt || '');
            const needsOnlineRevalidation =
              isJwtExpired(session.token) ||
              refreshExpired ||
              !Number.isFinite(lastOnlineMs) ||
              Date.now() - lastOnlineMs > REVALIDATION_COOLDOWN_MS;
            if (needsOnlineRevalidation && session.refreshToken) {
              lastValidatedAtRef.current = Date.now();
              // Revalidates server status (deactivation / password change); only clears if server rejects (401/403).
              performServerRefresh(session.refreshToken, deviceId, session).catch(() => {});
            }
          }
        }
      } catch (err) {
        if (mounted && err instanceof SyntaxError) {
          await clearSessionStorage();
        }
      } finally {
        if (mounted) setIsLoading(false);
      }
    })();

    return () => {
      mounted = false;
    };
  }, [clearSessionStorage, performServerRefresh, persistSession]);

  // Revalidate session cleanly only when transitioning offline -> online (avoids refresh-rotation loops)
  useEffect(() => {
    const unsub = NetInfo.addEventListener((state) => {
      const connected = Boolean(state.isConnected && state.isInternetReachable !== false);
      const prevConnected = wasConnectedRef.current;
      wasConnectedRef.current = connected;

      const s = sessionStateRef.current;
      if (!s.isAuthenticated) return;

      if (!connected) {
        setIsOfflineSession(true);
        return;
      }

      setIsOfflineSession(false);
      const transitionedOnline = prevConnected === false;
      const cooldownPassed = Date.now() - lastValidatedAtRef.current >= REVALIDATION_COOLDOWN_MS;
      if (transitionedOnline && s.refreshTokenValue && cooldownPassed) {
        lastValidatedAtRef.current = Date.now();
        getOrCreateDeviceId()
          .then((did) =>
            performServerRefresh(s.refreshTokenValue!, did, {
              token: s.token || '',
              refreshToken: s.refreshTokenValue!,
              lastOnlineAuthAt: s.lastOnlineAuthAt || new Date().toISOString(),
              deviceId: did,
              mustChangePassword: s.mustChangePassword,
              user: s.currentUser,
            })
          )
          .catch(() => {});
      }
    });
    return () => unsub();
  }, [performServerRefresh]);

  const loginWithWorkerId = async (
    workerId: string,
    password: string,
    rememberId: boolean = true
  ): Promise<{ success: boolean; message: string; mustChangePassword?: boolean }> => {
    const lang = await getStoredLanguage();
    const L = (en: string, mr: string) => pick(lang, en, mr);
    const wid = (workerId || '').trim().toUpperCase();
    if (!wid) {
      return { success: false, message: L('Enter your ASHA Worker ID.', 'कृपया तुमचा आशा कार्यकर्ता आयडी टाका.') };
    }
    if (!password) {
      return { success: false, message: L('Enter your password.', 'कृपया तुमचा पासवर्ड टाका.') };
    }

    try {
      const deviceId = await getOrCreateDeviceId();
      const res = await fetch(`${BACKEND_BASE_URL}/api/auth/worker/login`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'ngrok-skip-browser-warning': '1',
        },
        body: JSON.stringify({ workerId: wid, password, deviceId }),
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok || data.success === false || !isJwtStructurallyValid(data.token)) {
        if (res.status === 423) {
          return {
            success: false,
            message: L(
              'Too many failed attempts. Please wait 15 minutes or contact your supervisor.',
              'अनेक अयशस्वी प्रयत्नांमुळे खाते तात्पुरते बंद केले आहे. कृपया १५ मिनिटे थांबा किंवा पर्यवेक्षकांशी संपर्क साधा.'
            ),
          };
        }
        if (res.status === 403) {
          if (data?.error === 'PASSWORD_CHANGE_REQUIRED') {
            markPasswordChangeRequired();
            return {
              success: false,
              mustChangePassword: true,
              message: L(
                'Temporary password active. Please change your password before continuing.',
                'तात्पुरता पासवर्ड सक्रिय आहे. पुढे जाण्यापूर्वी कृपया पासवर्ड बदला.'
              ),
            };
          }
          return {
            success: false,
            message: L(
              'This account is inactive. Please contact your CHO or supervisor.',
              'हे खाते निष्क्रिय आहे. कृपया आपल्या सीएचओ किंवा पर्यवेक्षकांशी संपर्क साधा.'
            ),
          };
        }
        if (res.status === 429) {
          return {
            success: false,
            message: L(
              'Too many login attempts. Please wait a minute and try again.',
              'अनेक वेळा प्रयत्न केले आहेत. कृपया एक मिनिट थांबून पुन्हा प्रयत्न करा.'
            ),
          };
        }
        if (res.status >= 500) {
          return {
            success: false,
            message: L(
              'Server is temporarily unavailable. Please try again in a moment.',
              'सर्व्हर तात्पुरता उपलब्ध नाही. कृपया थोड्या वेळाने पुन्हा प्रयत्न करा.'
            ),
          };
        }
        return {
          success: false,
          message: L(
            'Invalid Worker ID or password. Please check and try again.',
            'अवैध कार्यकर्ता आयडी किंवा पासवर्ड. कृपया तपासून पुन्हा प्रयत्न करा.'
          ),
        };
      }

      const profile = mapProfileFromServer(data, wid);
      if (rememberId) {
        await AsyncStorage.setItem(REMEMBER_WORKER_ID_KEY, wid);
        setRememberedWorkerId(wid);
      } else {
        await AsyncStorage.removeItem(REMEMBER_WORKER_ID_KEY);
        setRememberedWorkerId('');
      }
      const existingLang = await AsyncStorage.getItem('@asha_selected_language').catch(() => null);
      if (profile.preferredLanguage && existingLang !== 'en' && existingLang !== 'mr') {
        await AsyncStorage.setItem('@asha_selected_language', profile.preferredLanguage).catch(() => {});
      }
      lastValidatedAtRef.current = Date.now();
      wasConnectedRef.current = true;

      const session: StoredSecureSession = {
        token: data.token,
        refreshToken: data.refreshToken || '',
        refreshExpiresAt: data.refreshExpiresAt,
        lastOnlineAuthAt: new Date().toISOString(),
        deviceId,
        mustChangePassword: Boolean(data.mustChangePassword),
        user: profile,
      };
      setIsOfflineSession(false);
      await persistSession(session);

      return {
        success: true,
        mustChangePassword: Boolean(data.mustChangePassword),
        message: L(`Welcome, ${profile.name || profile.roleTitle}.`, `स्वागत आहे, ${profile.name || profile.roleTitle}.`),
      };
    } catch {
      return {
        success: false,
        message: L(
          'Internet connection is required to sign in on this device. Please connect and try again.',
          'या डिव्हाइसवर लॉगिन करण्यासाठी इंटरनेट कनेक्शन आवश्यक आहे. कृपया इंटरनेट तपासा आणि पुन्हा प्रयत्न करा.'
        ),
      };
    }
  };

  const changePassword = async (
    currentPassword: string,
    newPassword: string
  ): Promise<{ success: boolean; message: string }> => {
    const lang = await getStoredLanguage();
    const L = (en: string, mr: string) => pick(lang, en, mr);
    const validation = validatePasswordChangeInput(currentPassword, newPassword, lang);
    if (!validation.valid) {
      return {
        success: false,
        message: validation.message || L('New password must be at least 8 characters.', 'नवीन पासवर्ड किमान ८ अक्षरांचा असावा.'),
      };
    }
    try {
      const deviceId = await getOrCreateDeviceId();
      const res = await fetch(`${BACKEND_BASE_URL}/api/auth/worker/change-password`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'ngrok-skip-browser-warning': '1',
          ...authHeader(),
        },
        body: JSON.stringify({ currentPassword, newPassword, deviceId }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !isJwtStructurallyValid(data.token)) {
        if (res.status === 401) {
          const msgLower = String(data?.message || '').toLowerCase();
          if (data?.error === 'SESSION_REVOKED' || msgLower.includes('revoked') || msgLower.includes('sign in again')) {
            await clearSessionStorage();
            return {
              success: false,
              message: L('Session expired. Please sign in again.', 'सत्र संपले आहे. कृपया पुन्हा साइन इन करा.'),
            };
          }
          return {
            success: false,
            message: L('Current password is incorrect.', 'सध्याचा पासवर्ड चुकीचा आहे.'),
          };
        }
        if (res.status === 400) {
          return {
            success: false,
            message: L(
              'Please choose a new password of at least 8 characters that differs from your current password.',
              'कृपया सध्याच्या पासवर्डपेक्षा वेगळा आणि किमान ८ अक्षरांचा नवीन पासवर्ड निवडा.'
            ),
          };
        }
        return {
          success: false,
          message: L('Could not update password. Please try again.', 'पासवर्ड बदलता आला नाही. कृपया पुन्हा प्रयत्न करा.'),
        };
      }
      const profile = mapProfileFromServer(data, currentUser.workerId || '');
      await persistSession({
        token: data.token,
        refreshToken: data.refreshToken || '',
        refreshExpiresAt: data.refreshExpiresAt,
        lastOnlineAuthAt: new Date().toISOString(),
        deviceId,
        mustChangePassword: false,
        user: profile,
      });
      return {
        success: true,
        message: L('Password updated successfully.', 'पासवर्ड यशस्वीरित्या बदलला आहे.'),
      };
    } catch {
      return {
        success: false,
        message: L('Internet connection is required to change password.', 'पासवर्ड बदलण्यासाठी इंटरनेट आवश्यक आहे.'),
      };
    }
  };

  const requestPasswordReset = async (
    workerId: string,
    reason?: string
  ): Promise<{ success: boolean; message: string }> => {
    const lang = await getStoredLanguage();
    const L = (en: string, mr: string) => pick(lang, en, mr);
    const wid = (workerId || '').trim().toUpperCase();
    if (!wid) {
      return { success: false, message: L('Enter your ASHA Worker ID.', 'कृपया तुमचा कार्यकर्ता आयडी टाका.') };
    }
    try {
      const res = await fetch(`${BACKEND_BASE_URL}/api/auth/worker/forgot-password`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'ngrok-skip-browser-warning': '1',
        },
        body: JSON.stringify({ workerId: wid, reason: reason?.trim() || undefined }),
      });
      if (!res.ok) {
        return {
          success: false,
          message: L(
            'Could not submit reset request right now. Please contact your CHO supervisor.',
            'सध्या पासवर्ड रीसेट विनंती पाठवता आली नाही. कृपया आपल्या सीएचओ पर्यवेक्षकांशी संपर्क साधा.'
          ),
        };
      }
      return {
        success: true,
        message: L(
          'Reset request submitted. Ask your CHO or supervisor for a temporary password.',
          'पासवर्ड रीसेट विनंती नोंदवली आहे. तात्पुरत्या पासवर्डसाठी आपल्या सीएचओ किंवा पर्यवेक्षकांशी संपर्क साधा.'
        ),
      };
    } catch {
      return {
        success: false,
        message: L(
          'Internet is unavailable. Please contact your CHO or supervisor directly to reset your password.',
          'इंटरनेट उपलब्ध नाही. पासवर्ड रीसेट करण्यासाठी कृपया थेट आपल्या सीएचओ किंवा पर्यवेक्षकांशी संपर्क साधा.'
        ),
      };
    }
  };

  const refreshSession = useCallback(async (): Promise<boolean> => {
    let effectiveRt = refreshTokenValue;
    let storedSession: StoredSecureSession | undefined;
    if (!effectiveRt) {
      try {
        const raw = await getSecureItem(SECURE_SESSION_KEY);
        if (raw) {
          storedSession = JSON.parse(raw) as StoredSecureSession;
          effectiveRt = storedSession.refreshToken || null;
        }
      } catch {}
    }
    if (!effectiveRt) return false;
    const did = storedSession?.deviceId || (await getOrCreateDeviceId());
    return performServerRefresh(effectiveRt, did, storedSession || {
      token: token || '',
      refreshToken: effectiveRt,
      lastOnlineAuthAt: lastOnlineAuthAt || new Date().toISOString(),
      deviceId: did,
      mustChangePassword,
      user: currentUser,
    });
  }, [refreshTokenValue, performServerRefresh, token, lastOnlineAuthAt, mustChangePassword, currentUser]);

  useEffect(() => {
    registerAuthSessionHandlers({
      refreshAccessToken: refreshSession,
      onPasswordChangeRequired: markPasswordChangeRequired,
      onSessionExpired: () => {
        clearSessionStorage().catch(() => {});
      },
    });
    return () => {
      registerAuthSessionHandlers(null);
    };
  }, [refreshSession, markPasswordChangeRequired, clearSessionStorage]);

  const addWorkerByCho = async (worker: {
    name: string;
    phone: string;
    role: 'ASHA' | 'ANM';
    village: string;
    workerId?: string;
    subcenter?: string;
    preferredLanguage?: 'en' | 'mr';
  }): Promise<{ success: boolean; message: string; workerId?: string; initialPassword?: string }> => {
    const lang = await getStoredLanguage();
    const L = (en: string, mr: string) => pick(lang, en, mr);
    const cleanDigits = worker.phone.replace(/[^0-9]/g, '').slice(-10);
    if (!cleanDigits || cleanDigits.length < 10) {
      return { success: false, message: L('Please enter a valid 10-digit mobile number.', 'कृपया वैध १० अंकी मोबाईल नंबर टाका.') };
    }
    if (!worker.name.trim()) {
      return { success: false, message: L("Please enter the worker's name.", 'कृपया कार्यकर्त्याचे नाव टाका.') };
    }

    const prefLang: 'en' | 'mr' = worker.preferredLanguage === 'mr' ? 'mr' : 'en';
    try {
      const res = await fetch(`${BACKEND_BASE_URL}/api/asha/register`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'ngrok-skip-browser-warning': '1',
          ...authHeader(),
        },
        body: JSON.stringify({
          phone: cleanDigits,
          name: worker.name.trim(),
          villageName: worker.village.trim(),
          blockName: currentUser.blockName || undefined,
          districtName: currentUser.districtName || undefined,
          anmPhone: currentUser.phone,
          preferredLanguage: prefLang,
          role: worker.role === 'ANM' ? 'ANM' : 'ASHA',
          workerId: worker.workerId?.trim().toUpperCase() || undefined,
        }),
      });
      if (!res.ok) {
        return {
          success: false,
          message: L(
            res.status === 409 ? 'This phone number or Worker ID is already registered.' : 'Could not register worker on server.',
            res.status === 409 ? 'हा मोबाईल नंबर किंवा कार्यकर्ता आयडी आधीच नोंदणीकृत आहे.' : 'सर्व्हरवर कार्यकर्त्याची नोंदणी होऊ शकली नाही.'
          ),
        };
      }
      const created = await res.json();
      const wid = created.workerId || `${worker.role}-${cleanDigits.slice(-4)}`;
      const tempPwd = created.initialPassword;
      return {
        success: true,
        workerId: wid,
        initialPassword: tempPwd,
        message: tempPwd
          ? L(
              `Worker ${created.name} registered. ID: ${wid} • Temp password: ${tempPwd}`,
              `कार्यकर्ता ${created.name} नोंदणीकृत. आयडी: ${wid} • तात्पुरता पासवर्ड: ${tempPwd}`
            )
          : L(`Worker ${created.name} registered with ID ${wid}.`, `कार्यकर्ता ${created.name} आयडी ${wid} सह नोंदणीकृत.`),
      };
    } catch {
      return {
        success: false,
        message: L('Internet connection is required to provision a new Worker ID.', 'नवीन कार्यकर्ता आयडी तयार करण्यासाठी इंटरनेट आवश्यक आहे.'),
      };
    }
  };

  const resetWorkerPasswordByCho = async (
    workerId: string,
    temporaryPassword?: string
  ): Promise<{ success: boolean; message: string; temporaryPassword?: string }> => {
    const lang = await getStoredLanguage();
    const L = (en: string, mr: string) => pick(lang, en, mr);
    try {
      const res = await fetch(`${BACKEND_BASE_URL}/api/asha/workers/${encodeURIComponent(workerId)}/reset-password`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'ngrok-skip-browser-warning': '1',
          ...authHeader(),
        },
        body: JSON.stringify({ temporaryPassword: temporaryPassword || undefined }),
      });
      if (!res.ok) {
        return {
          success: false,
          message: L('Could not reset password.', 'पासवर्ड रीसेट करता आला नाही.'),
        };
      }
      const data = await res.json();
      return {
        success: true,
        temporaryPassword: data.temporaryPassword,
        message: L(
          `Temporary password for ${data.workerId}: ${data.temporaryPassword}`,
          `${data.workerId} साठी तात्पुरता पासवर्ड: ${data.temporaryPassword}`
        ),
      };
    } catch {
      return {
        success: false,
        message: L('Internet connection is required.', 'इंटरनेट कनेक्शन आवश्यक आहे.'),
      };
    }
  };

  const logout = async (): Promise<void> => {
    const rt = refreshTokenValue;
    const deviceId = await getOrCreateDeviceId().catch(() => undefined);
    if (rt || token) {
      fetch(`${BACKEND_BASE_URL}/api/auth/worker/logout`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'ngrok-skip-browser-warning': '1', ...authHeader() },
        body: JSON.stringify({ ...(rt ? { refreshToken: rt } : {}), ...(deviceId ? { deviceId } : {}) }),
      }).catch(() => {});
    }
    await clearSessionStorage();
  };

  const setRole = (newRole: UserRole) => {
    console.warn(`Role change to ${newRole} rejected: Official cadre is locked to ${currentUser.role}.`);
  };

  const updateProfile = (updates: Partial<UserProfile>) => {
    setCurrentUser((prev) => {
      const safeUpdates = { ...updates };
      delete (safeUpdates as any).role;
      const updated = { ...prev, ...safeUpdates };
      getSecureItem(SECURE_SESSION_KEY)
        .then((raw) => {
          if (!raw) return;
          const parsed: StoredSecureSession = JSON.parse(raw);
          parsed.user = updated;
          return setSecureItem(SECURE_SESSION_KEY, JSON.stringify(parsed));
        })
        .catch(() => {});
      return updated;
    });
  };

  return (
    <AuthContext.Provider
      value={{
        isAuthenticated,
        isLoading,
        isOfflineSession,
        mustChangePassword,
        lastOnlineAuthAt,
        rememberedWorkerId,
        user: currentUser,
        token,
        loginWithWorkerId,
        changePassword,
        requestPasswordReset,
        refreshSession,
        logout,
        setRole,
        updateProfile,
        addWorkerByCho,
        resetWorkerPasswordByCho,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => useContext(AuthContext);
