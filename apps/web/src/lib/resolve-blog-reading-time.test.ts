import { describe, expect, it } from 'vitest';
import { resolveBlogReadingTimeMinutes } from './resolve-blog-reading-time';

describe('resolveBlogReadingTimeMinutes', () => {
  it('returns positive stored reading_time_minutes unchanged', () => {
    expect(
      resolveBlogReadingTimeMinutes({
        reading_time_minutes: 7,
        word_count: 2000,
      })
    ).toBe(7);
  });

  it('derives reading time at 200 wpm when reading_time_minutes is null or 0 and word_count is positive', () => {
    expect(
      resolveBlogReadingTimeMinutes({
        reading_time_minutes: null,
        word_count: 1755,
      })
    ).toBe(9);
    expect(
      resolveBlogReadingTimeMinutes({
        reading_time_minutes: 0,
        word_count: 1892,
      })
    ).toBe(10);
  });

  it('falls back to content word count when both reading_time_minutes and word_count are empty', () => {
    const fourHundredWords = `<p>${Array.from({ length: 400 }, () => 'phone').join(' ')}</p>`;
    expect(
      resolveBlogReadingTimeMinutes({
        content: fourHundredWords,
        reading_time_minutes: null,
        word_count: null,
      })
    ).toBe(2);
    expect(
      resolveBlogReadingTimeMinutes({
        content: null,
        reading_time_minutes: null,
        word_count: null,
      })
    ).toBeNull();
  });
});
