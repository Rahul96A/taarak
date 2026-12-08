import React from 'react';
import {
  ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, TextInput, View, type StyleProp, type TextInputProps, type ViewStyle,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { colors, radius, space, type } from '../theme';

export function Screen({ children, scroll = true, padded = true }: { children: React.ReactNode; scroll?: boolean; padded?: boolean }): React.JSX.Element {
  const insets = useSafeAreaInsets();
  const style = [styles.screen, padded && { padding: space(4) }, { paddingBottom: space(4) + insets.bottom }];
  if (!scroll) return <View style={[styles.fill, style]}>{children}</View>;
  return (
    <ScrollView style={styles.fill} contentContainerStyle={style} keyboardShouldPersistTaps="handled">
      {children}
    </ScrollView>
  );
}

export function Card({ children, style }: { children: React.ReactNode; style?: StyleProp<ViewStyle> }): React.JSX.Element {
  return <View style={[styles.card, style]}>{children}</View>;
}

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger';
export function Button(props: {
  title: string;
  onPress(): void;
  variant?: Variant;
  disabled?: boolean;
  loading?: boolean;
  testID?: string;
  style?: StyleProp<ViewStyle>;
}): React.JSX.Element {
  const v = props.variant ?? 'primary';
  const disabled = props.disabled || props.loading;
  return (
    <Pressable
      testID={props.testID}
      accessibilityRole="button"
      accessibilityState={{ disabled: !!disabled, busy: !!props.loading }}
      onPress={disabled ? undefined : props.onPress}
      style={({ pressed }) => [styles.btn, styles[`btn_${v}`], disabled && styles.btnDisabled, pressed && !disabled && styles.btnPressed, props.style]}
    >
      {props.loading ? (
        <ActivityIndicator color={v === 'primary' || v === 'danger' ? '#fff' : colors.indigo} />
      ) : (
        <Text style={[styles.btnText, styles[`btnText_${v}`]]}>{props.title}</Text>
      )}
    </Pressable>
  );
}

export function Field({ label, hint, error, ...input }: TextInputProps & { label: string; hint?: string; error?: string | null }): React.JSX.Element {
  return (
    <View style={styles.field}>
      <Text style={type.label}>{label}</Text>
      <TextInput placeholderTextColor={colors.muted} style={[styles.input, error ? styles.inputError : null]} {...input} />
      {error ? <Text style={styles.error}>{error}</Text> : hint ? <Text style={type.small}>{hint}</Text> : null}
    </View>
  );
}

export function Chip({ label, selected, onPress, testID, onDark }: { label: string; selected?: boolean; onPress(): void; testID?: string; onDark?: boolean }): React.JSX.Element {
  return (
    <Pressable testID={testID} onPress={onPress} accessibilityRole="button" accessibilityState={{ selected: !!selected }} style={[styles.chip, selected && (onDark ? styles.chipOnDark : styles.chipOn)]}>
      <Text style={[styles.chipText, selected && (onDark ? styles.chipTextOnDark : styles.chipTextOn)]}>{label}</Text>
    </Pressable>
  );
}

export function Banner({ tone, text }: { tone: 'info' | 'success' | 'warning' | 'danger'; text: string }): React.JSX.Element {
  const bg = { info: colors.panel, success: colors.successSoft, warning: colors.warningSoft, danger: colors.dangerSoft }[tone];
  const fg = { info: colors.indigo, success: colors.success, warning: colors.warning, danger: colors.danger }[tone];
  return (
    <View style={[styles.banner, { backgroundColor: bg }]}>
      <Text style={[type.small, { color: fg }]}>{text}</Text>
    </View>
  );
}

export function Loading(): React.JSX.Element {
  return (
    <View style={[styles.fill, styles.center]}>
      <ActivityIndicator size="large" color={colors.indigo} />
    </View>
  );
}

export function Empty({ text }: { text: string }): React.JSX.Element {
  return (
    <View style={styles.empty}>
      <Text style={[type.body, { color: colors.muted, textAlign: 'center' }]}>{text}</Text>
    </View>
  );
}

export function SectionTitle({ children }: { children: React.ReactNode }): React.JSX.Element {
  return <Text style={[type.heading, { marginTop: space(5), marginBottom: space(2) }]}>{children}</Text>;
}

export function Row({ children, style }: { children: React.ReactNode; style?: StyleProp<ViewStyle> }): React.JSX.Element {
  return <View style={[styles.row, style]}>{children}</View>;
}

const styles = StyleSheet.create({
  fill: { flex: 1, backgroundColor: colors.cream },
  screen: { flexGrow: 1, backgroundColor: colors.cream },
  center: { alignItems: 'center', justifyContent: 'center' },
  card: { backgroundColor: colors.card, borderRadius: radius.lg, padding: space(4), borderWidth: 1, borderColor: colors.line, marginBottom: space(3) },
  btn: { minHeight: 50, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center', paddingHorizontal: space(5), marginVertical: space(1.5) },
  btn_primary: { backgroundColor: colors.indigo },
  btn_secondary: { backgroundColor: colors.saffronSoft, borderWidth: 1, borderColor: colors.saffron },
  btn_ghost: { backgroundColor: 'transparent' },
  btn_danger: { backgroundColor: colors.danger },
  btnDisabled: { opacity: 0.5 },
  btnPressed: { opacity: 0.85 },
  btnText: { fontSize: 16, fontWeight: '700' },
  btnText_primary: { color: '#fff' },
  btnText_secondary: { color: colors.indigoDeep },
  btnText_ghost: { color: colors.indigo },
  btnText_danger: { color: '#fff' },
  field: { marginBottom: space(4), gap: space(1.5) },
  input: { backgroundColor: colors.card, borderWidth: 1, borderColor: colors.line, borderRadius: radius.md, paddingHorizontal: space(3.5), paddingVertical: space(3), fontSize: 16, color: colors.ink },
  inputError: { borderColor: colors.danger },
  error: { color: colors.danger, fontSize: 13 },
  chip: { paddingHorizontal: space(3.5), paddingVertical: space(2), borderRadius: radius.pill, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.card, marginRight: space(2), marginBottom: space(2) },
  chipOn: { backgroundColor: colors.indigo, borderColor: colors.indigo },
  chipText: { color: colors.ink, fontSize: 14 },
  chipTextOn: { color: '#fff', fontWeight: '600' },
  chipOnDark: { backgroundColor: colors.saffron, borderColor: colors.saffron },
  chipTextOnDark: { color: colors.indigo, fontWeight: '700' },
  banner: { borderRadius: radius.md, padding: space(3), marginVertical: space(2) },
  empty: { padding: space(8), alignItems: 'center' },
  row: { flexDirection: 'row', alignItems: 'center' },
});
