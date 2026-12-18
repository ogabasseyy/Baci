import { afterEach, expect, it, vi } from 'vitest';
import { continuityEnabled } from './continuity-enabled';

afterEach(() => vi.unstubAllEnvs());
it('requires a bare HTTPS origin and a key for this merchant', () => {
  vi.stubEnv(
    'EKAETTE_CONTINUITY_KEYS',
    JSON.stringify({ shop: 'k'.repeat(48) })
  );
  vi.stubEnv('EKAETTE_CONTINUITY_ORIGIN', 'https://voice.example.org');
  expect(continuityEnabled('shop')).toBe(true);
  expect(continuityEnabled('elsewhere')).toBe(false);
  for (const value of [
    'http://voice.example.org',
    'https://voice.example.org/path',
    '',
  ]) {
    vi.stubEnv('EKAETTE_CONTINUITY_ORIGIN', value);
    expect(continuityEnabled('shop')).toBe(false);
  }
});
