/**
 * AarogyaFlow UI kit — the unified building blocks used across all screens.
 * Responsive (320px+ safe), Devanagari-friendly, >= 48dp touch targets, allowFontScaling compatible.
 */
import React, { useEffect, useRef, useState } from 'react';
import {
  View,
  Text,
  Pressable,
  ScrollView,
  StyleSheet,
  ActivityIndicator,
  Modal,
  TextInput,
  Animated,
  ViewStyle,
  StyleProp,
  KeyboardTypeOptions,
  KeyboardAvoidingView,
  Platform,
} from 'react-native';
import type { LucideIcon } from 'lucide-react-native';
import { ChevronLeft, ChevronRight, X } from 'lucide-react-native';
import { color, radius, space, touch, icon as iconSize, text, tonePalette, Tone, elevation, sansFont } from './theme';
import { useTr } from './useTr';
import { VoiceMic, VoiceState } from './VoiceMic';
import type { VoiceKind } from '../voice/smartExtract';

// ---------------------------------------------------------------------------------------------
// Layout
// ---------------------------------------------------------------------------------------------

export const Screen: React.FC<{
  children: React.ReactNode;
  scroll?: boolean;
  padded?: boolean;
  keyboardAvoid?: boolean;
  footer?: React.ReactNode;
}> = ({ children, scroll = true, padded = true, keyboardAvoid = true, footer }) => {
  const body = padded ? styles.screenPad : undefined;
  const content = scroll ? (
    <ScrollView
      contentContainerStyle={[body, styles.screenScroll]}
      keyboardShouldPersistTaps="handled"
      showsVerticalScrollIndicator={false}
    >
      {children}
    </ScrollView>
  ) : (
    <View style={[styles.flex, body]}>{children}</View>
  );

  return (
    <View style={styles.screen}>
      {keyboardAvoid ? (
        <KeyboardAvoidingView
          style={styles.flex}
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
          keyboardVerticalOffset={Platform.OS === 'ios' ? 64 : 0}
        >
          {content}
        </KeyboardAvoidingView>
      ) : (
        content
      )}
      {footer ? <View style={styles.footer}>{footer}</View> : null}
    </View>
  );
};

/** Sub-screen top bar: back · title · optional right action. */
export const AppBar: React.FC<{
  title: string;
  subtitle?: string;
  onBack?: () => void;
  backLabel?: string;
  right?: React.ReactNode;
}> = ({ title, subtitle, onBack, backLabel, right }) => (
  <View style={styles.appBar}>
    {onBack ? (
      <IconButton icon={ChevronLeft} onPress={onBack} label={backLabel || title} />
    ) : (
      <View style={styles.appBarSpacer} />
    )}
    <View style={styles.appBarTitles}>
      <Text style={text.heading} numberOfLines={2}>
        {title}
      </Text>
      {subtitle ? (
        <Text style={text.caption} numberOfLines={1}>
          {subtitle}
        </Text>
      ) : null}
    </View>
    <View style={styles.appBarRight}>{right}</View>
  </View>
);

export const SectionTitle: React.FC<{ label: string; count?: number; action?: React.ReactNode }> = ({
  label,
  count,
  action,
}) => (
  <View style={styles.sectionTitle}>
    <Text style={[text.label, styles.flexShrink]}>
      {label}
      {count != null ? <Text style={styles.sectionCount}>  {count}</Text> : null}
    </Text>
    {action}
  </View>
);

// ---------------------------------------------------------------------------------------------
// Surfaces
// ---------------------------------------------------------------------------------------------

export const Card: React.FC<{
  children: React.ReactNode;
  tone?: Tone;
  onPress?: () => void;
  style?: StyleProp<ViewStyle>;
  accessibilityLabel?: string;
}> = ({ children, tone, onPress, style, accessibilityLabel }) => {
  const p = tone ? tonePalette(tone) : null;
  const base = [styles.card, p && tone !== 'neutral' ? { borderColor: p.line } : null, style];
  if (!onPress) return <View style={base}>{children}</View>;
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      style={({ pressed }) => [base, pressed && styles.pressed]}
    >
      {children}
    </Pressable>
  );
};

