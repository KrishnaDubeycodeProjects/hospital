/**
 * Language lookup for code that runs outside <LanguageProvider> (splash, login, auth context).
 * Reads the same key LanguageContext / LoginScreen persist.
 * Supports only English ('en', default) and Marathi ('mr'). Legacy 'hi' safely falls back to 'en'.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';

export type AppLanguage = 'en' | 'mr';

export const LANGUAGE_STORAGE_KEY = '@asha_selected_language';

let cached: AppLanguage = 'en';

export function normalizeAppLanguage(value: unknown): AppLanguage {
  return value === 'mr' ? 'mr' : 'en';
}

export async function getStoredLanguage(): Promise<AppLanguage> {
  try {
    const v = await AsyncStorage.getItem(LANGUAGE_STORAGE_KEY);
    if (v === 'mr' || v === 'en') {
      cached = v;
    } else if (v === 'hi') {
      cached = 'en';
      AsyncStorage.setItem(LANGUAGE_STORAGE_KEY, 'en').catch(() => { });
    }
  } catch {
    // keep last known value
  }
  return cached;
}

/** Last language read by getStoredLanguage (synchronous; 'en' until the first read). */
export const cachedLanguage = (): AppLanguage => cached;

export const pick = (lang: AppLanguage, en: string, mr: string) => (lang === 'mr' ? mr : en);
