/** Fixed six-week grid, Monday first, so month changes do not shift the sheet. */
export function calendarMonthDays(
  year: number,
  month: number
): (number | null)[] {
  const offset = (new Date(year, month, 1).getDay() + 6) % 7;
  const count = new Date(year, month + 1, 0).getDate();
  return Array.from({ length: 42 }, (_, index) =>
    index >= offset && index < offset + count ? index - offset + 1 : null
  );
}
