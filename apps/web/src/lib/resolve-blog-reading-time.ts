import { calculateReadingTime } from './blog-utils';

export function resolveBlogReadingTimeMinutes({
  content,
  reading_time_minutes,
  word_count,
}: {
  content?: unknown;
  reading_time_minutes?: number | null;
  word_count?: number | null;
}): number | null {
  if (
    typeof reading_time_minutes === 'number' &&
    Number.isFinite(reading_time_minutes) &&
    reading_time_minutes > 0
  ) {
    return Math.round(reading_time_minutes);
  }

  if (
    typeof word_count === 'number' &&
    Number.isFinite(word_count) &&
    word_count > 0
  ) {
    return Math.max(1, Math.ceil(word_count / 200));
  }

  if (typeof content === 'string' && content.trim().length > 0) {
    const computed = calculateReadingTime(content);
    return computed > 0 ? computed : null;
  }

  return null;
}
