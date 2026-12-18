import { calendarDateValue } from './calendar-date-value';

it('formats a zero-based month and local day as an ISO calendar date', () => {
  expect(calendarDateValue(2026, 0, 2)).toBe('2026-01-02');
  expect(calendarDateValue(2026, 11, 31)).toBe('2026-12-31');
});
