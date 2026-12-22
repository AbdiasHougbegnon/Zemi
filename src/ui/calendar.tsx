import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { addDays, type Day, longDate, monthName, monthOf, weeksOf } from '@/domain/dates';
import { IconButton } from './controls';
import { Text } from './text';
import { colors, TOUCH } from './theme';

type Props = { value: Day | null; onChange: (day: Day) => void; min: Day; max: Day };

export function Calendar({ value, onChange, min, max }: Props) {
  const [month, setMonth] = useState(monthOf(value ?? min));
  const previous = monthOf(addDays(`${month}-01`, -1));
  const next = monthOf(addDays(`${month}-01`, 31));
  return (
    <View style={styles.box}>
      <View style={styles.head}>
        {previous < monthOf(min) ? <View style={styles.gap} />
          : <IconButton icon="back" label="Mois précédent" onPress={() => setMonth(previous)} />}
        <Text kind="strong">{monthName(month)} {month.slice(0, 4)}</Text>
        {next > monthOf(max) ? <View style={styles.gap} />
          : <IconButton icon="next" label="Mois suivant" onPress={() => setMonth(next)} />}
      </View>
      <View style={styles.week} aria-hidden>
        {['L', 'M', 'M', 'J', 'V', 'S', 'D'].map((letter, i) => (
          <Text key={i} kind="small" color="muted" style={styles.letter}>{letter}</Text>
        ))}
      </View>
      {weeksOf(month).map((week, i) => (
        <View key={i} style={styles.week}>
          {week.map((day, j) => {
            if (!day) return <View key={j} style={styles.day} />;
            const off = day < min || day > max;
            const on = day === value;
            return (
              <Pressable key={j} accessibilityRole="button" accessibilityLabel={longDate(day)}
                accessibilityState={{ selected: on, disabled: off }} disabled={off} onPress={() => onChange(day)}
                style={({ pressed }) => [styles.day, on && styles.on, pressed && { opacity: 0.6 }]}>
                <Text kind={on ? 'strong' : 'body'} color={on ? 'white' : 'indigo'} style={off && { opacity: 0.3 }}>
                  {Number(day.slice(8))}
                </Text>
              </Pressable>
            );
          })}
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { padding: 8, borderWidth: 2, borderColor: colors.input, borderRadius: 14 },
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  gap: { width: TOUCH, height: TOUCH },
  week: { flexDirection: 'row' },
  letter: { flex: 1, textAlign: 'center' },
  day: { flex: 1, height: TOUCH, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  on: { backgroundColor: colors.indigo },
});
