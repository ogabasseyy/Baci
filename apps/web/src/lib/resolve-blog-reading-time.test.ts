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

  it('falls back to HTML string or TipTap JSON content when reading_time_minutes and word_count are empty', () => {
    const fourHundredWords = Array.from({ length: 400 }, () => 'phone').join(
      ' '
    );
    expect(
      resolveBlogReadingTimeMinutes({
        content: `<p>${fourHundredWords}</p>`,
        reading_time_minutes: null,
        word_count: null,
      })
    ).toBe(2);

    expect(
      resolveBlogReadingTimeMinutes({
        content: {
          type: 'doc',
          content: [
            {
              type: 'paragraph',
              content: [{ type: 'text', text: fourHundredWords }],
            },
          ],
        },
        reading_time_minutes: null,
        word_count: null,
      })
    ).toBe(2);

    const twentyOneTenWordParagraphs = {
      type: 'doc',
      content: Array.from({ length: 21 }, () => ({
        type: 'paragraph',
        content: [
          {
            type: 'text',
            text: Array.from({ length: 10 }, () => 'word').join(' '),
          },
        ],
      })),
    };
    expect(
      resolveBlogReadingTimeMinutes({
        content: JSON.stringify(twentyOneTenWordParagraphs),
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