/** Round tinted icon badge. */
export const IconBadge: React.FC<{ icon: LucideIcon; tone?: Tone; size?: 'sm' | 'md' | 'lg' }> = ({
  icon: Icon,
  tone = 'accent',
  size = 'md',
}) => {
  const p = tonePalette(tone);
  const box = size === 'lg' ? 52 : size === 'sm' ? 32 : 44;
  const glyph = size === 'lg' ? iconSize.xl - 2 : size === 'sm' ? iconSize.sm : iconSize.md;
  return (
    <View style={[styles.iconBadge, { width: box, height: box, borderRadius: box / 2, backgroundColor: p.bg }]}>
      <Icon size={glyph} color={p.fg} strokeWidth={iconSize.stroke} />
    </View>
  );
};

/** Big square action tile: icon + short label. */
export const Tile: React.FC<{
  icon: LucideIcon;
  label: string;
  tone?: Tone;
  onPress: () => void;
  badge?: number;
}> = ({ icon, label, tone = 'accent', onPress, badge }) => (
  <Pressable
    onPress={onPress}
    accessibilityRole="button"
    accessibilityLabel={label}
    style={({ pressed }) => [styles.tile, pressed && styles.pressed]}
  >
    <IconBadge icon={icon} tone={tone} size="lg" />
    <Text style={styles.tileLabel} numberOfLines={2}>
      {label}
    </Text>
    {badge ? (
      <View style={styles.tileBadge}>
        <Text style={styles.tileBadgeText}>{badge > 99 ? '99+' : badge}</Text>
      </View>
    ) : null}
  </Pressable>
);

export const StatusPill: React.FC<{ tone: Tone; label: string; icon?: LucideIcon }> = ({ tone, label, icon: Icon }) => {
  const p = tonePalette(tone);
  return (
    <View style={[styles.pill, { backgroundColor: p.bg, borderColor: p.line }]}>
      {Icon ? (
        <Icon size={13} color={p.fg} strokeWidth={iconSize.stroke} />
      ) : (
        <View style={[styles.dot, { backgroundColor: p.fg }]} />
      )}
      <Text style={[styles.pillText, { color: p.text }]} numberOfLines={2}>
        {label}
      </Text>
    </View>
  );
};

/** Big number + caption. */
export const Stat: React.FC<{ value: number | string; label: string; tone?: Tone; onPress?: () => void }> = ({
  value,
  label,
  tone = 'neutral',
  onPress,
}) => {
  const p = tonePalette(tone);
  const inner = (
    <>
      <Text style={[text.display, { color: tone === 'neutral' ? color.ink : p.fg }]}>{value}</Text>
      <Text style={text.caption} numberOfLines={2}>
        {label}
      </Text>
    </>
  );
  return onPress ? (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`${label} ${value}`}
      style={({ pressed }) => [styles.stat, pressed && styles.pressed]}
    >
      {inner}
    </Pressable>
  ) : (
    <View style={styles.stat}>{inner}</View>
  );
};

// ---------------------------------------------------------------------------------------------
// Controls
// ---------------------------------------------------------------------------------------------

export const Button: React.FC<{
  label: string;
  onPress: () => void;
  icon?: LucideIcon;
  variant?: 'primary' | 'secondary' | 'danger' | 'ghost';
  loading?: boolean;
  disabled?: boolean;
  full?: boolean;
}> = ({ label, onPress, icon: Icon, variant = 'primary', loading, disabled, full = true }) => {
  const v = buttonVariant(variant);
  const isDisabled = disabled || loading;
  return (
    <Pressable
      onPress={onPress}
      disabled={isDisabled}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !!isDisabled, busy: !!loading }}
      style={({ pressed }) => [
        styles.button,
        { backgroundColor: v.bg, borderColor: v.line },
        full && styles.buttonFull,
        pressed && !isDisabled && { backgroundColor: v.pressed, transform: [{ scale: 0.98 }] },
        isDisabled && styles.disabled,
      ]}
    >
      {loading ? (
        <ActivityIndicator size="small" color={v.fg} />
      ) : Icon ? (
        <Icon size={iconSize.md} color={v.fg} strokeWidth={iconSize.stroke} />
      ) : null}
      <Text style={[styles.buttonText, { color: v.fg }]} numberOfLines={2}>
        {label}
      </Text>
    </Pressable>
  );
};

