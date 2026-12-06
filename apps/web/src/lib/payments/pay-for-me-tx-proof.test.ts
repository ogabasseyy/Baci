import { createHmac } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import {
  createPayForMeTxProof,
  PAY_FOR_ME_TX_PROOF_SCOPE,
  PAY_FOR_ME_TX_PROOF_VERSION,
} from './pay-for-me-tx-proof';

describe('createPayForMeTxProof', () => {
  it('signs canonical transaction fields deterministically matching SQL verifier', () => {
    const issuedAt = '2026-12-06T20:00:00.000Z';
    const secret = 'test-vault-secret-0123456789abcdef';
    const proof = createPayForMeTxProof(
      {
        orderId: 'order-1',
        merchantId: 'merchant-1',
        gateway: 'Paystack',
        reference: 'BAC-123456',
        amount: 150000,
        currency: 'ngn',
        platformFee: 2050,
        merchantAmount: 147950,
        issuedAt,
      },
      { secret }
    );

    const expectedCanonical = [
      PAY_FOR_ME_TX_PROOF_VERSION,
      PAY_FOR_ME_TX_PROOF_SCOPE,
      'order-1',
      'merchant-1',
      'paystack',
      'BAC-123456',
      '150000.00',
      'NGN',
      '2050.00',
      '147950.00',
      '',
      '',
      issuedAt,
    ].join('\n');

    expect(proof.signature).toBe(
      createHmac('sha256', secret).update(expectedCanonical).digest('hex')
    );
    expect(proof.version).toBe(PAY_FOR_ME_TX_PROOF_VERSION);
    expect(proof.scope).toBe(PAY_FOR_ME_TX_PROOF_SCOPE);
  });

  it('throws when secret is blank', () => {
    expect(() =>
      createPayForMeTxProof(
        {
          orderId: 'o1',
          merchantId: 'm1',
          gateway: 'paystack',
          reference: 'ref',
          amount: 100,
          currency: 'NGN',
          platformFee: 0,
          merchantAmount: 100,
        },
        { secret: '   ' }
      )
    ).toThrow('Missing Pay for Me transaction proof secret');
  });
});
