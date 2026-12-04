import { formatDateTimeDisplay } from '@/components/ui/format-date-time-display';

const lagosScheduleTime = new Intl.DateTimeFormat('en-GB', {
  day: '2-digit',
  hour: '2-digit',
  hourCycle: 'h23',
  minute: '2-digit',
  month: '2-digit',
  second: '2-digit',
  timeZone: 'Africa/Lagos',
  year: 'numeric',
});

export function formatSantaScheduleTime(timestamp?: string) {
  if (!timestamp) return null;
  const instant = new Date(timestamp);
  if (!Number.isFinite(instant.getTime())) return null;

  const { year, month, day, hour, minute, second } = Object.fromEntries(
    lagosScheduleTime
      .formatToParts(instant)
      .map(({ type, value }) => [type, value])
  );
  const fraction = /\.(\d+)/.exec(timestamp)?.[1]?.replace(/0+$/, '');
  // A midnight boundary is already described by the calendar-day schedule.
  if (hour === '00' && minute === '00' && second === '00' && !fraction)
    return null;

  const date = formatDateTimeDisplay(`${year}-${month}-${day}`, 'date');
  const time = formatDateTimeDisplay(`${hour}:${minute}`, 'time');
  if (date === '—' || time === '—') return null;
  const [clock, period] = time.split(' ');
  const seconds = second === '00' && !fraction ? '' : `:${second}`;
  return `${date} at ${clock}${seconds}${fraction ? `.${fraction}` : ''} ${period} Lagos time`;
}

export function formatSantaOpeningMessage(opensAt?: string, opensOn?: string) {
  const time = formatSantaScheduleTime(opensAt);
  if (time) return `The challenge opens on ${time}.`;
  const date = opensOn && formatDateTimeDisplay(opensOn, 'date');
  return date && date !== '—'
    ? `The challenge opens on ${date}, Lagos time.`
    : 'The challenge hasn’t opened yet.';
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
