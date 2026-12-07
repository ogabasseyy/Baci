import 'server-only';
import { createHmac } from 'node:crypto';

export const PAY_FOR_ME_TX_PROOF_VERSION = 'pay-for-me-tx:v1';
export const PAY_FOR_ME_TX_PROOF_SCOPE = 'pay_for_me_transaction';
export const PAY_FOR_ME_CONFIRM_PROOF_VERSION = 'pay-for-me-confirm:v1';
export const PAY_FOR_ME_CONFIRM_PROOF_SCOPE = 'pay_for_me_provider_confirm';
export const PAY_FOR_ME_FAIL_PROOF_VERSION = 'pay-for-me-fail:v1';
export const PAY_FOR_ME_FAIL_PROOF_SCOPE = 'pay_for_me_provider_failed';
export const PAY_FOR_ME_DVA_CLAIM_PROOF_VERSION = 'pay-for-me-dva-claim:v1';
export const PAY_FOR_ME_DVA_CLAIM_PROOF_SCOPE = 'pay_for_me_dva_claim';
export const PAY_FOR_ME_CREDIT_DIRECT_PROOF_VERSION = 'pay-for-me-cd:v1';
export const PAY_FOR_ME_CREDIT_DIRECT_PROOF_SCOPE =
  'pay_for_me_credit_direct_session';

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

export interface PayForMeConfirmProof {
  version: typeof PAY_FOR_ME_CONFIRM_PROOF_VERSION;
  scope: typeof PAY_FOR_ME_CONFIRM_PROOF_SCOPE;
  issued_at: string;
  signature: string;
}

/**
 * Signs a short-lived server-only HMAC proof verified inside
 * `private.pay_for_me_confirm_proof_valid` so only server-verified gateway
 * callbacks can mark a Pay-for-Me payment as `guest_provider_confirmed`.
 */
export function createPayForMeConfirmProof(
  payload: {
    token: string;
    gatewayReference: string;
    issuedAt?: string;
  },
  options: { secret: string }
): PayForMeConfirmProof {
  const secret = options.secret.trim();
  if (!secret) {
    throw new Error('Missing Pay for Me confirmation proof secret');
  }

  const issuedAt = payload.issuedAt ?? new Date().toISOString();
  const canonical = [
    PAY_FOR_ME_CONFIRM_PROOF_VERSION,
    PAY_FOR_ME_CONFIRM_PROOF_SCOPE,
    payload.token.trim(),
    payload.gatewayReference.trim(),
    issuedAt,
  ].join('\n');

  const signature = createHmac('sha256', secret)
    .update(canonical)
    .digest('hex');

  return {
    version: PAY_FOR_ME_CONFIRM_PROOF_VERSION,
    scope: PAY_FOR_ME_CONFIRM_PROOF_SCOPE,
    issued_at: issuedAt,
    signature,
  };
}

export interface PayForMeFailProof {
  version: typeof PAY_FOR_ME_FAIL_PROOF_VERSION;
  scope: typeof PAY_FOR_ME_FAIL_PROOF_SCOPE;
  issued_at: string;
  signature: string;
}

/**
 * Signs a short-lived server-only HMAC proof verified inside
 * `private.pay_for_me_fail_proof_valid` so only server-verified terminal
 * gateway failures (`failed`/`abandoned`/`reversed`) can retire a pending
 * Pay-for-Me payment slot before inviting a retry.
 */
