import Ionicons from '@react-native-vector-icons/ionicons';
import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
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
  onClose: () => void;
  onSelect: (value: string) => void;
};

export function CalendarDateSheet({
  colors,
  initialDate,
  label,
  onClose,
  onSelect,
}: Props) {
  const [visibleMonth, setVisibleMonth] = useState(
    () => new Date(initialDate.getFullYear(), initialDate.getMonth(), 1)
  );
  const [selection, setSelection] = useState(() =>
    calendarDateValue(
      initialDate.getFullYear(),
      initialDate.getMonth(),
      initialDate.getDate()
    )
  );
  const year = visibleMonth.getFullYear();
  const month = visibleMonth.getMonth();

  function moveMonth(direction: number) {
    setVisibleMonth(new Date(year, month + direction, 1));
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
              style={styles.arrow}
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
              style={styles.arrow}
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
              onPress={() => onSelect(selection)}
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
  actionText: { fontSize: 16, fontWeight: '600' },
});
