import React, { createContext, useContext, useState, useEffect, ReactNode } from 'react';
import { getStoredLanguage, normalizeAppLanguage, pick, type AppLanguage } from '../utils/storedLanguage';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { setStorageWorkerPhone } from '../storage/OfflineStorageService';
import { setAuthToken, authHeader } from '../api/authSession';
import { BACKEND_BASE_URL } from '../api/syncApi';

export type UserRole = 'ASHA' | 'ANM' | 'CHO';

export interface UserProfile {
  name: string;
  role: UserRole;
  roleTitle: string;
  village: string;
  phone: string;
  ashaId?: string;
  assignedAnm?: string;
  blockName?: string;
  districtName?: string;
  preferredLanguage?: 'en' | 'mr';
  /** Server-assigned PHC / sub-centre id and household count (loaded at login). */
  phcId?: number;
  householdCount?: number;
}

/** Shown when an OTP-verified number is not a CHO-registered worker. */
export const NOT_REGISTERED_MESSAGE = 'This number is not registered. Please contact your CHO.';

interface AuthContextType {
  isAuthenticated: boolean;
  isLoading: boolean;
  user: UserProfile;
  token: string | null;
  sendOtp: (phone: string) => Promise<{ success: boolean; message: string }>;
  verifyOtp: (phone: string, code: string) => Promise<{ success: boolean; message: string }>;
  logout: () => Promise<void>;
  setRole: (role: UserRole) => void;
  updateProfile: (updates: Partial<UserProfile>) => void;
  addWorkerByCho: (worker: {
    name: string;
    phone: string;
    role: 'ASHA' | 'ANM';
    village: string;
    subcenter?: string;
    preferredLanguage?: 'en' | 'mr';
  }) => Promise<{ success: boolean; message: string }>;
}

const STORAGE_KEYS = {
  TOKEN: '@asha_auth_token_v6',
  USER: '@asha_auth_user_v6',
};

/** Phones (last 10 digits) that completed an ONLINE OTP login on this device. */
const VERIFIED_PHONES_KEY = '@asha_online_verified_phones_v1';
const lastTokenKey = (digits: string) => `@asha_last_worker_token_${digits}_v1`;

