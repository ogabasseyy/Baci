import { describe, expect, it } from 'vitest';
import { summarizeSlugLookupError } from './sanitize-slug-cache-error';

describe('summarizeSlugLookupError', () => {
  it('replaces Cloudflare HTML error documents with a concise summary', () => {
    const html =
      '<!DOCTYPE html>\n<!--[if lt IE 7]><html><head><title>supabase.co | 502: Bad gateway</title></head><body><h1>Bad gateway</h1></body></html>';

    expect(summarizeSlugLookupError({ message: html })).toEqual({
      message: 'Upstream HTML error: supabase.co | 502: Bad gateway',
    });
    expect(
      summarizeSlugLookupError(new Error('<html><body>500</body></html>'))
    ).toEqual({
      message: 'Upstream HTML error response',
    });
    expect(
      summarizeSlugLookupError(
        new Error(
          '\uFEFF<!-- cloudflare edge -->\n<!DOCTYPE html><html><head><title>502 Bad Gateway</title></head></html>'
        )
      )
    ).toEqual({
      message: 'Upstream HTML error: 502 Bad Gateway',
    });
  });

  it('preserves bounded PostgREST code, details, and hint with collapsed whitespace', () => {
    const longMsg = 'a'.repeat(300);
    const result = summarizeSlugLookupError({
      code: '57014',
      message: `line 1\n  ${longMsg}`,
      details: 'Statement\n  exceeded\ttimeout',
      hint: 'Check\n  query index',
    });

    expect(result.code).toBe('57014');
    expect(result.message).toHaveLength(240);
    expect(result.message).not.toContain('\n');
    expect(result.details).toBe('Statement exceeded timeout');
    expect(result.hint).toBe('Check query index');
  });
});
