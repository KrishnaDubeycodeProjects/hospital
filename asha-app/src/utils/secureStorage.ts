/**
 * Platform-secure storage wrapper for authentication tokens and trusted-device session records.
 *
 * - Native Android/iOS: uses `expo-secure-store` (Android Keystore / iOS Keychain) — never AsyncStorage.
 * - Web: uses sessionStorage (non-persistent across browser closes) with an in-memory fallback.
 * - Never stores plaintext passwords.
 */
import { Platform } from 'react-native';

const memoryStore = new Map<string, string>();

function getSecureStore(): typeof import('expo-secure-store') | null {
  if (Platform.OS === 'web') return null;
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    return require('expo-secure-store');
  } catch {
    return null;
  }
}

export async function setSecureItem(key: string, value: string): Promise<void> {
  const ss = getSecureStore();
  if (ss) {
    await ss.setItemAsync(key, value, {
      keychainAccessible: ss.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
    });
    return;
  }
  if (Platform.OS === 'web' && typeof window !== 'undefined' && window.sessionStorage) {
    try {
      window.sessionStorage.setItem(key, value);
      return;
    } catch {}
  }
  memoryStore.set(key, value);
}

export async function getSecureItem(key: string): Promise<string | null> {
  const ss = getSecureStore();
  if (ss) {
    try {
      return await ss.getItemAsync(key);
    } catch {
      return null;
    }
  }
  if (Platform.OS === 'web' && typeof window !== 'undefined' && window.sessionStorage) {
    try {
      return window.sessionStorage.getItem(key);
    } catch {
      return null;
    }
  }
  return memoryStore.get(key) ?? null;
}

export async function deleteSecureItem(key: string): Promise<void> {
  const ss = getSecureStore();
  if (ss) {
    try {
      await ss.deleteItemAsync(key);
    } catch {}
    return;
  }
  if (Platform.OS === 'web' && typeof window !== 'undefined' && window.sessionStorage) {
    try {
      window.sessionStorage.removeItem(key);
    } catch {}
  }
  memoryStore.delete(key);
}
