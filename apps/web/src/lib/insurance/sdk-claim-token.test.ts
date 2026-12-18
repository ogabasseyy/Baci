// @vitest-environment node

import { randomBytes } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';

const secretHolder = vi.hoisted(() => ({ value: '' }));

vi.mock('@/lib/insurance/config', () => ({
  getInsuranceSdkClaimSecret: () => secretHolder.value,
  getMyCoverGadgetProductId: () => 'eec0711c-1e4a-453b-a26c-2726e0a1a7cc',
  getMyCoverLaptopProductId: () => '5776bfc5-a387-4980-8ca4-708c0f083314',
}));

import type { InsurancePolicyDbRow } from './customer-insurance-types';
import {
  mintSdkClaimTokenForPolicy,
  resolveAllowedSdkClaimProductId,
  signSdkClaimToken,
  verifySdkClaimToken,
} from './sdk-claim-token';

describe('sdk-claim-token', () => {
  it('encrypts and verifies a claim token without exposing decodable PII', () => {
    const secret = randomBytes(32).toString('hex');
    secretHolder.value = secret;
    const nowMs = Date.UTC(2026, 11, 7, 12, 0, 0);

    const token = signSdkClaimToken(
      {
        productId: 'eec0711c-1e4a-453b-a26c-2726e0a1a7cc',
        policyNumber: 'MC-POL-77',
        email: 'ada@example.com',
      },
      { nowMs, secret }
    );

    expect(token).toBeTruthy();
    expect(token?.startsWith('v2.')).toBe(true);
    expect(token).not.toContain('MC-POL-77');
    expect(token).not.toContain('ada@example.com');
    const ciphertextSegment = token?.split('.')[2] ?? '';
    expect(
      Buffer.from(ciphertextSegment, 'base64url').toString('utf8')
    ).not.toContain('ada@example.com');

    const secondToken = signSdkClaimToken(
      {
        productId: 'eec0711c-1e4a-453b-a26c-2726e0a1a7cc',
        policyNumber: 'MC-POL-77',
        email: 'ada@example.com',
      },
      { nowMs, secret }
    );
    expect(secondToken).not.toBe(token);

    expect(
      verifySdkClaimToken(token, { nowMs: nowMs + 60_000, secret })
    ).toEqual({
      productId: 'eec0711c-1e4a-453b-a26c-2726e0a1a7cc',
      policyNumber: 'MC-POL-77',
      email: 'ada@example.com',
    });
    expect(
      verifySdkClaimToken(token, { nowMs: nowMs + 301_000, secret })
    ).toBeNull();
  });

  it('rejects unallowlisted product ids, tampered ciphertexts/tags, wrong secret, and expired tokens', () => {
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

    const [prefix, iv, ciphertext, tag] = (token ?? '').split('.');
    const tamperedTag = `${prefix}.${iv}.${ciphertext}.${Buffer.alloc(16, 0).toString('base64url')}`;
    const tamperedCipher = `${prefix}.${iv}.${Buffer.from('tampered').toString('base64url')}.${tag}`;
    expect(verifySdkClaimToken(tamperedTag, { nowMs, secret })).toBeNull();
    expect(verifySdkClaimToken(tamperedCipher, { nowMs, secret })).toBeNull();
    expect(
      verifySdkClaimToken(token, {
        nowMs,
        secret: randomBytes(32).toString('hex'),
      })
    ).toBeNull();
    expect(
      verifySdkClaimToken(token, { nowMs: nowMs + 121_000, secret })
    ).toBeNull();
  });

  it('blocks minting SDK claim tokens when pre-loss inspection failed even without links', () => {
    const secret = randomBytes(32).toString('hex');
    secretHolder.value = secret;
    const now = new Date('2026-12-07T12:00:00.000Z');
    const basePolicy: InsurancePolicyDbRow = {
      id: 'pol-1',
      mycover_policy_number: 'MC-POL-77',
      mycover_product_id: 'eec0711c-1e4a-453b-a26c-2726e0a1a7cc',
      status: 'active',
      policy_start_date: '2026-12-01T00:00:00.000Z',
      policy_expiry_date: '2027-06-01T00:00:00.000Z',
      provider_name: 'MyCover.ai',
      policy_type: 'gadget',
      claim_status: null,
      claim_stage: null,
      claim_progress: null,
      claim_comment: null,
      claim_link: null,
      inspection_link: null,
      inspection_status: 'failed',
      certificate_url: null,
      customer_email: 'ada@example.com',
      premium_amount: 5000,
      coverage_amount: 100000,
      items_insured: null,
      activation_failure_reason: null,
      created_at: '2026-12-01T00:00:00.000Z',
    };

    expect(
      mintSdkClaimTokenForPolicy(basePolicy, {
        orderDelivered: true,
        now,
      })
    ).toBeNull();

    const completedToken = mintSdkClaimTokenForPolicy(
      { ...basePolicy, inspection_status: 'completed' },
      { orderDelivered: true, now }
    );
    expect(completedToken).toBeTruthy();
  });
});
