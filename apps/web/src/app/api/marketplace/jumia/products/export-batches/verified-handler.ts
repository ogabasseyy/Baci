import 'server-only';

import { type NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { authenticateApiRequest, hasPermission } from '@/lib/api-auth';
import { checkCsrfProtection } from '@/lib/csrf';
import { readBoundedJsonBody } from '@/lib/events/read-bounded-json-body';
import {
  getMerchantForApiRequest,
  toUserAccess,
} from '@/lib/get-merchant-for-api-request';
import { jumiaBatchIntentRpcRowSchema } from '@/schemas/jumia/product-export-batch-intent';
import {
  batchHandoffRequestSchema,
  batchReviewRequestSchema,
  batchReviewSchema,
} from '@/schemas/jumia/verified-batch-handoff';

const requestSchema = z.union([
  batchHandoffRequestSchema,
  batchReviewRequestSchema,
]);
const headers = { 'Cache-Control': 'private, no-store' };
const errorResponse = (error: string, status: number) =>
  NextResponse.json({ error }, { status, headers });
const unavailable = () => errorResponse('Unable to stage the Jumia batch', 500);

export async function handoffJumiaBatch(request: NextRequest) {
  try {
    const auth = await authenticateApiRequest(request);
    if (auth.error || !auth.user || !auth.supabase) {
      return errorResponse('Unauthorized', 401);
    }
    if (!(await checkCsrfProtection(request)).valid) {
      return errorResponse('CSRF validation failed', 403);
    }
    const body = await readBoundedJsonBody(request, 4096);
    if (!body.ok) {
      return body.reason === 'too_large'
        ? errorResponse('Request body too large', 413)
        : errorResponse('Invalid JSON body', 400);
    }
    const input = requestSchema.safeParse(body.body);
    if (!input.success) return errorResponse('Invalid input', 400);

    const merchant = await getMerchantForApiRequest(
      auth.supabase,
      auth.user.id,
      {
        requestedMerchantId: input.data.merchantId,
      }
    );
    if (!merchant || merchant.merchantId !== input.data.merchantId) {
      return errorResponse('Merchant not found', 404);
    }
    if (!hasPermission(toUserAccess(merchant), 'integrations', 'manage')) {
      return errorResponse('Forbidden', 403);
    }

    // The single narrow user-scoped RPC owns both preview and write authority.
    // Do not gate an exact-key replay on mutable application-side eligibility.
    const { data, error } = await auth.supabase.rpc(
      'handoff_jumia_export_batch_v1',
      {
        p_request: input.data,
      }
    );
    if (error) {
      if (error.code === '42501') {
        return error.message === 'Marketplace sync entitlement required'
          ? errorResponse('Marketplace sync requires Baci Pro', 402)
          : errorResponse('Forbidden', 403);
      }
      if (error.code === '22023' || error.code === '55000') {
        return NextResponse.json(
          {
            error: 'Jumia selection or destination is incomplete or changed',
            code: 'JUMIA_BATCH_REVIEW_STALE',
          },
          { status: 409, headers }
        );
      }
      if (error.code === '55P03') {
        return errorResponse(
          'Jumia selection source is busy; retry the same confirmation',
          409
        );
      }
      if (
        error.code === '23505' &&
        error.message ===
          'Jumia idempotency key conflicts with an existing request'
      ) {
        return errorResponse('Jumia export intent key conflicts', 409);
      }
      return unavailable();
    }
    if (!('idempotencyKey' in input.data)) {
      const preview = batchReviewSchema.safeParse(data);
      if (!preview.success) return unavailable();
      const { intent } = preview.data;
      if (
        intent.merchantId !== merchant.merchantId ||
        intent.integrationId !== input.data.integrationId ||
        intent.selectionId !== input.data.selectionId ||
        intent.sourceCategoryId !== input.data.sourceCategoryId ||
        intent.items.some(
          (item) => item.jumiaCategoryCode !== input.data.jumiaCategoryCode
        )
      )
        return unavailable();
      return NextResponse.json(preview.data, { headers });
    }
    const row = jumiaBatchIntentRpcRowSchema.safeParse(data);
    if (
      !row.success ||
      (!row.data.replayed && row.data.status !== 'preflight')
    ) {
      return unavailable();
    }
    return NextResponse.json(
      {
        batchId: row.data.batch_id,
        totalItems: row.data.total_items,
        status: row.data.status,
        replayed: row.data.replayed,
      },
      { status: row.data.replayed ? 200 : 201, headers }
    );
  } catch {
    return unavailable();
  }
}
