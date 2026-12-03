import { expect, it } from 'vitest';
import { jumiaPreflightWorkerSchemas } from './preflight-worker';

it('preserves exact DB revision and expiry without treating precision as a number', () => {
  const value = {
    epochId: 'a4444444-4444-4444-8444-444444444444',
    grantRevision: '9223372036854775807',
    tokenExpiresAt: '2030-01-01T00:05:00.123456+00:00',
  };
  const output = jumiaPreflightWorkerSchemas.claimScopeSchema.parse(value);
  expect(output).toEqual(value);
  expect(
    Reflect.set(output, 'tokenExpiresAt', '2031-01-01T00:00:00+00:00')
  ).toBe(false);
});
