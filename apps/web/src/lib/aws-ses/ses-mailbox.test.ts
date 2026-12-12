import { describe, expect, it } from 'vitest';
import { formatSesMailbox } from './ses-mailbox';

describe('formatSesMailbox', () => {
  it('keeps simple names and excludes header separators from addresses', () => {
    expect(formatSesMailbox(' hello@example.com\r\n', 'Ada Lovelace')).toBe(
      'Ada Lovelace <hello@example.com>'
    );
    expect(formatSesMailbox(' hello@example.com ')).toBe('hello@example.com');
  });

  it('quotes punctuation and escapes quotes and backslashes', () => {
    expect(formatSesMailbox('hello@example.com', 'Shop, "A"\\B')).toBe(
      '"Shop, \\"A\\"\\\\B" <hello@example.com>'
    );
  });

  it('keeps MIME encoded words within the length limit and UTF-8 boundaries', () => {
    const name = 'é🙂'.repeat(24);
    const formatted = formatSesMailbox('hello@example.com', name);
    const words = formatted.slice(0, -' <hello@example.com>'.length).split(' ');

    expect(words.every((word) => word.length <= 75)).toBe(true);
    expect(
      words
        .map((word) =>
          Buffer.from(word.slice(10, -2), 'base64').toString('utf8')
        )
        .join('')
    ).toBe(name);
  });
});
