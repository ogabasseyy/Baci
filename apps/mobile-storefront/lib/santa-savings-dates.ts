import { formatDateTimeDisplay } from '@/components/ui/format-date-time-display';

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
