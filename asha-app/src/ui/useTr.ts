import { useCallback } from 'react';
import { LanguageCode, useLanguage } from '../context/LanguageContext';

/**
 * Bilingual text picker for non-hook modules (`clinicalSummary`, `formValidation`, etc.).
 */
export const pickLanguageText = (language: LanguageCode, en: string, mr: string): string =>
  language === 'mr' ? mr : en;

/**
 * Bilingual copy helper: `tr('English', 'मराठी')`.
 * - 'mr' -> Marathi
 * - 'en' -> English (default and fallback)
 */
export function useTr() {
  const { language } = useLanguage();
  return useCallback((en: string, mr: string) => (language === 'mr' ? mr : en), [language]);
}
