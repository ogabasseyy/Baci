import { createHmac } from 'node:crypto';

export const STOREFRONT_PIGGYVEST_WORKER_PROOF_VERSION =
  'storefront-piggyvest-invoice:v1';

export interface StorefrontPiggyvestWorkerProofInput {
  orderId: string;
  trackingToken: string;
  scope: 'request' | 'fail';
  reference?: string;
  secret: string;
  issuedAt?: string;
}

export function createStorefrontPiggyvestWorkerProof(
  input: StorefrontPiggyvestWorkerProofInput
): Record<string, string> {
  const issuedAt = input.issuedAt ?? new Date().toISOString();
  const trimmedToken = input.trackingToken.trim();
  const trimmedRef = input.reference?.trim() ?? '';
  const canonical = [
    STOREFRONT_PIGGYVEST_WORKER_PROOF_VERSION,
    input.scope,
    input.orderId,
    trimmedToken,
    trimmedRef,
    issuedAt,
  ].join('\n');
  const signature = createHmac('sha256', input.secret)
    .update(canonical)
    .digest('hex');

  return {
    version: STOREFRONT_PIGGYVEST_WORKER_PROOF_VERSION,
    scope: input.scope,
    order_id: input.orderId,
    tracking_token: trimmedToken,
    reference: trimmedRef,
    issued_at: issuedAt,
    signature,
  };
}
