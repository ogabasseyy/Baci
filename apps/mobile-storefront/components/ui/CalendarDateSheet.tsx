import Ionicons from '@react-native-vector-icons/ionicons';
import { useEffect, useState } from 'react';
import {
  AppState,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import type Colors from '@/constants/Colors';
import { BRAND, RADIUS, SPACING, withAlpha } from '@/constants/Colors';
import { CALENDAR_MONTH_NAMES } from '@/constants/calendar-month-names';
import { CalendarDayGrid } from './CalendarDayGrid';
import { calendarDateValue } from './calendar-date-value';
import { formatDateTimeDisplay } from './format-date-time-display';
import { ModalSheet } from './ModalSheet';

type Props = {
  colors: (typeof Colors)['light' | 'dark'];
  initialDate: Date;
  label: string;
  /** Returns the earliest selectable local calendar day as YYYY-MM-DD. */
  getMinimumDate?: () => string;
  onClose: () => void;
  onSelect: (value: string) => void;
};

// The picker returns YYYY-MM-DD, which cannot encode a five-digit year.
const LAST_CALENDAR_YEAR = 9999;

function calendarMonth(date: string) {
  const [year, month] = date.split('-').map(Number);
  return new Date(year, month - 1, 1);
}

export function CalendarDateSheet({
  colors,
  getMinimumDate,
  initialDate,
  label,
  onClose,
  onSelect,
}: Props) {
  const [minimumDay, setMinimumDay] = useState(() => getMinimumDate?.());
  const initialDay = calendarDateValue(
    initialDate.getFullYear(),
    initialDate.getMonth(),
    initialDate.getDate()
  );
  const [selectedDay, setSelection] = useState(initialDay);
  const [requestedMonth, setVisibleMonth] = useState(() =>
    calendarMonth(initialDay)
  );
  const selection =
    minimumDay && selectedDay < minimumDay ? minimumDay : selectedDay;
  const earliestMonth = minimumDay ? calendarMonth(minimumDay) : undefined;
  const visibleMonth =
    earliestMonth && requestedMonth < earliestMonth
      ? earliestMonth
      : requestedMonth;
  const year = visibleMonth.getFullYear();
  const month = visibleMonth.getMonth();

  useEffect(() => {
    if (!getMinimumDate) return;

    let timer: ReturnType<typeof setTimeout>;
    const refresh = () => {
      setMinimumDay(getMinimumDate());
      // Lagos midnight is 23:00 UTC, on the same wall-clock minute boundary.
      // Align the timer so a sheet opened mid-minute refreshes at midnight.
      timer = setTimeout(refresh, 60_000 - (Date.now() % 60_000));
    };
    refresh();
    const foreground = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        clearTimeout(timer);
        refresh();
      }
    });
    return () => {
      clearTimeout(timer);
      foreground.remove();
    };
  }, [getMinimumDate]);

  const previousMonthDisabled = Boolean(
    minimumDay && calendarDateValue(year, month, 1) <= minimumDay
  );

  const nextMonthDisabled = year === LAST_CALENDAR_YEAR && month === 11;

  function moveMonth(direction: number) {
    setVisibleMonth(new Date(year, month + direction, 1));
  }

  function confirmSelection() {
    const latestMinimum = getMinimumDate?.();
    if (latestMinimum && selection < latestMinimum) {
      setMinimumDay(latestMinimum);
      setVisibleMonth(calendarMonth(latestMinimum));
      setSelection(latestMinimum);
      return;
    }

    onSelect(selection);
  }

  return (
    <ModalSheet
      visible
      animationType="fade"
      onBackdropPress={onClose}
      onRequestClose={onClose}
      backdropStyle={{ backgroundColor: withAlpha(colors.black, 0.5) }}
      cardStyle={[styles.sheet, { backgroundColor: colors.card }]}
    >
      <SafeAreaView edges={['bottom']} style={styles.safeArea}>
        <ScrollView
          bounces={false}
          style={styles.scroll}
          contentContainerStyle={styles.content}
        >
          <Text
            accessibilityRole="header"
            style={[styles.title, { color: colors.text }]}
          >
            Choose a {label.toLowerCase()}
          </Text>
          <View style={styles.navigation}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Previous month"
              accessibilityState={{ disabled: previousMonthDisabled }}
              disabled={previousMonthDisabled}
              style={[styles.arrow, previousMonthDisabled && styles.disabled]}
              onPress={() => moveMonth(-1)}
            >
              <Ionicons name="chevron-back" size={22} color={colors.text} />
            </Pressable>
            <Text
              accessibilityLiveRegion="polite"
              style={[styles.month, { color: colors.text }]}
            >
              {CALENDAR_MONTH_NAMES[month]} {year}
            </Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Next month"
              accessibilityState={{ disabled: nextMonthDisabled }}
              disabled={nextMonthDisabled}
              style={[styles.arrow, nextMonthDisabled && styles.disabled]}
              onPress={() => moveMonth(1)}
            >
              <Ionicons name="chevron-forward" size={22} color={colors.text} />
            </Pressable>
          </View>
          <CalendarDayGrid
            colors={{
              ...colors,
              primary: BRAND.primary,
              primaryForeground: BRAND.onPrimary,
            }}
            year={year}
            month={month}
            selection={selection}
            minimumDate={minimumDay}
            onDay={setSelection}
          />
          <Text
            accessibilityLiveRegion="polite"
            style={{ color: colors.textSecondary }}
          >
            Selected: {formatDateTimeDisplay(selection, 'date')}
          </Text>
          <View style={styles.actions}>
            <Pressable
              accessibilityRole="button"
              onPress={onClose}
              style={[
                styles.action,
                { borderWidth: 1, borderColor: colors.border },
              ]}
            >
              <Text style={[styles.actionText, { color: colors.text }]}>
                Cancel
              </Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              onPress={confirmSelection}
              style={[styles.action, { backgroundColor: BRAND.primary }]}
            >
              <Text style={[styles.actionText, { color: BRAND.onPrimary }]}>
                Confirm {label.toLowerCase()}
              </Text>
            </Pressable>
          </View>
        </ScrollView>
      </SafeAreaView>
    </ModalSheet>
  );
}

const styles = StyleSheet.create({
  sheet: {
    maxHeight: '92%',
    borderTopLeftRadius: RADIUS['2xl'],
    borderTopRightRadius: RADIUS['2xl'],
  },
  safeArea: { flexShrink: 1 },
  scroll: { flexGrow: 0 },
  content: { padding: SPACING.md, gap: SPACING.sm },
  title: { fontSize: 22, fontWeight: '700' },
  month: { fontSize: 17, fontWeight: '600', flex: 1, textAlign: 'center' },
  navigation: { flexDirection: 'row', alignItems: 'center', gap: SPACING.xs },
  arrow: {
    width: 44,
    height: 44,
    justifyContent: 'center',
    alignItems: 'center',
  },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: SPACING.sm },
  action: {
    flexGrow: 1,
    minHeight: 44,
    padding: SPACING.sm,
    borderRadius: RADIUS.lg,
    justifyContent: 'center',
    alignItems: 'center',
  },
  disabled: { opacity: 0.4 },
  actionText: { fontSize: 16, fontWeight: '600' },
});
