import { afterEach, expect, it, vi } from 'vitest';
import { mobileRelayPolicy } from './relay-policy';

afterEach(() => {
  vi.unstubAllEnvs();
});
const request = new Request('https://usebaci.com');
const input = { merchantId: 'orbit', action: 'inspect' };

it('relays only eligible actions for the enabled store', () => {
  vi.stubEnv('BUILDER_PRIVATE_PILOT', '0');
  vi.stubEnv('BACI_MOBILE_PREVIEW_MERCHANT_ID', 'orbit');
  expect(mobileRelayPolicy(request, input, undefined)).toBe('relay');
  expect(
    mobileRelayPolicy(request, { ...input, merchantId: 'other' }, undefined)
  ).toBe('local');
  expect(
    mobileRelayPolicy(request, { ...input, action: 'rewrite' }, undefined)
  ).toBe('local');
});
it('rejects other stores and never relays back from a pilot without its runtime', () => {
  vi.stubEnv('BUILDER_PRIVATE_PILOT', '1');
  vi.stubEnv('BACI_MOBILE_PREVIEW_MERCHANT_ID', 'orbit');
  expect(
    mobileRelayPolicy(request, { ...input, merchantId: 'other' }, undefined)
  ).toMatchObject({ status: 403 });
  expect(mobileRelayPolicy(request, input, undefined)).toMatchObject({
    status: 503,
  });
});
