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
  });

  it('preserves short error codes and truncates oversized plain messages', () => {
    const longMsg = 'a'.repeat(300);
    const result = summarizeSlugLookupError({
      code: '57014',
      message: longMsg,
    });

    expect(result.code).toBe('57014');
    expect(result.message).toHaveLength(240);
  });
});
