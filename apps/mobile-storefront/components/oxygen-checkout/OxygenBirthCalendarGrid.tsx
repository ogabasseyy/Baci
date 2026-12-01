import { Pressable, Text, View } from 'react-native';
import { CalendarDayGrid } from '@/components/ui/CalendarDayGrid';
import { calendarDateValue } from '@/components/ui/calendar-date-value';
import { oxygenBirthCalendarStyles as styles } from './OxygenBirthCalendarSheet.styles';
import { useOxygenColors } from './OxygenFormPrimitives';
import { OXYGEN_BIRTH_MONTHS } from './oxygen-birth-calendar';

export function OxygenBirthCalendarGrid({
  mode,
  year,
  month,
  yearStart,
  selection,
  today,
  onYear,
  onMonth,
  onDay,
}: {
  mode: 'days' | 'months' | 'years';
  year: number;
  month: number;
  yearStart: number;
  selection?: string;
  today: Date;
  onYear: (year: number) => void;
  onMonth: (month: number) => void;
  onDay: (date: string) => void;
}) {
  const colors = useOxygenColors();
  const years = Array.from(
    { length: 12 },
    (_, index) => yearStart + index
  ).filter((item) => item <= today.getFullYear());
  return mode === 'days' ? (
    <CalendarDayGrid
      colors={colors}
      year={year}
      month={month}
      selection={selection}
      maximumDate={calendarDateValue(
        today.getFullYear(),
        today.getMonth(),
        today.getDate()
      )}
      weekdayLabelLength={1}
      onDay={onDay}
    />
  ) : (
    <View style={styles.calendar}>
      <Text style={[styles.gridCaption, { color: colors.textSecondary }]}>
        {mode === 'years'
          ? `${yearStart} – ${Math.min(yearStart + 11, today.getFullYear())}`
          : 'Choose your birth month'}
      </Text>
      <View style={styles.grid}>
        {(mode === 'years' ? years : OXYGEN_BIRTH_MONTHS).map((item, index) => {
          const disabled =
            mode === 'months' &&
            year === today.getFullYear() &&
            index > today.getMonth();
          const selected = mode === 'years' ? item === year : index === month;
          return (
            <Pressable
              key={item}
              accessibilityRole="button"
              accessibilityLabel={String(item)}
              accessibilityState={{ selected, disabled }}
              disabled={disabled}
              onPress={() =>
                mode === 'years' ? onYear(Number(item)) : onMonth(index)
              }
              style={[
                styles.gridOption,
                {
                  borderColor: selected ? colors.primary : colors.border,
                  backgroundColor: selected
                    ? colors.primaryLowOpacity
                    : colors.card,
                  opacity: disabled ? 0.4 : 1,
                },
              ]}
            >
              <Text
                style={[
                  styles.optionText,
                  { color: selected ? colors.primary : colors.text },
                ]}
              >
                {mode === 'months' ? String(item).slice(0, 3) : item}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}
