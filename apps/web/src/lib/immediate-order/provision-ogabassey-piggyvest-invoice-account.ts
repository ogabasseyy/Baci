import { createHmac } from 'node:crypto';
import type { ReceiptOrder } from '@baci/shared';
import { OGABASSEY_MERCHANT_ID } from '@/config/ogabassey';
import { getPiggyvestApiConfig, getSupabaseServiceRoleKey } from '@/env';
import { logger } from '@/lib/logger';
import { PiggyvestApiError } from '@/lib/piggyvest/client';
import { isPiggyvestKilled } from '@/lib/piggyvest/piggyvest-kill-switch';
import { reservePiggyvestDisposableAccount } from '@/lib/piggyvest/wallet-funding';
import {
  orderAccountStatusResultSchema,
  requestOrderAccountResultSchema,
} from '@/schemas/piggyvest-order-account';

const ACCOUNT_LABEL = 'Ogabassey';
const WORKER_PROOF_VERSION = 'storefront-piggyvest-invoice:v1';
const DEFAULT_POLL_ATTEMPTS = 20;
const DEFAULT_POLL_INTERVAL_MS = 1000;

interface StorefrontPiggyvestRpcClient {
  rpc: (
    fn: string,
    args: Record<string, unknown>
  ) => PromiseLike<{ data: unknown; error: unknown }>;
}

export type OgabasseyPiggyvestInvoiceProvisionResult =
  | {
      outcome: 'active';
      virtualAccount: NonNullable<ReceiptOrder['virtual_account']>;
      expiresAt: string;
    }
  | { outcome: 'payment_received' }
  | { outcome: 'pending' }
  | { outcome: 'fallback' };

export interface ProvisionOgabasseyPiggyvestInvoiceInput {
  supabase: StorefrontPiggyvestRpcClient;
  merchantId: string;
  orderId: string;
  trackingToken: string | null | undefined;
  pollAttempts?: number;
  pollIntervalMs?: number;
  sleep?: (ms: number) => Promise<void>;
}

function toActiveResult(row: {
  account_number: string;
  bank_name: string | null;
  account_name: string | null;
  expires_at: string;
}): OgabasseyPiggyvestInvoiceProvisionResult {
  return {
    outcome: 'active',
    virtualAccount: {
      account_number: row.account_number,
      bank_name: row.bank_name ?? 'Pocket',
      account_name: row.account_name ?? ACCOUNT_LABEL,
    },
    expiresAt: row.expires_at,
  };
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function createWorkerProof(input: {
  orderId: string;
  trackingToken: string;
  scope: 'request' | 'fail';
  reference?: string;
}): Record<string, string> | null {
  let secret: string;
  try {
    secret = getSupabaseServiceRoleKey();
  } catch (error) {
    logger.warn({
      message: 'Storefront PiggyVest worker proof secret unavailable',
      orderId: input.orderId,
      error: error instanceof Error ? error.message : 'Unknown error',
    });
    return null;
  }
  const issuedAt = new Date().toISOString();
  const trimmedToken = input.trackingToken.trim();
  const trimmedRef = input.reference?.trim() ?? '';
  const canonical = [
    WORKER_PROOF_VERSION,
    input.scope,
    input.orderId,
    trimmedToken,
    trimmedRef,
    issuedAt,
  ].join('\n');
  const signature = createHmac('sha256', secret)
    .update(canonical)
    .digest('hex');
  return {
    version: WORKER_PROOF_VERSION,
    scope: input.scope,
    order_id: input.orderId,
    tracking_token: trimmedToken,
    reference: trimmedRef,
    issued_at: issuedAt,
    signature,
  };
}

function isDefiniteRefusal(caught: unknown): boolean {
  if (!(caught instanceof PiggyvestApiError)) return true;
  return (
    caught.declined ||
    caught.code === 'PIGGYVEST_AUTH_ERROR' ||
    caught.code === 'PIGGYVEST_RELAY_UNAVAILABLE'
  );
}

async function readAccountStatus(
  supabase: StorefrontPiggyvestRpcClient,
  orderId: string,
  trackingToken: string,
  reference?: string
) {
  const { data, error } = await supabase.rpc(
    'get_storefront_piggyvest_invoice_account_status',
    {
      p_order_id: orderId,
      p_tracking_token: trackingToken,
      ...(reference ? { p_reference: reference } : {}),
    }
  );
  if (error) return null;
  const parsed = orderAccountStatusResultSchema.safeParse(data);
  return parsed.success ? parsed.data : null;
}

async function closeRejectedRequest(
  supabase: StorefrontPiggyvestRpcClient,
  orderId: string,
  trackingToken: string,
  reference: string
): Promise<OgabasseyPiggyvestInvoiceProvisionResult> {
  const proof = createWorkerProof({
    orderId,
    trackingToken,
    scope: 'fail',
    reference,
  });
  if (proof) {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const { data, error } = await supabase.rpc(
        'fail_storefront_piggyvest_invoice_account_request',
        {
          p_order_id: orderId,
          p_tracking_token: trackingToken,
          p_reference: reference,
          p_worker_proof: proof,
        }
      );
      if (!error && data === true) {
        return { outcome: 'fallback' };
      }
      if (error) {
        logger.warn({
          message:
            'Failed to close rejected storefront PiggyVest invoice request',
          orderId,
          attempt: attempt + 1,
          error,
        });
      }
    }
  }

  const status = await readAccountStatus(
    supabase,
    orderId,
    trackingToken,
    reference
  );
  if (status?.status === 'active') {
    return toActiveResult(status);
  }
  return status?.status === 'none'
    ? { outcome: 'fallback' }
    : { outcome: 'pending' };
}

