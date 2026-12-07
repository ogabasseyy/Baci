import 'server-only';
import { createHmac } from 'node:crypto';

export const PAY_FOR_ME_CONTEXT_PROOF_VERSION = 'pay-for-me-context:v1';
export const PAY_FOR_ME_CONTEXT_PROOF_SCOPE = 'pay_for_me_payment_context';

export interface PayForMeContextProof {
  version: typeof PAY_FOR_ME_CONTEXT_PROOF_VERSION;
  scope: typeof PAY_FOR_ME_CONTEXT_PROOF_SCOPE;
  issued_at: string;
  signature: string;
}

/**
 * Signs a short-lived server-only HMAC proof verified inside
 * `private.pay_for_me_context_proof_valid` so direct anon/authenticated
 * PostgREST callers cannot call `get_pay_for_me_payment_context` to read
 * `paystack_subaccount_code` or pending gateway checkout URLs.
 */
export function createPayForMeContextProof(
  payload: {
    merchantSlug: string;
    token: string;
    issuedAt?: string;
  },
  options: { secret: string }
): PayForMeContextProof {
  const secret = options.secret.trim();
  if (!secret) {
    throw new Error('Missing Pay for Me context proof secret');
  }

  const issuedAt = payload.issuedAt ?? new Date().toISOString();
  const canonical = [
    PAY_FOR_ME_CONTEXT_PROOF_VERSION,
    PAY_FOR_ME_CONTEXT_PROOF_SCOPE,
    payload.merchantSlug.trim().toLowerCase(),
    payload.token.trim(),
    issuedAt,
  ].join('\n');

  const signature = createHmac('sha256', secret)
    .update(canonical)
    .digest('hex');

  return {
    version: PAY_FOR_ME_CONTEXT_PROOF_VERSION,
    scope: PAY_FOR_ME_CONTEXT_PROOF_SCOPE,
    issued_at: issuedAt,
    signature,
  };
}

export const PAY_FOR_ME_CD_COMPLETE_PROOF_VERSION = 'pay-for-me-cd-complete:v1';
export const PAY_FOR_ME_CD_COMPLETE_PROOF_SCOPE =
  'pay_for_me_credit_direct_client_completion';

export interface PayForMeClientCompletionProof {
  version: typeof PAY_FOR_ME_CD_COMPLETE_PROOF_VERSION;
  scope: typeof PAY_FOR_ME_CD_COMPLETE_PROOF_SCOPE;
  issued_at: string;
  signature: string;
}

/**
 * Signs a short-lived server-only HMAC proof verified inside
 * `private.pay_for_me_cd_completion_proof_valid` so direct anon PostgREST
 * callers cannot invoke `record_pay_for_me_credit_direct_client_completion`.
 */
export function createPayForMeClientCompletionProof(
  payload: {
    merchantSlug: string;
    token: string;
    checkoutTransactionId?: string | null;
    sessionId?: string | null;
    issuedAt?: string;
  },
  options: { secret: string }
): PayForMeClientCompletionProof {
  const secret = options.secret.trim();
  if (!secret) {
    throw new Error('Missing Pay for Me client completion proof secret');
  }

  const issuedAt = payload.issuedAt ?? new Date().toISOString();
  const canonical = [
    PAY_FOR_ME_CD_COMPLETE_PROOF_VERSION,
    PAY_FOR_ME_CD_COMPLETE_PROOF_SCOPE,
    payload.merchantSlug.trim().toLowerCase(),
    payload.token.trim(),
    (payload.checkoutTransactionId ?? '').trim(),
    (payload.sessionId ?? '').trim(),
    issuedAt,
  ].join('\n');

  const signature = createHmac('sha256', secret)
    .update(canonical)
    .digest('hex');

  return {
    version: PAY_FOR_ME_CD_COMPLETE_PROOF_VERSION,
    scope: PAY_FOR_ME_CD_COMPLETE_PROOF_SCOPE,
    issued_at: issuedAt,
    signature,
  };
}
