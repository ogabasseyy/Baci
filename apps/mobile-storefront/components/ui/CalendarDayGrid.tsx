import { Pressable, StyleSheet, Text, View } from 'react-native';
import { CALENDAR_MONTH_NAMES } from '@/constants/calendar-month-names';
import { calendarDateValue } from './calendar-date-value';
import { calendarMonthDays } from './calendar-month-days';

export function CalendarDayGrid({
  colors,
  year,
  month,
  selection,
  maximumDate,
  minimumDate,
  weekdayLabelLength = 2,
  onDay,
}: {
  colors: {
    text: string;
    textSecondary: string;
    placeholder: string;
    primary: string;
    primaryForeground: string;
  };
  year: number;
  month: number;
  selection?: string;
  /** Inclusive calendar dates in YYYY-MM-DD form. */
  maximumDate?: string;
  minimumDate?: string;
  weekdayLabelLength?: 1 | 2;
  onDay: (value: string) => void;
}) {
  return (
    <View style={styles.calendar}>
      <View style={styles.grid}>
        {[
          'Monday',
          'Tuesday',
          'Wednesday',
          'Thursday',
          'Friday',
          'Saturday',
          'Sunday',
        ].map((day) => (
          <View key={day} style={styles.dayCell}>
            <Text style={[styles.weekday, { color: colors.textSecondary }]}>
              {day.slice(0, weekdayLabelLength)}
            </Text>
          </View>
        ))}
      </View>
      <View style={styles.grid}>
        {calendarMonthDays(year, month).map((day, index) => {
          if (!day)
            // biome-ignore lint/suspicious/noArrayIndexKey: Empty fixed calendar slots have no state or identity.
            return <View key={`empty-${index}`} style={styles.dayCell} />;
          const date = calendarDateValue(year, month, day);
          const disabled =
            (minimumDate !== undefined && date < minimumDate) ||
            (maximumDate !== undefined && date > maximumDate);
          const selected = selection === date;
          return (
            <Pressable
              key={date}
              accessibilityRole="button"
              accessibilityLabel={`${day} ${CALENDAR_MONTH_NAMES[month]} ${year}`}
              accessibilityState={{ selected, disabled }}
              disabled={disabled}
              onPress={() => onDay(date)}
              style={styles.dayCell}
            >
              <View
                style={[
                  styles.dayCircle,
                  {
                    backgroundColor: selected ? colors.primary : 'transparent',
                  },
                ]}
              >
                <Text
                  style={[
                    styles.dayText,
                    {
                      color: disabled
                        ? colors.placeholder
                        : selected
                          ? colors.primaryForeground
                          : colors.text,
                      opacity: disabled ? 0.4 : 1,
                    },
                  ]}
                >
                  {day}
                </Text>
              </View>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  calendar: { minHeight: 308 },
  grid: { flexDirection: 'row', flexWrap: 'wrap' },
  dayCell: {
    width: '14.2857%',
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dayCircle: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dayText: { fontSize: 16, fontWeight: '500' },
  weekday: { fontSize: 12, fontWeight: '600' },
});