export function createPayForMeFailProof(
  payload: {
    token: string;
    gatewayReference: string;
    terminalStatus: 'failed' | 'abandoned' | 'reversed';
    issuedAt?: string;
  },
  options: { secret: string }
): PayForMeFailProof {
  const secret = options.secret.trim();
  if (!secret) {
    throw new Error('Missing Pay for Me failure proof secret');
  }

  const issuedAt = payload.issuedAt ?? new Date().toISOString();
  const canonical = [
    PAY_FOR_ME_FAIL_PROOF_VERSION,
    PAY_FOR_ME_FAIL_PROOF_SCOPE,
    payload.token.trim(),
    payload.gatewayReference.trim(),
    payload.terminalStatus.trim().toLowerCase(),
    issuedAt,
  ].join('\n');

  const signature = createHmac('sha256', secret)
    .update(canonical)
    .digest('hex');

  return {
    version: PAY_FOR_ME_FAIL_PROOF_VERSION,
    scope: PAY_FOR_ME_FAIL_PROOF_SCOPE,
    issued_at: issuedAt,
    signature,
  };
}

export interface PayForMeDvaClaimProof {
  version: typeof PAY_FOR_ME_DVA_CLAIM_PROOF_VERSION;
  scope: typeof PAY_FOR_ME_DVA_CLAIM_PROOF_SCOPE;
  issued_at: string;
  signature: string;
}

/**
 * Signs a short-lived server-only HMAC proof verified inside
 * `private.pay_for_me_dva_claim_proof_valid` to serialize order-level Paystack
 * DVA provisioning across concurrent Pay-for-Me requests.
 */
export function createPayForMeDvaClaimProof(
  payload: {
    token: string;
    claimId: string;
    release?: boolean;
    issuedAt?: string;
  },
  options: { secret: string }
): PayForMeDvaClaimProof {
  const secret = options.secret.trim();
  if (!secret) {
    throw new Error('Missing Pay for Me DVA claim proof secret');
  }

  const issuedAt = payload.issuedAt ?? new Date().toISOString();
  const canonical = [
    PAY_FOR_ME_DVA_CLAIM_PROOF_VERSION,
    PAY_FOR_ME_DVA_CLAIM_PROOF_SCOPE,
    payload.token.trim(),
    payload.claimId.trim(),
    payload.release === true ? 'true' : 'false',
    issuedAt,
  ].join('\n');

  const signature = createHmac('sha256', secret)
    .update(canonical)
    .digest('hex');

  return {
    version: PAY_FOR_ME_DVA_CLAIM_PROOF_VERSION,
    scope: PAY_FOR_ME_DVA_CLAIM_PROOF_SCOPE,
    issued_at: issuedAt,
    signature,
  };
}

export interface PayForMeCreditDirectProof {
  version: typeof PAY_FOR_ME_CREDIT_DIRECT_PROOF_VERSION;
  scope: typeof PAY_FOR_ME_CREDIT_DIRECT_PROOF_SCOPE;
  issued_at: string;
  signature: string;
}

/**
 * Signs a short-lived server-only HMAC proof verified inside
 * `private.pay_for_me_credit_direct_proof_valid` so direct anon PostgREST
 * callers holding a shared link cannot activate Credit Direct sessions.
 */
export function createPayForMeCreditDirectProof(
  payload: {
    merchantSlug: string;
    token: string;
    sessionId: string;
    payerEmail: string;
    issuedAt?: string;
  },
  options: { secret: string }
): PayForMeCreditDirectProof {
  const secret = options.secret.trim();
  if (!secret) {
    throw new Error('Missing Pay for Me Credit Direct proof secret');
  }

  const issuedAt = payload.issuedAt ?? new Date().toISOString();
  const canonical = [
    PAY_FOR_ME_CREDIT_DIRECT_PROOF_VERSION,
    PAY_FOR_ME_CREDIT_DIRECT_PROOF_SCOPE,
    payload.merchantSlug.trim().toLowerCase(),
    payload.token.trim(),
    payload.sessionId.trim(),
    payload.payerEmail.trim().toLowerCase(),
    issuedAt,
  ].join('\n');

  const signature = createHmac('sha256', secret)
    .update(canonical)
    .digest('hex');

  return {
    version: PAY_FOR_ME_CREDIT_DIRECT_PROOF_VERSION,
    scope: PAY_FOR_ME_CREDIT_DIRECT_PROOF_SCOPE,
    issued_at: issuedAt,
    signature,
  };
}
