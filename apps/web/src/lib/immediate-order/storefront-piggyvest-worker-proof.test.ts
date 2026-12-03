import { createHmac, randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  createStorefrontPiggyvestWorkerProof,
  STOREFRONT_PIGGYVEST_WORKER_PROOF_VERSION,
} from './storefront-piggyvest-worker-proof';

describe('createStorefrontPiggyvestWorkerProof', () => {
  it('signs canonical request and fail payloads with HMAC-SHA256', () => {
    const issuedAt = '2026-12-03T05:00:00.000Z';
    const secret = randomBytes(16).toString('hex');
    const proof = createStorefrontPiggyvestWorkerProof({
      orderId: '11111111-1111-4111-8111-111111111111',
      trackingToken: '  tok-123  ',
      scope: 'fail',
      reference: ' BACI-PVINV-123 ',
      secret,
      issuedAt,
    });

    const expectedSig = createHmac('sha256', secret)
      .update(
        [
          STOREFRONT_PIGGYVEST_WORKER_PROOF_VERSION,
          'fail',
          '11111111-1111-4111-8111-111111111111',
          'tok-123',
          'BACI-PVINV-123',
          issuedAt,
        ].join('\n')
      )
      .digest('hex');

    expect(proof).toEqual({
      version: STOREFRONT_PIGGYVEST_WORKER_PROOF_VERSION,
      scope: 'fail',
      order_id: '11111111-1111-4111-8111-111111111111',
      tracking_token: 'tok-123',
      reference: 'BACI-PVINV-123',
      issued_at: issuedAt,
      signature: expectedSig,
    });
  });

  it('defaults reference to empty string for request scope', () => {
    const proof = createStorefrontPiggyvestWorkerProof({
      orderId: '11111111-1111-4111-8111-111111111111',
      trackingToken: 'tok-123',
      scope: 'request',
      secret: randomBytes(16).toString('hex'),
      issuedAt: '2026-12-03T05:00:00.000Z',
    });

    expect(proof.reference).toBe('');
    expect(proof.scope).toBe('request');
    expect(proof.signature).toMatch(/^[0-9a-f]{64}$/);
  });
});
