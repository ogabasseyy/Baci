import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import { type NextRequest, NextResponse } from 'next/server';
import { authenticateApiRequest, hasPermission } from '@/lib/api-auth';
import { checkCsrfProtection } from '@/lib/csrf';
import { readBoundedJsonBody } from '@/lib/events/read-bounded-json-body';
import {
  getMerchantForApiRequest,
  toUserAccess,
} from '@/lib/get-merchant-for-api-request';
import { createJumiaBatchIntentDigest } from '@/lib/jumia/jumia-batch-intent-digest';
import { getMerchantFeatureAccess } from '@/lib/merchant-feature-gates';
import {
  type JumiaBatchIntentProof,
  type JumiaBatchIntentReferences,
  jumiaBatchIntentProofSchema,
  jumiaBatchIntentRequestSchema,
  jumiaBatchIntentRpcRowSchema,
} from '@/schemas/jumia/product-export-batch-intent';

const headers = { 'Cache-Control': 'private, no-store' };
const idempotencyConflict =
  'Jumia idempotency key conflicts with an existing request';

function errorResponse(error: string, status: number) {
  return NextResponse.json({ error }, { status, headers });
}

function unavailable() {
  return errorResponse('Unable to record Jumia export intent', 500);
}

function staleIntent() {
  return errorResponse('Jumia export selection or destination changed', 409);
}

/**
 * A future resolver must independently prove the current complete selection,
 * exact destination (including its shop and business client), canonical source
 * versions/SKUs and all sellable variants, with counts from the full source
 * rather than the supplied lists. Do not adapt page-preflight output into
 * this authority.
 */
type TrustedIntentResolver = (
  supabase: SupabaseClient,
  references: Readonly<JumiaBatchIntentReferences>
) => Promise<JumiaBatchIntentProof | null>;

// No production resolver exists. Keep this factory unmounted in route.ts.
export function createBatchIntentHandler(
  resolveIntent?: TrustedIntentResolver
) {
  return async function POST(request: NextRequest) {
    if (!resolveIntent) {
      return errorResponse('Jumia export intent is unavailable', 503);
    }
    try {
      const { error, user, supabase } = await authenticateApiRequest(request);
      if (error || !user || !supabase) {
        return errorResponse('Unauthorized', 401);
      }
      if (!(await checkCsrfProtection(request)).valid) {
        return errorResponse('CSRF validation failed', 403);
      }

      const read = await readBoundedJsonBody(request, 4096);
      if (!read.ok) {
        return read.reason === 'too_large'
          ? errorResponse('Request body too large', 413)
          : errorResponse('Invalid JSON body', 400);
      }
      const input = jumiaBatchIntentRequestSchema.safeParse(read.body);
      if (!input.success) return errorResponse('Invalid input', 400);
      const { digest, idempotencyKey, ...references } = input.data;

      const merchant = await getMerchantForApiRequest(supabase, user.id, {
        requestedMerchantId: references.merchantId,
      });
      if (!merchant || merchant.merchantId !== references.merchantId) {
        return errorResponse('Merchant not found', 404);
      }
      if (!hasPermission(toUserAccess(merchant), 'integrations', 'manage')) {
        return errorResponse('Forbidden', 403);
      }
      const feature = await getMerchantFeatureAccess(
        supabase,
        merchant.merchantId,
        'marketplace_sync'
      );
      if (feature.error) return unavailable();
      if (!feature.allowed) {
        return errorResponse('Marketplace sync requires Baci Pro', 402);
      }

      const proof = jumiaBatchIntentProofSchema.safeParse(
        await resolveIntent(supabase, {
          ...references,
          merchantId: merchant.merchantId,
        })
      );
      if (!proof.success || !(Date.parse(proof.data.expiresAt) > Date.now())) {
        return staleIntent();
      }
      const { intent } = proof.data;
      if (
        intent.merchantId !== merchant.merchantId ||
        intent.selectionId !== references.selectionId ||
        intent.sourceCategoryId !== references.sourceCategoryId ||
        intent.integrationId !== references.integrationId
      ) {
        return staleIntent();
      }
      const confirmedDigest = createJumiaBatchIntentDigest(proof.data);
      if (proof.data.digest !== confirmedDigest || digest !== confirmedDigest) {
        return staleIntent();
      }

      // Keep this unmounted: R2 does not atomically bind the exact shop and
      // full selection at acceptance/replay. Pass only the legacy RPC fields.
      const result = await supabase.rpc(
        'create_jumia_product_export_batch_intent',
        { p_intent: { ...intent, idempotencyKey } }
      );
      switch (result.error?.code) {
        case '23505':
          return result.error.message === idempotencyConflict
            ? errorResponse('Jumia export intent key conflicts', 409)
            : unavailable();
        case '22023':
        case '55000':
          return staleIntent();
        case '55P03':
          return errorResponse(
            'Jumia selection source is busy; reload and retry',
            409
          );
        case '42501':
          return errorResponse('Forbidden', 403);
      }
      if (
        result.error ||
        !Array.isArray(result.data) ||
        result.data.length !== 1
      ) {
        return unavailable();
      }
      const row = jumiaBatchIntentRpcRowSchema.safeParse(result.data[0]);
      if (
        !row.success ||
        row.data.total_items !== intent.items.length ||
        (!row.data.replayed && row.data.status !== 'preflight')
      ) {
        return unavailable();
      }
      return NextResponse.json(
        {
          batchId: row.data.batch_id,
          status: row.data.status,
          totalItems: row.data.total_items,
          replayed: row.data.replayed,
        },
        { status: row.data.replayed ? 200 : 201, headers }
      );
    } catch {
      return unavailable();
    }
  };
}
