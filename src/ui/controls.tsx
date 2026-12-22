import { type ComponentProps, useState } from 'react';
import { ActivityIndicator, Pressable, type StyleProp, StyleSheet, TextInput, View, type ViewStyle } from 'react-native';
import { Icon, Star } from './icon';
import { Text } from './text';
import { type Color, colors, fonts, TOUCH } from './theme';

const looks = {
  primary: { box: { backgroundColor: colors.indigo }, text: 'white' },
  outline: { box: { backgroundColor: colors.white, borderWidth: 2, borderColor: colors.indigo }, text: 'indigo' },
  soft: { box: { backgroundColor: colors.pale }, text: 'indigo' },
  accent: { box: { backgroundColor: colors.yellow }, text: 'indigo' },
  link: { box: { backgroundColor: 'transparent' }, text: 'indigo' },
  danger: { box: { backgroundColor: 'transparent' }, text: 'error' },
} as const satisfies Record<string, { box: ViewStyle; text: Color }>;

type ButtonProps = {
  label: string;
  onPress: () => void;
  look?: keyof typeof looks;
  busy?: boolean;
  disabled?: boolean;
  small?: boolean;
  textColor?: Color;
  style?: StyleProp<ViewStyle>;
};

export function Button({ label, onPress, look = 'primary', busy = false, disabled = false, small = false, textColor, style }: ButtonProps) {
  const { box } = looks[look];
  const text = textColor ?? looks[look].text;
  const quiet = look === 'link' || look === 'danger';
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: disabled || busy, busy }}
      disabled={disabled || busy}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button, small && styles.small, quiet && styles.quiet, box, { opacity: disabled ? 0.45 : pressed ? 0.75 : 1 }, style,
      ]}
    >
      {busy
        ? <ActivityIndicator color={colors[text]} />
        : <Text kind="strong" color={text} style={[styles.buttonText, quiet && styles.quietText]}>{label}</Text>}
    </Pressable>
  );
}

export function IconButton({ icon, label, onPress }: { icon: 'back' | 'next' | 'close' | 'person'; label: string; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} hitSlop={4}
      style={({ pressed }) => [styles.icon, pressed && { opacity: 0.6 }]}>
      <Icon name={icon} width={2.6} />
    </Pressable>
  );
}

type StepperProps = {
  label: string;
  hint?: string;
  value: number;
  onChange: (value: number) => void;
  min: number;
  max: number;
  step?: number;
  format: (value: number) => string;
  less: string;
  more: string;
};

export function Stepper({ label, hint, value, onChange, min, max, step = 1, format, less, more }: StepperProps) {
  const button = (sign: '−' | '+', name: string, next: number) => {
    const off = next < min || next > max;
    return (
      <Pressable accessibilityRole="button" accessibilityLabel={name} accessibilityState={{ disabled: off }} disabled={off}
        onPress={() => onChange(next)} style={({ pressed }) => [styles.step, { opacity: off ? 0.35 : pressed ? 0.6 : 1 }]}>
        <Text kind="big">{sign}</Text>
      </Pressable>
    );
  };
  return (
    <View style={styles.row}>
      <View style={styles.grow}>
        <Text kind="label">{label}</Text>
        {hint ? <Text kind="small" color="muted">{hint}</Text> : null}
      </View>
      <View style={styles.stepper}>
        {button('−', less, value - step)}
        <Text kind="big" accessibilityLiveRegion="polite" style={styles.stepValue}>{format(value)}</Text>
        {button('+', more, value + step)}
      </View>
    </View>
  );
}

export function Chip({ label, on, onPress }: { label: string; on: boolean; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ selected: on }} aria-pressed={on} onPress={onPress}
      style={({ pressed }) => [styles.chip, on && { backgroundColor: colors.indigo }, pressed && { opacity: 0.75 }]}>
      <Text kind="label" color={on ? 'white' : 'indigo'} style={styles.chipText}>{label}</Text>
    </Pressable>
  );
}

