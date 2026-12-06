import 'server-only';
import { createHmac } from 'node:crypto';

export const PAY_FOR_ME_TX_PROOF_VERSION = 'pay-for-me-tx:v1';
export const PAY_FOR_ME_TX_PROOF_SCOPE = 'pay_for_me_transaction';

export interface PayForMeTxProofPayload {
  orderId: string;
  merchantId: string;
  gateway: string;
  reference: string;
  amount: number;
  currency: string;
  platformFee: number;
  merchantAmount: number;
  expectedSessionAmount?: number | string | null;
  expectedSessionCurrency?: string | null;
  issuedAt?: string;
}

export interface PayForMeTxProof {
  version: typeof PAY_FOR_ME_TX_PROOF_VERSION;
  scope: typeof PAY_FOR_ME_TX_PROOF_SCOPE;
  issued_at: string;
  signature: string;
}

function formatNumericFixed2(value: number): string {
  const safe = Number.isFinite(value) ? value : 0;
  return safe.toFixed(2);
}

/**
 * Signs a short-lived server-only HMAC proof verified inside
 * `private.pay_for_me_tx_proof_valid` so user-facing Pay-for-Me payment
 * initialization runs on the normal Supabase client without `service_role`
 * while preventing direct anon PostgREST transaction forgery.
 */
export function createPayForMeTxProof(
  payload: PayForMeTxProofPayload,
  options: { secret: string }
): PayForMeTxProof {
  const secret = options.secret.trim();
  if (!secret) {
    throw new Error('Missing Pay for Me transaction proof secret');
  }

  const issuedAt = payload.issuedAt ?? new Date().toISOString();
  const expectedSessionAmount =
    payload.expectedSessionAmount != null
      ? String(payload.expectedSessionAmount)
      : '';
  const expectedSessionCurrency = payload.expectedSessionCurrency ?? '';

  const canonical = [
    PAY_FOR_ME_TX_PROOF_VERSION,
    PAY_FOR_ME_TX_PROOF_SCOPE,
    payload.orderId,
    payload.merchantId,
    payload.gateway.trim().toLowerCase(),
    payload.reference.trim(),
    formatNumericFixed2(payload.amount),
    payload.currency.trim().toUpperCase(),
    formatNumericFixed2(payload.platformFee),
    formatNumericFixed2(payload.merchantAmount),
    expectedSessionAmount,
    expectedSessionCurrency,
    issuedAt,
  ].join('\n');

  const signature = createHmac('sha256', secret)
    .update(canonical)
    .digest('hex');

  return {
    version: PAY_FOR_ME_TX_PROOF_VERSION,
    scope: PAY_FOR_ME_TX_PROOF_SCOPE,
    issued_at: issuedAt,
    signature,
  };
}
