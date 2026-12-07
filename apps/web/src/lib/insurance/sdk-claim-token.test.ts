// @vitest-environment node

import { randomBytes } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';

const secretHolder = vi.hoisted(() => ({ value: '' }));

vi.mock('@/env', () => ({
  getInsuranceSdkClaimSecret: () => secretHolder.value,
  getMyCoverGadgetProductId: () => 'eec0711c-1e4a-453b-a26c-2726e0a1a7cc',
  getMyCoverLaptopProductId: () => '5776bfc5-a387-4980-8ca4-708c0f083314',
}));

import {
  resolveAllowedSdkClaimProductId,
  signSdkClaimToken,
  verifySdkClaimToken,
} from './sdk-claim-token';

describe('sdk-claim-token', () => {
  it('signs and verifies a claim token for an allowlisted product id', () => {
    const secret = randomBytes(32).toString('hex');
    secretHolder.value = secret;
    const nowMs = Date.UTC(2026, 11, 7, 12, 0, 0);

    const token = signSdkClaimToken(
      {
        productId: 'eec0711c-1e4a-453b-a26c-2726e0a1a7cc',
        policyNumber: 'MC-POL-77',
        email: 'ada@example.com',
      },
      { nowMs, ttlSeconds: 600, secret }
    );

    expect(token).toBeTruthy();
    expect(
      verifySdkClaimToken(token, { nowMs: nowMs + 60_000, secret })
    ).toEqual({
      productId: 'eec0711c-1e4a-453b-a26c-2726e0a1a7cc',
      policyNumber: 'MC-POL-77',
      email: 'ada@example.com',
    });
  });

  it('rejects unallowlisted product ids, tampered tokens, and expired tokens', () => {
    const secret = randomBytes(32).toString('hex');
    secretHolder.value = secret;
    const nowMs = Date.UTC(2026, 11, 7, 12, 0, 0);

    expect(
      resolveAllowedSdkClaimProductId('00000000-0000-4000-8000-000000000000')
    ).toBeNull();
    expect(
      signSdkClaimToken(
        { productId: '00000000-0000-4000-8000-000000000000' },
        { secret }
      )
    ).toBeNull();

    const token = signSdkClaimToken(
      { productId: '5776bfc5-a387-4980-8ca4-708c0f083314' },
      { nowMs, ttlSeconds: 120, secret }
    );
    expect(token).toBeTruthy();

    const tampered = `${token?.split('.')[0]}.${'0'.repeat(64)}`;
    expect(verifySdkClaimToken(tampered, { nowMs, secret })).toBeNull();
    expect(
      verifySdkClaimToken(token, { nowMs: nowMs + 121_000, secret })
    ).toBeNull();
  });
});
