export { calendarMonthDays as oxygenBirthMonthDays } from '@/components/ui/calendar-month-days';
export { CALENDAR_MONTH_NAMES as OXYGEN_BIRTH_MONTHS } from '@/constants/calendar-month-names';

export function readOxygenBirthDate(
  value: string | undefined,
  today: Date
): Date | null {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const [year, month, day] = value.split('-').map(Number);
  const date = new Date(year, month - 1, day);
  if (
    year < 1900 ||
    date.getFullYear() !== year ||
    date.getMonth() !== month - 1 ||
    date.getDate() !== day ||
    date > today
  )
    return null;
  return date;
}

/** Display day first while keeping the persisted value in ISO format. */
export function oxygenBirthDateInput(value?: string): string {
  if (!value) return '';
  const [year, month, day] = value.split('-');
  return `${day}/${month}/${year}`;
}

export function formatOxygenBirthDateInput(value: string): string {
  const digits = value.replace(/\D/g, '').slice(0, 8);
  return [digits.slice(0, 2), digits.slice(2, 4), digits.slice(4, 8)]
    .filter(Boolean)
    .join('/');
}

export function parseOxygenBirthDateInput(
  value: string,
  today: Date
): string | undefined {
  if (!/^\d{2}\/\d{2}\/\d{4}$/.test(value)) return undefined;
  const [day, month, year] = value.split('/');
  const iso = `${year}-${month}-${day}`;
  return readOxygenBirthDate(iso, today) ? iso : undefined;
}