type ChipsProps<T extends string> = { options: readonly { value: T; label: string }[]; isOn: (value: T) => boolean; onPick: (value: T) => void };
export function Chips<T extends string>({ options, isOn, onPick }: ChipsProps<T>) {
  return (
    <View style={styles.chips}>
      {options.map(({ value, label }) => <Chip key={value} label={label} on={isOn(value)} onPress={() => onPick(value)} />)}
    </View>
  );
}

type FieldProps = ComponentProps<typeof TextInput> & { label: string; hint?: string };
export function Field({ label, hint, style, multiline, ...props }: FieldProps) {
  const [focused, setFocused] = useState(false);
  return (
    <View style={styles.field}>
      <Text kind="label">{label}</Text>
      <TextInput
        accessibilityLabel={label}
        placeholderTextColor={colors.muted}
        selectionColor={colors.indigo}
        multiline={multiline}
        {...props}
        onFocus={(event) => { setFocused(true); props.onFocus?.(event); }}
        onBlur={(event) => { setFocused(false); props.onBlur?.(event); }}
        style={[styles.input, multiline && styles.multiline, focused && { borderColor: colors.indigo }, style]}
      />
      {hint ? <Text kind="small" color="muted">{hint}</Text> : null}
    </View>
  );
}

export function Checkbox({ label, on, onChange }: { label: string; on: boolean; onChange: (on: boolean) => void }) {
  return (
    <Pressable accessibilityRole="checkbox" accessibilityLabel={label} accessibilityState={{ checked: on }} aria-checked={on}
      onPress={() => onChange(!on)} style={styles.checkbox}>
      <View style={[styles.box, on && { backgroundColor: colors.indigo }]}>
        {on && <Icon name="check" size={18} color={colors.white} width={3} />}
      </View>
      <Text style={styles.grow}>{label}</Text>
    </Pressable>
  );
}

export function Stars({ value, onPick }: { value: number; onPick: (stars: number) => void }) {
  return (
    <View style={styles.stars}>
      {[1, 2, 3, 4, 5].map((n) => (
        <Pressable key={n} accessibilityRole="button" accessibilityLabel={`${n} sur 5`} accessibilityState={{ selected: n <= value }}
          onPress={() => onPick(n)} style={styles.icon}>
          <Star on={n <= value} />
        </Pressable>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  button: { minHeight: 54, paddingHorizontal: 18, paddingVertical: 8, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  buttonText: { fontSize: 17, textAlign: 'center' },
  small: { minHeight: TOUCH, paddingHorizontal: 16, borderRadius: 12 },
  quiet: { minHeight: TOUCH, paddingHorizontal: 4 },
  quietText: { fontSize: 16, textDecorationLine: 'underline' },
  icon: { width: TOUCH, height: TOUCH, alignItems: 'center', justifyContent: 'center' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  grow: { flex: 1 },
  stepper: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  step: {
    width: TOUCH, height: TOUCH, borderWidth: 2, borderColor: colors.indigo, borderRadius: 12,
    alignItems: 'center', justifyContent: 'center', backgroundColor: colors.white,
  },
  stepValue: { minWidth: 74, textAlign: 'center' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: {
    minHeight: TOUCH, paddingHorizontal: 14, paddingVertical: 8, borderWidth: 2, borderColor: colors.indigo, borderRadius: 22,
    justifyContent: 'center', backgroundColor: colors.white,
  },
  chipText: { fontSize: 15 },
  field: { gap: 6 },
  input: {
    minHeight: 50, paddingHorizontal: 12, paddingVertical: 10, borderWidth: 2, borderColor: colors.input, borderRadius: 12,
    backgroundColor: colors.white, color: colors.indigo, fontFamily: fonts.regular, fontSize: 16,
  },
  multiline: { minHeight: 96, textAlignVertical: 'top' },
  checkbox: { flexDirection: 'row', gap: 12, padding: 14, borderRadius: 14, backgroundColor: colors.pale },
  box: {
    width: 26, height: 26, borderWidth: 2, borderColor: colors.indigo, borderRadius: 7, backgroundColor: colors.white,
    alignItems: 'center', justifyContent: 'center',
  },
  stars: { flexDirection: 'row', gap: 4 },
});
