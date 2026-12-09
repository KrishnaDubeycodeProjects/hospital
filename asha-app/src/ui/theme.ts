/**
 * AarogyaFlow design tokens — the single source of truth for every screen.
 *
 * Design principles: offline field tool for frontline NHM workers on budget Android phones
 * in bright sunlight. High contrast, crisp Devanagari typography, restrained healthcare
 * teal brand colour, semantic green/amber/red status tones, and >= 48dp touch targets.
 */
import { Platform, TextStyle } from 'react-native';

export const sansFont = Platform.select({
  ios: 'System',
  android: 'sans-serif',
  web: 'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Noto Sans Devanagari", sans-serif',
  default: 'System',
});

export const monoFont = Platform.select({ ios: 'Menlo', android: 'monospace', default: 'monospace' });

export const tabularNum: TextStyle = {
  fontVariant: ['tabular-nums'],
};

export const monoCode: TextStyle = {
  fontFamily: monoFont,
  fontVariant: ['tabular-nums'],
};

export const color = {
  // Primary healthcare teal brand — interactive controls, active tab, links
  accent: '#0F766E',
  accentPressed: '#115E59',
  accentSoft: '#F0FDFA',
  accentLine: '#99F6E4',

  // Semantic status tones — clinical & operational meaning only
  red: '#DC2626', // urgent, overdue, high risk, failed
  redSoft: '#FEF2F2',
  redLine: '#FECACA',
  redText: '#991B1B',

  amber: '#D97706', // due soon, pending upload, attention
  amberSoft: '#FFFBEB',
  amberLine: '#FDE68A',
  amberText: '#92400E',

  green: '#059669', // completed, verified, ready
  greenSoft: '#ECFDF5',
  greenLine: '#A7F3D0',
  greenText: '#065F46',

  info: '#0284C7', // upcoming schedule, informational
  infoSoft: '#F0F9FF',
  infoLine: '#BAE6FD',
  infoText: '#075985',

  // Neutral slate scale
  ink: '#0F172A',
  text: '#1E293B',
  muted: '#475569',
  faint: '#64748B',
  line: '#E2E8F0',
  lineSoft: '#F1F5F9',
  surface: '#FFFFFF',
  canvas: '#F8FAFC',
  canvasAlt: '#F1F5F9',
  white: '#FFFFFF',
} as const;

export type Tone = 'accent' | 'red' | 'amber' | 'green' | 'info' | 'neutral';

/** Foreground / soft background / border / readable text quadruple for a tone. */
export function tonePalette(tone: Tone): { fg: string; bg: string; line: string; text: string } {
  switch (tone) {
    case 'red':
      return { fg: color.red, bg: color.redSoft, line: color.redLine, text: color.redText };
    case 'amber':
      return { fg: color.amber, bg: color.amberSoft, line: color.amberLine, text: color.amberText };
    case 'green':
      return { fg: color.green, bg: color.greenSoft, line: color.greenLine, text: color.greenText };
    case 'info':
      return { fg: color.info, bg: color.infoSoft, line: color.infoLine, text: color.infoText };
    case 'accent':
      return { fg: color.accent, bg: color.accentSoft, line: color.accentLine, text: color.accentPressed };
    default:
      return { fg: color.muted, bg: color.lineSoft, line: color.line, text: color.text };
  }
}

export const radius = { card: 14, control: 12, pill: 999 } as const;
export const space = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 } as const;
export const touch = 48;
export const icon = { stroke: 2, sm: 16, md: 20, lg: 22, xl: 28 } as const;

/** Text style with Devanagari-safe line height (1.4x) and unified sans-serif font. */
export function type(size: number, weight: TextStyle['fontWeight'] = '500', c: string = color.ink): TextStyle {
  return {
    ...(sansFont ? { fontFamily: sansFont } : {}),
    fontSize: size,
    fontWeight: weight,
    lineHeight: Math.round(size * 1.4),
    color: c,
  };
}

export const text = {
  display: type(24, '800'),
  title: type(20, '700'),
  heading: type(16, '700'),
  body: type(15, '500', color.text),
  label: type(14, '600'),
  caption: type(13, '500', color.muted),
  micro: type(12, '600', color.muted),
} as const;

/** Subtle elevation so cards stay crisp without muddy shadows. */
export const elevation = {
  card: {
    shadowColor: '#0F172A',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.04,
    shadowRadius: 4,
    elevation: 1,
  },
} as const;