async function pollForWebhookAttachment(
  supabase: StorefrontPiggyvestRpcClient,
  orderId: string,
  trackingToken: string,
  reference: string | undefined,
  attempts: number,
  intervalMs: number,
  sleep: (ms: number) => Promise<void>
): Promise<OgabasseyPiggyvestInvoiceProvisionResult> {
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    if (attempt > 0 && intervalMs > 0) {
      await sleep(intervalMs);
    }
    const status = await readAccountStatus(
      supabase,
      orderId,
      trackingToken,
      reference
    );
    if (status?.status === 'active') {
      return toActiveResult(status);
    }
  }
  return { outcome: 'pending' };
}

/**
 * Reserves a 72h PiggyVest (Pocket) one-time account for Ogabassey storefront
 * proforma invoice orders and briefly waits for the signed webhook to attach
 * the verified account number. Non-Ogabassey merchants and ineligible orders
 * return `{ outcome: 'fallback' }` so the caller falls back to Paystack DVA.
 */
export async function provisionOgabasseyPiggyvestInvoiceAccount({
  supabase,
  merchantId,
  orderId,
  trackingToken,
  pollAttempts = DEFAULT_POLL_ATTEMPTS,
  pollIntervalMs = DEFAULT_POLL_INTERVAL_MS,
  sleep = defaultSleep,
}: ProvisionOgabasseyPiggyvestInvoiceInput): Promise<OgabasseyPiggyvestInvoiceProvisionResult> {
  if (merchantId !== OGABASSEY_MERCHANT_ID || !trackingToken?.trim()) {
    return { outcome: 'fallback' };
  }
  if (isPiggyvestKilled()) {
    return { outcome: 'fallback' };
  }
  const config = getPiggyvestApiConfig();
  if (!config) {
    return { outcome: 'fallback' };
  }
  const requestProof = createWorkerProof({
    orderId,
    trackingToken,
    scope: 'request',
  });
  if (!requestProof) {
    return { outcome: 'fallback' };
  }

  const { data, error } = await supabase.rpc(
    'request_storefront_piggyvest_invoice_account',
    {
      p_order_id: orderId,
      p_tracking_token: trackingToken,
      p_worker_proof: requestProof,
    }
  );
  if (error) {
    logger.warn({
      message:
        'Storefront PiggyVest invoice account RPC failed; falling back to Paystack DVA',
      orderId,
      error,
    });
    return { outcome: 'fallback' };
  }

  const parsed = requestOrderAccountResultSchema.safeParse(data);
  if (!parsed.success) {
    return { outcome: 'fallback' };
  }

  const result = parsed.data;
  if (result.outcome === 'ineligible') {
    return result.reason === 'payment_received'
      ? { outcome: 'payment_received' }
      : { outcome: 'fallback' };
  }
  if (result.outcome === 'active') {
    return toActiveResult(result);
  }
  if (result.outcome === 'pending') {
    return pollForWebhookAttachment(
      supabase,
      orderId,
      trackingToken,
      result.reference,
      pollAttempts,
      pollIntervalMs,
      sleep
    );
  }

  try {
    await reservePiggyvestDisposableAccount(config, {
      walletId: result.wallet_id,
      name: ACCOUNT_LABEL,
      expiryMinutes: result.expiry_minutes,
      expectedAmountKobo: result.amount_kobo,
      reference: result.reference,
      paymentPolicy: 'EXACT_ONLY',
    });
  } catch (caught) {
    const definite = isDefiniteRefusal(caught);
    logger.warn({
      message: 'Storefront PiggyVest invoice account reservation failed',
      orderId,
      definite,
      code: caught instanceof PiggyvestApiError ? caught.code : 'UNKNOWN',
    });
    if (definite) {
      return closeRejectedRequest(
        supabase,
        orderId,
        trackingToken,
        result.reference
      );
    }
    return { outcome: 'pending' };
  }

  return pollForWebhookAttachment(
    supabase,
    orderId,
    trackingToken,
    result.reference,
    pollAttempts,
    pollIntervalMs,
    sleep
  );
}
