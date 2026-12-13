import { afterEach, expect, it, vi } from 'vitest';
import { continuitySubject } from './continuity-subject';

afterEach(() => vi.unstubAllEnvs());
it('canonicalizes only confirmed international numbers and scopes them by store', () => {
  const key = 'a'.repeat(48);
  vi.stubEnv('EKAETTE_CONTINUITY_PILOTS', undefined);
  vi.stubEnv(
    'EKAETTE_CONTINUITY_KEYS',
    JSON.stringify({ shop: key, other: key })
  );
  const user = { phone: '12025550123', phone_confirmed_at: '2026-01-01' };
  const subject = continuitySubject('shop', user);
  expect(subject).toMatch(/^[a-f0-9]{64}$/);
  expect(continuitySubject('shop', { ...user, phone: `+${user.phone}` })).toBe(
    subject
  );
  expect(continuitySubject('other', user)).not.toBe(subject);
  expect(continuitySubject('shop', { phone: user.phone })).toBeUndefined();
  expect(continuitySubject('shop', { ...user, phone: '0123' })).toBeUndefined();
});