function buttonVariant(variant: 'primary' | 'secondary' | 'danger' | 'ghost') {
  switch (variant) {
    case 'secondary':
      return { bg: color.surface, fg: color.accent, line: color.accentLine, pressed: color.accentSoft };
    case 'danger':
      return { bg: color.red, fg: color.white, line: color.red, pressed: '#B91C1C' };
    case 'ghost':
      return { bg: 'transparent', fg: color.text, line: 'transparent', pressed: color.lineSoft };
    default:
      return { bg: color.accent, fg: color.white, line: color.accent, pressed: color.accentPressed };
  }
}

export const IconButton: React.FC<{
  icon: LucideIcon;
  onPress: () => void;
  label: string;
  tone?: Tone;
  filled?: boolean;
}> = ({ icon: Icon, onPress, label, tone = 'neutral', filled }) => {
  const p = tonePalette(tone);
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      hitSlop={4}
      style={({ pressed }) => [
        styles.iconButton,
        filled && { backgroundColor: p.bg },
        pressed && { backgroundColor: p.bg, transform: [{ scale: 0.96 }] },
      ]}
    >
      <Icon size={iconSize.lg} color={tone === 'neutral' ? color.ink : p.fg} strokeWidth={iconSize.stroke} />
    </Pressable>
  );
};

/** List row: icon badge · title/subtitle · right slot (pill or chevron). */
export const ListRow: React.FC<{
  icon?: LucideIcon;
  tone?: Tone;
  title: string;
  subtitle?: string;
  right?: React.ReactNode;
  onPress?: () => void;
  leading?: React.ReactNode;
}> = ({ icon, tone = 'accent', title, subtitle, right, onPress, leading }) => {
  const content = (
    <>
      {leading ?? (icon ? <IconBadge icon={icon} tone={tone} /> : null)}
      <View style={styles.rowTexts}>
        <Text style={text.heading} numberOfLines={2}>
          {title}
        </Text>
        {subtitle ? (
          <Text style={text.caption} numberOfLines={3}>
            {subtitle}
          </Text>
        ) : null}
      </View>
      <View style={styles.rowRight}>
        {right ?? (onPress ? <ChevronRight size={iconSize.md} color={color.faint} strokeWidth={iconSize.stroke} /> : null)}
      </View>
    </>
  );
  return onPress ? (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={subtitle ? `${title}, ${subtitle}` : title}
      style={({ pressed }) => [styles.row, pressed && styles.pressed]}
    >
      {content}
    </Pressable>
  ) : (
    <View style={styles.row}>{content}</View>
  );
};

