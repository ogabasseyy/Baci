import { formatDateTimeDisplay } from '@/components/ui/format-date-time-display';

const lagosClosingTime = new Intl.DateTimeFormat('en-GB', {
  day: '2-digit',
  hour: '2-digit',
  hourCycle: 'h23',
  minute: '2-digit',
  month: '2-digit',
  second: '2-digit',
  timeZone: 'Africa/Lagos',
  year: 'numeric',
});

export function formatSantaClosingTime(closesAt?: string) {
  if (!closesAt) return null;
  const cutoff = new Date(closesAt);
  if (!Number.isFinite(cutoff.getTime())) return null;

  const { year, month, day, hour, minute, second } = Object.fromEntries(
    lagosClosingTime
      .formatToParts(cutoff)
      .map(({ type, value }) => [type, value])
  );
  const fraction = /\.(\d+)/.exec(closesAt)?.[1]?.replace(/0+$/, '');
  // An exact midnight makes the previous calendar day the last full day.
  if (hour === '00' && minute === '00' && second === '00' && !fraction)
    return null;

  const date = formatDateTimeDisplay(`${year}-${month}-${day}`, 'date');
  const time = formatDateTimeDisplay(`${hour}:${minute}`, 'time');
  if (date === '—' || time === '—') return null;
  const [clock, period] = time.split(' ');
  const seconds = second === '00' && !fraction ? '' : `:${second}`;
  return `${date} at ${clock}${seconds}${fraction ? `.${fraction}` : ''} ${period} Lagos time`;
}

export function formatSantaCampaignRange(opensOn?: string, deadline?: string) {
  if (!opensOn || !deadline || opensOn > deadline) return null;

  const start = formatDateTimeDisplay(opensOn, 'date');
  const end = formatDateTimeDisplay(deadline, 'date');
  if (start === '—' || end === '—') return null;
  if (opensOn === deadline) return start;

  return opensOn.slice(0, 7) === deadline.slice(0, 7)
    ? `${start.split(' ')[0]}–${end}`
    : `${start}–${end}`;
}
