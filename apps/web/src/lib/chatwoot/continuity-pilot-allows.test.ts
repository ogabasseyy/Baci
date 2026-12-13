import { afterEach, expect, it, vi } from 'vitest';
import { pilotAllows } from './continuity-pilot-allows';

afterEach(() => vi.unstubAllEnvs());
it('rejects malformed, expired and mismatched pilot grants', () => {
  const now = Math.floor(Date.now() / 1000);
  const subject = 'b'.repeat(64);
  vi.stubEnv(
    'EKAETTE_CONTINUITY_PILOTS',
    JSON.stringify({ shop: { subject, expires: now + 300 } })
  );
  expect(pilotAllows('shop', subject)).toBe(true);
  expect(pilotAllows('shop', 'a'.repeat(64))).toBe(false);
  expect(pilotAllows('other', subject)).toBe(false);
  for (const raw of [
    '{',
    'null',
    JSON.stringify({ shop: { subject, expires: now - 1 } }),
  ]) {
    vi.stubEnv('EKAETTE_CONTINUITY_PILOTS', raw);
    expect(pilotAllows('shop', subject)).toBe(false);
  }
});
