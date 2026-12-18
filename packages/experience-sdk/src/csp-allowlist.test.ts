import { describe, expect, it } from 'vitest';
import {
  defineCspAllowlist,
  MAX_CSP_ORIGINS_PER_DIRECTIVE,
  normalizeHttpsOrigin,
} from './csp-allowlist';

describe('defineCspAllowlist', () => {
  it('normalizes and deduplicates bare HTTPS origins across directives', () => {
    const allowlist = defineCspAllowlist({
      scriptOrigins: [
        'https://www.googletagmanager.com/',
        'HTTPS://www.googletagmanager.com',
      ],
      connectOrigins: ['https://www.google-analytics.com'],
      imgOrigins: ['https://images.unsplash.com/'],
    });
    expect(allowlist).toEqual({
      scriptOrigins: ['https://www.googletagmanager.com'],
      connectOrigins: ['https://www.google-analytics.com'],
      imgOrigins: ['https://images.unsplash.com'],
    });
  });

  it('rejects non-HTTPS, wildcard, credentialed, or path-qualified origins', () => {
    for (const invalid of [
      'http://images.unsplash.com',
      'https://*.unsplash.com',
      'https://user:pass@images.unsplash.com',
      'https://images.unsplash.com/photo',
      'https://images.unsplash.com?x=1',
      'https://images.unsplash.com#frag',
      'data:image/png;base64,abc',
      '',
    ]) {
      expect(() => normalizeHttpsOrigin(invalid)).toThrow();
    }
  });

  it('enforces the 16-origin per-directive ceiling', () => {
    const tooMany = Array.from(
      { length: MAX_CSP_ORIGINS_PER_DIRECTIVE + 1 },
      (_, idx) => `https://cdn-${idx}.example.com`
    );
    expect(() => defineCspAllowlist({ imgOrigins: tooMany })).toThrow(
      /exceeds maximum/
    );
  });
});