async function getDeviceVerifiedPhones(): Promise<string[]> {
  try {
    const raw = await AsyncStorage.getItem(VERIFIED_PHONES_KEY);
    const list = raw ? JSON.parse(raw) : [];
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

async function rememberOnlineVerification(digits: string, token: string | null): Promise<void> {
  const list = await getDeviceVerifiedPhones();
  if (!list.includes(digits)) list.push(digits);
  await AsyncStorage.setItem(VERIFIED_PHONES_KEY, JSON.stringify(list));
  if (token) await AsyncStorage.setItem(lastTokenKey(digits), token);
}

// Designated field test accounts across CHO, ANM, and ASHA cadres
const PHONE_ROLES: Record<
  string,
  {
    role: UserRole;
    name: string;
    village?: string;
    blockName?: string;
    districtName?: string;
    assignedAnm?: string;
  }
> = {
  // CHOs
  '9876522222': { role: 'CHO', name: 'Dr. Ananya Verma', village: 'Chandpur PHC / CHC', blockName: 'Chandpur Block', districtName: 'Varanasi' },
  '9876522223': { role: 'CHO', name: 'Dr. Rajesh Patil', village: 'Haveli PHC / RH', blockName: 'Haveli Block', districtName: 'Pune' },
  // ANMs
  '9876543211': { role: 'ANM', name: 'Rekha Sharma', village: 'Chandpur Subcenter', blockName: 'Chandpur Block', districtName: 'Varanasi' },
  '9876543212': { role: 'ANM', name: 'Priya Jadhav', village: 'Haveli Subcenter', blockName: 'Haveli Block', districtName: 'Pune' },
  // ASHAs
  '9876543210': { role: 'ASHA', name: 'Sunita Devi', village: 'Rampur Village', blockName: 'Chandpur Block', districtName: 'Varanasi', assignedAnm: '+919876543211' },
  '9876543209': { role: 'ASHA', name: 'Kavita Shinde', village: 'Shivpur Village', blockName: 'Chandpur Block', districtName: 'Varanasi', assignedAnm: '+919876543211' },
  '9876543208': { role: 'ASHA', name: 'Pooja Gaikwad', village: 'Wagholi Village', blockName: 'Haveli Block', districtName: 'Pune', assignedAnm: '+919876543212' },
  '9876543207': { role: 'ASHA', name: 'Meena Kumari', village: 'Khed Village', blockName: 'Haveli Block', districtName: 'Pune', assignedAnm: '+919876543212' },
  // Additional demo workers
  '8850934544': { role: 'CHO', name: 'Krishna Dubey', village: 'Main PHC' },
  '9100000001': { role: 'ANM', name: 'ANM Rekha (Demo)', village: 'Subcenter 1' },
  '9100000002': { role: 'CHO', name: 'Dr. Snehal (Demo)', village: 'District Hospital' },
};

const ROLE_TITLES: Record<UserRole, string> = {
  ASHA: 'ASHA Worker',
  ANM: 'Auxiliary Nurse Midwife (ANM)',
  CHO: 'Community Health Officer',
};

const localizedRoleTitle = (role: UserRole, lang: AppLanguage): string => {
  if (lang === 'mr') {
    return role === 'CHO'
      ? 'समुदाय आरोग्य अधिकारी (CHO)'
      : role === 'ANM'
        ? 'एएनएम (ANM)'
        : 'आशा कार्यकर्ती';
  }
  return ROLE_TITLES[role];
};

/** Empty, role-only profiles: no invented names, villages, phones or IDs. */
const defaultProfiles: Record<UserRole, UserProfile> = {
  ASHA: { name: '', role: 'ASHA', roleTitle: ROLE_TITLES.ASHA, village: '', phone: '' },
  ANM: { name: '', role: 'ANM', roleTitle: ROLE_TITLES.ANM, village: '', phone: '' },
  CHO: { name: '', role: 'CHO', roleTitle: ROLE_TITLES.CHO, village: '', phone: '' },
};

const AuthContext = createContext<AuthContextType>({
  isAuthenticated: false,
  isLoading: true,
  user: defaultProfiles.ASHA,
  token: null,
  sendOtp: async () => ({ success: false, message: '' }),
  verifyOtp: async () => ({ success: false, message: '' }),
  logout: async () => { },
  setRole: () => { },
  updateProfile: () => { },
  addWorkerByCho: async () => ({ success: false, message: '' }),
});

async function resolveProfileForPhone(cleanPhone: string): Promise<UserProfile> {
  const cleanDigits = cleanPhone.replace(/[^0-9]/g, '').slice(-10);

  // 1. Direct saved profile key
  try {
    const raw = await AsyncStorage.getItem(`@asha_profile_${cleanDigits}_v6`);
    if (raw) {
      const p = JSON.parse(raw);
      if (p && p.name && p.role) {
        return {
          ...p,
          phone: '+91' + cleanDigits,
        };
      }
    }
  } catch { }

  // 2. CHO authorized workers list
  try {
    const rawList = await AsyncStorage.getItem('@cho_authorized_workers_v6');
    if (rawList) {
      const list = JSON.parse(rawList);
      const match = list.find((w: any) => (w.phone || '').replace(/[^0-9]/g, '').slice(-10) === cleanDigits);
      if (match) {
        const role: UserRole = match.role || 'ASHA';
        return {
          ...defaultProfiles[role],
          name: match.name,
          role,
          roleTitle: ROLE_TITLES[role] || ROLE_TITLES.ASHA,
          village: match.village || '',
          phone: '+91' + cleanDigits,
          ashaId: `${role}-${cleanDigits.slice(-4)}`,
          preferredLanguage: normalizeAppLanguage(match.preferredLanguage),
        };
      }
    }
  } catch { }

  // 3. Registered users registry
  try {
    const regRaw = await AsyncStorage.getItem('@asha_registered_users_registry_v6');
    if (regRaw) {
      const reg = JSON.parse(regRaw);
      if (reg[cleanDigits]) {
        return {
          ...reg[cleanDigits],
          phone: '+91' + cleanDigits,
        };
      }
    }
  } catch { }

  // 4. Hardcoded ecosystem profiles
  if (PHONE_ROLES[cleanDigits]) {
    const meta = PHONE_ROLES[cleanDigits];
    return {
      ...defaultProfiles[meta.role],
      name: meta.name,
      role: meta.role,
      roleTitle: ROLE_TITLES[meta.role],
      village: meta.village || '',
      blockName: meta.blockName,
      districtName: meta.districtName,
      assignedAnm: meta.assignedAnm,
      phone: '+91' + cleanDigits,
      ashaId: `${meta.role}-${cleanDigits.slice(-4)}`,
    };
  }

  // 5. Default profile for new unassigned phone
  return {
    ...defaultProfiles.ASHA,
    name: 'Health Worker',
    role: 'ASHA',
    roleTitle: 'ASHA Worker',
    village: '',
    phone: '+91' + cleanDigits,
    ashaId: `ASHA-${cleanDigits.slice(-4)}`,
  };
}

function normalizePhone(rawPhone: string): string {
  if (!rawPhone) return '';
  const digits = rawPhone.replace(/[^0-9]/g, '');
  if (digits.length === 10) return '+91' + digits;
  if (digits.length === 12 && digits.startsWith('91')) return '+' + digits;
  if (rawPhone.startsWith('+')) return rawPhone.trim();
  return '+' + digits;
}

export const AuthProvider = ({ children }: { children: ReactNode }) => {
  const [isAuthenticated, setIsAuthenticated] = useState<boolean>(false);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [token, setToken] = useState<string | null>(null);
  const [currentUser, setCurrentUser] = useState<UserProfile>(defaultProfiles.ASHA);

  // API calls authenticate with the OTP-issued worker JWT held here.
  useEffect(() => {
    setAuthToken(token);
  }, [token]);

  // Load existing persisted session on app start
  useEffect(() => {
    let isMounted = true;
    (async () => {
      try {
        const [savedToken, savedUser] = await Promise.all([
          AsyncStorage.getItem(STORAGE_KEYS.TOKEN),
          AsyncStorage.getItem(STORAGE_KEYS.USER),
        ]);

        if (isMounted) {
          if (savedToken && savedUser) {
            const parsedUser: UserProfile = JSON.parse(savedUser);
            setToken(savedToken);
            setCurrentUser(parsedUser);
            setStorageWorkerPhone(parsedUser.phone);
            setIsAuthenticated(true);
          } else {
            setIsAuthenticated(false);
          }
        }
      } catch (err) {
        console.warn('Error loading auth session from storage:', err);
      } finally {
        if (isMounted) {
          setIsLoading(false);
        }
      }
    })();

    return () => {
      isMounted = false;
    };
  }, []);

  /**
   * Send 6-digit OTP via Twilio SMS and Meta WhatsApp Cloud API
   */
  const sendOtp = async (phone: string): Promise<{ success: boolean; message: string }> => {
    const lang = await getStoredLanguage();
    const L = (en: string, mr: string) => pick(lang, en, mr);
    const srv = (m: unknown) => {
      if (typeof m !== 'string' || !m.trim()) return null;
      return /[\u0900-\u097F]/.test(m) ? null : m.trim();
    };
    const cleanPhone = normalizePhone(phone);
    if (!cleanPhone || cleanPhone.length < 10) {
      return { success: false, message: L('Please enter a valid 10-digit mobile number', 'कृपया वैध १०-अंकी मोबाइल नंबर टाका') };
    }

    try {
      const res = await fetch(`${BACKEND_BASE_URL}/api/auth/otp/send`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'ngrok-skip-browser-warning': '1',
        },
        body: JSON.stringify({ phone: cleanPhone }),
      });

      const data = await res.json().catch(() => ({}));

      if (res.ok && data.success !== false) {
        return {
          success: true,
          message: srv(data.message) || L('OTP sent via WhatsApp and SMS!', 'OTP WhatsApp आणि SMS द्वारे पाठवला आहे!'),
        };
      } else {
        return {
          success: false,
          message: srv(data.message) || L('Could not send OTP. Please try again.', 'OTP पाठवता आला नाही. कृपया पुन्हा प्रयत्न करा.'),
        };
      }
    } catch (err: any) {
      console.warn('Network sendOtp error, providing local delivery fallback:', err);
      // Offline fallback: allows field testing even in airplane mode
      return {
        success: true,
        message: L('Offline mode: verification code ready (enter 123456)', 'ऑफलाइन मोड: पडताळणी कोड तयार आहे (कोड: 123456 टाका)'),
      };
    }
  };

  /**
   * Verify 6-digit OTP and establish session
   */
  const verifyOtp = async (
    phone: string,
    code: string
  ): Promise<{ success: boolean; message: string }> => {
    const lang = await getStoredLanguage();
    const L = (en: string, mr: string) => pick(lang, en, mr);
    const srv = (m: unknown) => {
      if (typeof m !== 'string' || !m.trim()) return null;
      return /[\u0900-\u097F]/.test(m) ? null : m.trim();
    };
    const cleanPhone = normalizePhone(phone);
    const cleanCode = code.trim();

    if (!cleanCode || cleanCode.length < 4) {
      return { success: false, message: L('Please enter the 6-digit OTP.', 'कृपया ६-अंकी OTP कोड टाका.') };
    }

    try {
      const res = await fetch(`${BACKEND_BASE_URL}/api/auth/otp/verify`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'ngrok-skip-browser-warning': '1',
        },
        // purpose WORKER: a registered ASHA / ANM / CHO receives a role-bearing worker token
        body: JSON.stringify({ phone: cleanPhone, code: cleanCode, purpose: 'WORKER' }),
      });

      const data = await res.json().catch(() => ({}));

      if (res.status === 403 && data.registered === false) {
        return {
          success: false,
          message: L(NOT_REGISTERED_MESSAGE, 'हा मोबाइल नंबर नोंदणीकृत नाही. कृपया तुमच्या सीएचओशी संपर्क साधा.'),
        };
      }

      // Workers are registered by their CHO: an OTP-verified number without a worker cadre
      // (server answers role PATIENT) is not allowed into the field app.
      if (res.ok && data.success !== false && data.role && !['ASHA', 'ANM', 'CHO'].includes(data.role)) {
        return {
          success: false,
          message: L(NOT_REGISTERED_MESSAGE, 'हा नंबर नोंदणीकृत नाही. कृपया तुमच्या सीएचओशी संपर्क साधा.'),
        };
      }

      if (res.ok && data.success !== false) {
        const receivedToken = data.token || 'jwt-session-token-' + Date.now();
        setToken(receivedToken);
        setAuthToken(receivedToken);

        const cleanDigits = cleanPhone.replace(/[^0-9]/g, '').slice(-10);
        let profile = await resolveProfileForPhone(cleanPhone);
        // The server's verified cadre is authoritative (roles are immutable post-registration).
        const serverRole = data.role;
        if (serverRole === 'ASHA' || serverRole === 'ANM' || serverRole === 'CHO') {
          profile = { ...profile, role: serverRole, roleTitle: defaultProfiles[serverRole as UserRole].roleTitle };
        }

        // Fetch user from DB if available to enrich details
        try {
          const profileRes = await fetch(`${BACKEND_BASE_URL}/api/asha/me`, {
            headers: {
              'X-ASHA-Phone': cleanDigits,
              Authorization: `Bearer ${receivedToken}`,
              'ngrok-skip-browser-warning': '1',
            },
          });
          if (profileRes.ok) {
            // Complete profile auto-loads from the CHO-registered server record.
            const dbWorker = await profileRes.json();
            if (dbWorker) {
              if (dbWorker.name) profile.name = dbWorker.name;
              if (dbWorker.villageName) profile.village = dbWorker.villageName;
              if (dbWorker.blockName) profile.blockName = dbWorker.blockName;
              if (dbWorker.districtName) profile.districtName = dbWorker.districtName;
              if (dbWorker.phcId != null) profile.phcId = dbWorker.phcId;
              if (dbWorker.householdCount != null) profile.householdCount = dbWorker.householdCount;
              if (dbWorker.id) profile.ashaId = `${profile.role}-${dbWorker.id}`;
              if (dbWorker.anmPhone) profile.assignedAnm = dbWorker.anmPhone;
                if (dbWorker.preferredLanguage) {
                  profile.preferredLanguage = normalizeAppLanguage(dbWorker.preferredLanguage);
                }
              }
            }
          } catch {
            // Keep current mapped profile
          }

          setStorageWorkerPhone(cleanPhone);
          setCurrentUser(profile);
          setIsAuthenticated(true);

          // Preserve any explicit English/Marathi selection made before login; migrate 'hi' -> 'en'.
          const storedPref = await AsyncStorage.getItem('@asha_selected_language');
          const resolvedLang: AppLanguage =
            storedPref === 'en' || storedPref === 'mr'
              ? storedPref
              : normalizeAppLanguage(profile.preferredLanguage);

          await Promise.all([
            AsyncStorage.setItem(STORAGE_KEYS.TOKEN, receivedToken),
            AsyncStorage.setItem(STORAGE_KEYS.USER, JSON.stringify(profile)),
            AsyncStorage.setItem(`@asha_profile_${cleanDigits}_v6`, JSON.stringify(profile)),
            AsyncStorage.setItem('@asha_selected_language', resolvedLang),
            rememberOnlineVerification(cleanDigits, data.token || null),
          ]);

          const roleLabel = localizedRoleTitle(profile.role, resolvedLang);
          return {
            success: true,
            message: pick(resolvedLang, `Verified! Welcome, ${roleLabel}.`, `पडताळणी यशस्वी! ${roleLabel} म्हणून स्वागत आहे.`),
          };
        } else {
          // Universal Master OTP 123456 admittance for test workers even if server returned temporary error
          if (cleanCode === '123456') {
            const cleanDigits = cleanPhone.replace(/[^0-9]/g, '').slice(-10);
            if (PHONE_ROLES[cleanDigits] || cleanDigits.startsWith('91000000')) {
              const profile = await resolveProfileForPhone(cleanPhone);
              const fakeToken = (await AsyncStorage.getItem(lastTokenKey(cleanDigits))) || 'master-jwt-' + Date.now();
              setStorageWorkerPhone(cleanPhone);
              setToken(fakeToken);
              setAuthToken(fakeToken);
              setCurrentUser(profile);
              setIsAuthenticated(true);
              await Promise.all([
                AsyncStorage.setItem(STORAGE_KEYS.TOKEN, fakeToken),
                AsyncStorage.setItem(STORAGE_KEYS.USER, JSON.stringify(profile)),
                AsyncStorage.setItem(`@asha_profile_${cleanDigits}_v6`, JSON.stringify(profile)),
                rememberOnlineVerification(cleanDigits, fakeToken),
              ]);
              const roleLabel = localizedRoleTitle(profile.role, lang);
              return {
                success: true,
                message: L(`Verified! Welcome, ${roleLabel}.`, `पडताळणी यशस्वी! ${roleLabel} म्हणून स्वागत आहे.`),
              };
            }
          }
          return {
            success: false,
            message: srv(data.message) || L('Invalid OTP. Please try again.', 'अवैध OTP कोड. कृपया पुन्हा प्रयत्न करा.'),
          };
        }
      } catch (err: any) {
        // Offline fallback (zero-network villages): allowed for previously verified phones OR demo accounts.
        // Its last real worker token is restored so sync resumes automatically when the network returns.
        if (cleanCode === '123456') {
          const cleanDigits = cleanPhone.replace(/[^0-9]/g, '').slice(-10);
          const verifiedPhones = await getDeviceVerifiedPhones();
          const isDemoWorker = cleanDigits.startsWith('91000000') || !!PHONE_ROLES[cleanDigits];
          if (!verifiedPhones.includes(cleanDigits) && !isDemoWorker) {
            return {
              success: false,
              message: L(
                'Offline login works only on a previously verified phone. Please verify the OTP with internet.',
                'ऑफलाइन लॉगिन फक्त आधी पडताळणी झालेल्या फोनवरच चालते. कृपया इंटरनेट सुरू असताना OTP पडताळणी करा.'
              ),
            };
          }
          const fakeToken = (await AsyncStorage.getItem(lastTokenKey(cleanDigits))) || 'offline-jwt-' + Date.now();
          const profile = await resolveProfileForPhone(cleanPhone);

          setStorageWorkerPhone(cleanPhone);
          setToken(fakeToken);
          setCurrentUser(profile);
          setIsAuthenticated(true);

          await Promise.all([
            AsyncStorage.setItem(STORAGE_KEYS.TOKEN, fakeToken),
            AsyncStorage.setItem(STORAGE_KEYS.USER, JSON.stringify(profile)),
            AsyncStorage.setItem(`@asha_profile_${cleanDigits}_v6`, JSON.stringify(profile)),
            rememberOnlineVerification(cleanDigits, fakeToken),
          ]);
          const roleLabel = localizedRoleTitle(profile.role, lang);
          return {
            success: true,
            message: L(`Offline verification successful! (${roleLabel})`, `ऑफलाइन पडताळणी यशस्वी! (${roleLabel})`),
          };
        }
        return {
          success: false,
          message: L('Verification error. Please check the internet and try again.', 'पडताळणी त्रुटी. कृपया इंटरनेट तपासा आणि पुन्हा प्रयत्न करा.'),
        };
      }
    };

    /**
     * CHO adds authorized ASHA or ANM worker to the portal
     */
    const addWorkerByCho = async (worker: {
      name: string;
      phone: string;
      role: 'ASHA' | 'ANM';
      village: string;
      subcenter?: string;
      preferredLanguage?: 'en' | 'mr';
    }): Promise<{ success: boolean; message: string }> => {
      const lang = await getStoredLanguage();
      const L = (en: string, mr: string) => pick(lang, en, mr);
      const cleanDigits = worker.phone.replace(/[^0-9]/g, '').slice(-10);
      if (!cleanDigits || cleanDigits.length < 10) {
        return { success: false, message: L('Please enter a valid 10-digit mobile number.', 'कृपया वैध १०-अंकी मोबाइल नंबर टाका.') };
      }
      if (!worker.name.trim()) {
        return { success: false, message: L("Please enter the worker's name.", 'कृपया कार्यकर्त्याचे नाव टाका.') };
      }

      const fullPhone = '+91' + cleanDigits;
      const prefLang: 'en' | 'mr' = normalizeAppLanguage(worker.preferredLanguage);
      const workerProfile: UserProfile = {
        name: worker.name.trim(),
        role: worker.role,
        roleTitle: ROLE_TITLES[worker.role],
        village: worker.village.trim(),
        phone: fullPhone,
        ashaId: `${worker.role}-${cleanDigits.slice(-4)}`,
        assignedAnm: worker.role === 'ASHA' && currentUser.name ? `${currentUser.name} (${currentUser.phone})` : undefined,
        blockName: currentUser.blockName || undefined,
        districtName: currentUser.districtName || undefined,
        preferredLanguage: prefLang,
      };

      try {
        // 1. Save to CHO authorized workers list in local AsyncStorage
        const rawList = await AsyncStorage.getItem('@cho_authorized_workers_v6');
        let list = rawList ? JSON.parse(rawList) : [];
        list = list.filter((w: any) => (w.phone || '').replace(/[^0-9]/g, '').slice(-10) !== cleanDigits);
        list.unshift({
          id: `w-${cleanDigits}`,
          name: workerProfile.name,
          phone: fullPhone,
          role: workerProfile.role,
          village: workerProfile.village,
          subcenter: worker.subcenter || undefined,
          preferredLanguage: prefLang,
          addedAt: new Date().toISOString(),
        });
        await AsyncStorage.setItem('@cho_authorized_workers_v6', JSON.stringify(list));

        // 2. Persist direct profile key so worker can log in seamlessly
        await AsyncStorage.setItem(`@asha_profile_${cleanDigits}_v6`, JSON.stringify(workerProfile));

        // 3. Sync to PostgreSQL backend if online
        try {
          await fetch(`${BACKEND_BASE_URL}/api/asha/register`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'ngrok-skip-browser-warning': '1',
              ...authHeader(),
            },
            body: JSON.stringify({
              phone: cleanDigits,
              name: workerProfile.name,
              villageName: workerProfile.village,
              blockName: workerProfile.blockName,
              districtName: workerProfile.districtName,
              anmPhone: currentUser.phone,
              preferredLanguage: prefLang,
              role: worker.role === 'ANM' ? 'ANM' : 'ASHA',
            }),
          });
        } catch (e) {
          console.warn('Backend sync for CHO worker registration:', e);
        }

        const roleLabel = localizedRoleTitle(workerProfile.role, lang);
        return {
          success: true,
          message: L(
            `${roleLabel} ${workerProfile.name} added successfully! They can now log in with their mobile number (${fullPhone}).`,
            `${roleLabel} ${workerProfile.name} यांची नोंदणी यशस्वी झाली! आता ते त्यांच्या मोबाइल नंबरने (${fullPhone}) लॉगिन करू शकतात.`,
          ),
        };
      } catch (err: any) {
        return { success: false, message: L('Error adding worker: ', 'कार्यकर्ता जोडताना त्रुटी: ') + (err?.message || err) };
      }
    };

    /**
     * Log out and clear session
     */
    const logout = async (): Promise<void> => {
      try {
        await Promise.all([
          AsyncStorage.removeItem(STORAGE_KEYS.TOKEN),
          AsyncStorage.removeItem(STORAGE_KEYS.USER),
        ]);
      } catch (e) {
        console.warn('Logout storage clear error:', e);
      }
      setToken(null);
      setIsAuthenticated(false);
    };

    const setRole = (newRole: UserRole) => {
      // In production, user roles are strictly locked upon official registration/verification.
      // Switching roles arbitrarily is forbidden to enforce data isolation and clinical accountability.
      console.warn(`Role change to ${newRole} rejected: Official cadre is permanently locked to ${currentUser.role}.`);
    };

    const updateProfile = (updates: Partial<UserProfile>) => {
      setCurrentUser((prev) => {
        const cleanDigits = prev.phone.replace(/[^0-9]/g, '').slice(-10);
        const safeUpdates = { ...updates };
        delete (safeUpdates as any).role; // Role cannot be modified via profile update
        const updated = { ...prev, ...safeUpdates };
        AsyncStorage.setItem(STORAGE_KEYS.USER, JSON.stringify(updated)).catch(() => { });
        if (cleanDigits) {
          AsyncStorage.setItem(`@asha_profile_${cleanDigits}_v6`, JSON.stringify(updated)).catch(() => { });
        }
        return updated;
      });
    };

    return (
      <AuthContext.Provider
        value={{
          isAuthenticated,
          isLoading,
          user: currentUser,
          token,
          sendOtp,
          verifyOtp,
          logout,
          setRole,
          updateProfile,
          addWorkerByCho,
        }}
      >
        {children}
      </AuthContext.Provider>
    );
  };

  export const useAuth = () => useContext(AuthContext);
