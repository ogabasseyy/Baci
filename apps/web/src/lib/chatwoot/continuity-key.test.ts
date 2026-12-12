import { afterEach, expect, it, vi } from 'vitest';
import { keyFor } from './continuity-key';

afterEach(() => vi.unstubAllEnvs());
it('requires a merchant-specific printable secret of the expected length', () => {
  const key = 'a'.repeat(48);
  vi.stubEnv('EKAETTE_CONTINUITY_KEYS', JSON.stringify({ shop: key }));
  expect(keyFor('shop')).toBe(key);
  expect(keyFor('elsewhere')).toBeNull();
  for (const raw of [
    '{',
    '[]',
    'null',
    JSON.stringify({ shop: 'short' }),
    JSON.stringify({ shop: `${key} ` }),
  ]) {
    vi.stubEnv('EKAETTE_CONTINUITY_KEYS', raw);
    expect(keyFor('shop')).toBeNull();
  }
});
