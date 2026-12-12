import { expect, it } from 'vitest';
import { compareJumiaPreflightUtcExpiry as compare } from './jumia-preflight-utc-expiry';

it('orders adjacent SQL microseconds even beyond safe numeric microseconds', () => {
  const earlier = '9999-12-31T23:59:59.123456+00:00';
  const later = '9999-12-31T23:59:59.123457+00:00';
  expect(compare(earlier, later)).toBeLessThan(0);
  expect(compare(later, earlier)).toBeGreaterThan(0);
});

it('compares equivalent canonical UTC representations by instant', () => {
  expect(
    compare('2030-01-02T03:04:05.120000+00:00', '2030-01-02T03:04:05.12Z')
  ).toBe(0);
});

it.each([
  '2030-02-30T03:04:05Z',
  '2030-01-02T03:04:05.0000001+00:00',
  '2030-01-02T03:04:05+01:00',
  '0000-01-02T03:04:05Z',
])('reports an invalid canonical UTC expiry for %s', (invalid) => {
  expect(compare('2030-01-02T03:04:05Z', invalid)).toBeNaN();
});
