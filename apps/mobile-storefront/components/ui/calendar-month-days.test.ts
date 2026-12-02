import { calendarMonthDays } from './calendar-month-days';

it('keeps a Monday-first six-week grid for five- and six-row months', () => {
  const leapFebruary = calendarMonthDays(2024, 1);
  const sixWeekMonth = calendarMonthDays(2026, 2);

  expect(leapFebruary).toHaveLength(42);
  expect(leapFebruary.slice(0, 5)).toEqual([null, null, null, 1, 2]);
  expect(leapFebruary.filter(Boolean).at(-1)).toBe(29);
  expect(sixWeekMonth).toHaveLength(42);
  expect(sixWeekMonth[36]).toBe(31);
});