/** Multi-option segmented control with wrapping support for longer Marathi labels. */
export function Segmented<K extends string>({
  options,
  value,
  onChange,
}: {
  options: { key: K; label: string; icon?: LucideIcon }[];
  value: K;
  onChange: (k: K) => void;
}) {
  return (
    <View style={styles.segmented} accessibilityRole="tablist">
      {options.map((o) => {
        const active = o.key === value;
        const Icon = o.icon;
        return (
          <Pressable
            key={o.key}
            onPress={() => onChange(o.key)}
            accessibilityRole="tab"
            accessibilityState={{ selected: active }}
            accessibilityLabel={o.label}
            style={[styles.segment, active && styles.segmentActive]}
          >
            {Icon ? (
              <Icon
                size={iconSize.sm + 1}
                color={active ? color.accent : color.muted}
                strokeWidth={active ? 2.3 : iconSize.stroke}
              />
            ) : null}
            <Text style={[styles.segmentText, active && styles.segmentTextActive]} numberOfLines={2}>
              {o.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

/** Filter chips (horizontal scroll by default, or wrapping flex grid when `wrap` is set). */
export function Chips<K extends string>({
  options,
  value,
  onChange,
  wrap = false,
}: {
  options: { key: K; label: string; count?: number; tone?: Tone }[];
  value: K;
  onChange: (k: K) => void;
  wrap?: boolean;
}) {
  const items = options.map((o) => {
    const active = o.key === value;
    const p = tonePalette(o.tone || 'accent');
    return (
      <Pressable
        key={o.key}
        onPress={() => onChange(o.key)}
        accessibilityRole="button"
        accessibilityState={{ selected: active }}
        style={[styles.chip, active && { backgroundColor: p.bg, borderColor: p.fg }]}
      >
        <Text style={[styles.chipText, active && { color: p.text }]} numberOfLines={2}>
          {o.label}
          {o.count != null ? `  ${o.count}` : ''}
        </Text>
      </Pressable>
    );
  });

  if (wrap) {
    return <View style={[styles.chips, styles.chipsWrap]}>{items}</View>;
  }
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
      {items}
    </ScrollView>
  );
}

/** Labelled input: label above, helper or error below. */
export const Field: React.FC<{
  label: string;
  value: string;
  onChangeText: (v: string) => void;
  keyboardType?: KeyboardTypeOptions;
  error?: string | null;
  helper?: string;
  maxLength?: number;
  placeholder?: string;
  multiline?: boolean;
  autoFocus?: boolean;
  secureTextEntry?: boolean;
  autoCapitalize?: 'none' | 'sentences' | 'words' | 'characters';
  autoCorrect?: boolean;
  returnKeyType?: 'done' | 'go' | 'next' | 'search' | 'send';
  onSubmitEditing?: () => void;
  right?: React.ReactNode;
  voice?: VoiceKind;
}> = ({
  label,
  value,
  onChangeText,
  keyboardType,
  error,
  helper,
  maxLength,
  placeholder,
  multiline,
  autoFocus,
  secureTextEntry,
  autoCapitalize,
  autoCorrect,
  returnKeyType,
  onSubmitEditing,
  right,
  voice,
}) => {
  const tr = useTr();
  const [vs, setVs] = useState<VoiceState>({ listening: false, partial: null, notUnderstood: false, error: null });
  const [altDismissed, setAltDismissed] = useState(false);
  useEffect(() => {
    setAltDismissed(false);
  }, [vs.altValue, vs.listening]);

  const voiceLine = vs.listening
    ? vs.partial
      ? `${tr('Listening', 'ऐकत आहे')}: ${vs.partial}`
      : tr('Speak…', 'बोला…')
    : vs.error
    ? vs.error
    : vs.notUnderstood
    ? tr("Didn't catch that, please speak again", 'समजले नाही, कृपया पुन्हा बोला')
    : null;
  const hasVoiceError = !vs.listening && !!(vs.error || vs.notUnderstood);
  const showAltChip = Boolean(!vs.listening && !altDismissed && vs.altLabel && vs.altValue && value !== vs.altValue);

  return (
    <View style={styles.field}>
      <Text style={text.label}>{label}</Text>
      <View
        style={[
          styles.inputWrap,
          error || hasVoiceError ? styles.inputError : null,
          vs.listening ? styles.inputListening : null,
        ]}
      >
        <TextInput
          value={value}
          onChangeText={onChangeText}
          keyboardType={keyboardType}
          maxLength={maxLength}
          placeholder={placeholder}
          placeholderTextColor={color.faint}
          multiline={multiline}
          autoFocus={autoFocus}
          secureTextEntry={secureTextEntry}
          autoCapitalize={autoCapitalize}
          autoCorrect={autoCorrect}
          returnKeyType={returnKeyType}
          onSubmitEditing={onSubmitEditing}
          accessibilityLabel={label}
          style={[styles.input, multiline && styles.inputMultiline]}
        />
        {right}
        {voice ? (
          <VoiceMic
            kind={voice}
            value={value}
            onChangeText={(v) => onChangeText(maxLength ? v.slice(0, maxLength) : v)}
            label={`${label} — ${tr('Fill by voice', 'बोलून भरा')}`}
            onStateChange={setVs}
          />
        ) : null}
      </View>
      {showAltChip ? (
        <View style={styles.altWrap}>
          <Text style={styles.altText} numberOfLines={2}>
            {vs.altLabel}
          </Text>
          <Pressable
            onPress={() => {
              if (!vs.altValue) return;
              onChangeText(maxLength ? vs.altValue.slice(0, maxLength) : vs.altValue);
              setAltDismissed(true);
            }}
            accessibilityRole="button"
            accessibilityLabel={tr('Use', 'वापरा')}
            style={({ pressed }) => [styles.altUseBtn, pressed && styles.pressed]}
          >
            <Text style={styles.altUseText}>{tr('Use', 'वापरा')}</Text>
          </Pressable>
          <Pressable
            onPress={() => setAltDismissed(true)}
            accessibilityRole="button"
            accessibilityLabel={tr('Dismiss suggestion', 'सूचना बंद करा')}
            style={styles.altDismissBtn}
          >
            <Text style={styles.altDismissText}>×</Text>
          </Pressable>
        </View>
      ) : null}
      {voiceLine ? (
        <Text style={[text.caption, hasVoiceError ? styles.errorText : null]} accessibilityLiveRegion="polite">
          {voiceLine}
        </Text>
      ) : error ? (
        <Text style={styles.errorText}>{error}</Text>
      ) : helper ? (
        <Text style={text.caption}>{helper}</Text>
      ) : null}
    </View>
  );
};

// ---------------------------------------------------------------------------------------------
// States
// ---------------------------------------------------------------------------------------------

export const EmptyState: React.FC<{ icon: LucideIcon; title: string; tone?: Tone; action?: React.ReactNode }> = ({
  icon,
  title,
  tone = 'green',
  action,
}) => (
  <View style={styles.empty}>
    <IconBadge icon={icon} tone={tone} size="lg" />
    <Text style={[text.heading, styles.center]}>{title}</Text>
    {action}
  </View>
);

export const Skeleton: React.FC<{ height?: number; width?: number | `${number}%`; style?: StyleProp<ViewStyle> }> = ({
  height = 16,
  width = '100%',
  style,
}) => {
  const opacity = useRef(new Animated.Value(0.5)).current;
  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(opacity, { toValue: 1, duration: 700, useNativeDriver: true }),
        Animated.timing(opacity, { toValue: 0.5, duration: 700, useNativeDriver: true }),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, [opacity]);
  return <Animated.View style={[styles.skeleton, { height, width, opacity }, style]} />;
};

export const SkeletonRows: React.FC<{ count?: number }> = ({ count = 4 }) => (
  <View style={{ gap: space.md }}>
    {Array.from({ length: count }).map((_, i) => (
      <View key={i} style={[styles.card, styles.skeletonRow]}>
        <Skeleton height={44} width={44} style={{ borderRadius: 22 }} />
        <View style={{ flex: 1, gap: space.sm }}>
          <Skeleton height={16} width="70%" />
          <Skeleton height={12} width="45%" />
        </View>
      </View>
    ))}
  </View>
);

// ---------------------------------------------------------------------------------------------
// Overlays
// ---------------------------------------------------------------------------------------------

export const Sheet: React.FC<{
  visible: boolean;
  onClose: () => void;
  title?: string;
  closeLabel: string;
  scrollable?: boolean;
  inline?: boolean;
  children: React.ReactNode;
}> = ({ visible, onClose, title, closeLabel, scrollable = false, inline = false, children }) => {
  const sheetBody = (
    <View style={styles.sheetOverlay}>
      <Pressable style={styles.scrim} onPress={onClose} accessibilityLabel={closeLabel} />
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        style={styles.sheetKbd}
      >
        <View style={styles.sheet}>
          <View style={styles.sheetHandle} />
          <View style={styles.sheetHeader}>
            <Text style={[text.title, styles.sheetTitle]} numberOfLines={2}>
              {title}
            </Text>
            <IconButton icon={X} onPress={onClose} label={closeLabel} />
          </View>
          {scrollable ? (
            <ScrollView
              contentContainerStyle={styles.sheetScroll}
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={false}
            >
              {children}
            </ScrollView>
          ) : (
            children
          )}
        </View>
      </KeyboardAvoidingView>
    </View>
  );

  if (inline) {
    if (!visible) return null;
    return <View style={styles.inlineSheetHost}>{sheetBody}</View>;
  }

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      {sheetBody}
    </Modal>
  );
};

// ---------------------------------------------------------------------------------------------

const styles = StyleSheet.create({
  flex: { flex: 1 },
  flexShrink: { flexShrink: 1, minWidth: 0 },
  center: { textAlign: 'center' },
  screen: { flex: 1, backgroundColor: color.canvas },
  screenPad: { padding: space.lg },
  screenScroll: { paddingBottom: 96, gap: space.md },
  footer: {
    padding: space.lg,
    backgroundColor: color.surface,
    borderTopWidth: 1,
    borderTopColor: color.line,
  },
  appBar: {
    minHeight: 56,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: space.sm,
    paddingVertical: space.xs,
    backgroundColor: color.surface,
    borderBottomWidth: 1,
    borderBottomColor: color.line,
    gap: space.xs,
  },
  appBarSpacer: { width: touch },
  appBarTitles: { flex: 1, minWidth: 0, paddingHorizontal: space.xs },
  appBarRight: { minWidth: touch, flexShrink: 0, alignItems: 'flex-end' },
  sectionTitle: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 32,
    gap: space.sm,
    flexWrap: 'wrap',
  },
  sectionCount: { color: color.muted, fontWeight: '700' },
  card: {
    backgroundColor: color.surface,
    borderRadius: radius.card,
    borderWidth: 1,
    borderColor: color.line,
    padding: space.lg,
    ...elevation.card,
  },
  pressed: { transform: [{ scale: 0.98 }], opacity: 0.92 },
  iconBadge: { alignItems: 'center', justifyContent: 'center', flexShrink: 0 },
  tile: {
    flex: 1,
    minWidth: 0,
    minHeight: 120,
    backgroundColor: color.surface,
    borderRadius: radius.card,
    borderWidth: 1,
    borderColor: color.line,
    alignItems: 'center',
    justifyContent: 'center',
    padding: space.md,
    gap: space.sm,
    ...elevation.card,
  },
  tileLabel: { ...text.label, textAlign: 'center', flexShrink: 1 },
  tileBadge: {
    position: 'absolute',
    top: space.sm,
    right: space.sm,
    minWidth: 24,
    minHeight: 24,
    paddingHorizontal: 6,
    borderRadius: radius.pill,
    backgroundColor: color.red,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tileBadgeText: { color: color.white, fontSize: 12, fontWeight: '800' },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    alignSelf: 'flex-start',
    maxWidth: '100%',
    flexShrink: 1,
    paddingHorizontal: 10,
    paddingVertical: 3,
    minHeight: 26,
    borderRadius: radius.pill,
    borderWidth: 1,
  },
  dot: { width: 7, height: 7, borderRadius: 4, flexShrink: 0 },
  pillText: { fontSize: 12, fontWeight: '700', lineHeight: 17, flexShrink: 1 },
  stat: { flex: 1, minWidth: 0, minHeight: touch, paddingVertical: space.xs },
  button: {
    minHeight: touch,
    paddingVertical: 10,
    paddingHorizontal: space.md,
    borderRadius: radius.control,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.sm,
  },
  buttonFull: { alignSelf: 'stretch' },
  buttonText: {
    ...(sansFont ? { fontFamily: sansFont } : {}),
    fontSize: 15,
    fontWeight: '700',
    lineHeight: 21,
    flexShrink: 1,
    textAlign: 'center',
  },
  disabled: { opacity: 0.5 },
  iconButton: {
    width: touch,
    height: touch,
    borderRadius: radius.control,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  row: {
    minHeight: 60,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    paddingVertical: space.md,
    paddingHorizontal: space.lg,
    backgroundColor: color.surface,
    borderRadius: radius.card,
    borderWidth: 1,
    borderColor: color.line,
  },
  rowTexts: { flex: 1, minWidth: 0, gap: 2 },
  rowRight: { flexShrink: 0, maxWidth: '42%', alignItems: 'flex-end' },
  segmented: {
    flexDirection: 'row',
    backgroundColor: color.lineSoft,
    borderRadius: radius.control,
    padding: 4,
    gap: 4,
  },
  segment: {
    flex: 1,
    minWidth: 0,
    minHeight: 44,
    paddingHorizontal: 6,
    paddingVertical: 6,
    borderRadius: radius.control - 2,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
  },
  segmentActive: { backgroundColor: color.surface, ...elevation.card },
  segmentText: {
    ...(sansFont ? { fontFamily: sansFont } : {}),
    fontSize: 13,
    fontWeight: '700',
    color: color.muted,
    lineHeight: 18,
    flexShrink: 1,
    textAlign: 'center',
  },
  segmentTextActive: { color: color.accent },
  chips: { gap: space.sm, paddingVertical: 2 },
  chipsWrap: { flexDirection: 'row', flexWrap: 'wrap' },
  chip: {
    minHeight: 44,
    paddingHorizontal: space.md,
    paddingVertical: 8,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: color.line,
    backgroundColor: color.surface,
    justifyContent: 'center',
  },
  chipText: {
    ...(sansFont ? { fontFamily: sansFont } : {}),
    fontSize: 13,
    fontWeight: '700',
    color: color.text,
    lineHeight: 18,
  },
  field: { gap: space.xs },
  inputWrap: {
    minHeight: 52,
    borderRadius: radius.control,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    backgroundColor: color.surface,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: space.md,
  },
  inputListening: { borderColor: color.red },
  inputError: { borderColor: color.red, backgroundColor: color.redSoft },
  input: {
    flex: 1,
    minWidth: 0,
    ...(sansFont ? { fontFamily: sansFont } : {}),
    fontSize: 16,
    fontWeight: '500',
    color: color.ink,
    paddingVertical: space.md,
  },
  inputMultiline: { minHeight: 92, textAlignVertical: 'top' },
  altWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: space.sm,
    paddingHorizontal: space.md,
    paddingVertical: 6,
    borderRadius: radius.control,
    backgroundColor: color.accentSoft,
    borderWidth: 1,
    borderColor: color.accentLine,
  },
  altText: { flex: 1, minWidth: 0, fontSize: 13, fontWeight: '700', color: color.accentPressed },
  altUseBtn: {
    minHeight: 36,
    paddingHorizontal: space.md,
    paddingVertical: 6,
    borderRadius: radius.pill,
    backgroundColor: color.accent,
    justifyContent: 'center',
  },
  altUseText: { fontSize: 12, fontWeight: '800', color: color.white },
  altDismissBtn: { minWidth: 36, minHeight: 36, alignItems: 'center', justifyContent: 'center' },
  altDismissText: { fontSize: 16, fontWeight: '700', color: color.muted },
  errorText: { ...text.caption, color: color.redText, fontWeight: '700' },
  empty: {
    alignItems: 'center',
    gap: space.md,
    paddingVertical: space.xxl,
    paddingHorizontal: space.lg,
    backgroundColor: color.surface,
    borderRadius: radius.card,
    borderWidth: 1,
    borderColor: color.line,
  },
  skeleton: { backgroundColor: color.line, borderRadius: 8 },
  skeletonRow: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  inlineSheetHost: {
    ...StyleSheet.absoluteFillObject,
    zIndex: 950,
    elevation: 24,
  },
  sheetOverlay: { flex: 1, justifyContent: 'flex-end' },
  scrim: { ...StyleSheet.absoluteFillObject, backgroundColor: 'rgba(15, 23, 42, 0.45)' },
  sheetKbd: { width: '100%', maxHeight: '90%' },
  sheet: {
    backgroundColor: color.surface,
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    paddingHorizontal: space.lg,
    paddingBottom: space.xl,
    gap: space.md,
    maxHeight: '100%',
  },
  sheetScroll: { gap: space.md, paddingBottom: space.xxl },
  sheetHandle: {
    alignSelf: 'center',
    width: 44,
    height: 4,
    borderRadius: 2,
    backgroundColor: color.line,
    marginTop: space.sm,
  },
  sheetHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.sm,
  },
  sheetTitle: { flex: 1, minWidth: 0 },
});
