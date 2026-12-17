import { type NextRequest, NextResponse } from 'next/server';
import { authenticateApiRequest, hasPermission } from '@/lib/api-auth';
import { checkCsrfProtection } from '@/lib/csrf';
import {
  getMerchantForApiRequest,
  toUserAccess,
} from '@/lib/get-merchant-for-api-request';
import { jumiaProductManualUpdatePriceSchema } from '@/schemas/jumia/product-manual-update-price';
import { jumiaProductManualUpdateResponseSchema } from '@/schemas/jumia/product-manual-update-response';

const headers = { 'Cache-Control': 'private, no-store' };

function errorResponse(error: string, status: number) {
  return NextResponse.json({ error }, { status, headers });
}

export async function POST(request: NextRequest) {
  try {
    if (!(await checkCsrfProtection(request)).valid) {
      return errorResponse('CSRF validation failed', 403);
    }
    const auth = await authenticateApiRequest(request);
    if (auth.error || !auth.user || !auth.supabase) {
      return errorResponse('Unauthorized', 401);
    }
    const body = await request.json().catch(() => null);
    const input = jumiaProductManualUpdatePriceSchema.safeParse(body);
    if (!input.success)
      return errorResponse('Invalid manual price action', 400);

    const merchant = await getMerchantForApiRequest(
      auth.supabase,
      auth.user.id
    );
    if (
      !merchant ||
      !hasPermission(toUserAccess(merchant), 'integrations', 'manage')
    ) {
      return errorResponse('Forbidden', 403);
    }

    // The authenticated RPC repeats permission checks and handles entitlement
    // after idempotent replay. No provider call or service client exists here.
    const { data, error } = await auth.supabase.rpc(
      'create_jumia_product_update_request',
      {
        p_merchant_id: merchant.merchantId,
        p_integration_id: input.data.integrationId,
        p_mapping_id: input.data.mappingId,
        p_idempotency_key: input.data.idempotencyKey,
        p_operation: input.data.operation,
      }
    );
    if (error?.code === '42501') return errorResponse('Forbidden', 403);
    if (error?.code === 'P0002')
      return errorResponse('Jumia listing not found', 404);
    if (error?.code === '55000') {
      return errorResponse('Manual price updates are unavailable', 503);
    }
    if (error?.code === '23505') {
      return errorResponse('This Jumia price action cannot be queued', 409);
    }
    if (!error && Array.isArray(data) && data.length === 1) {
      const row = data[0];
      const result = jumiaProductManualUpdateResponseSchema.safeParse({
        requestId: row?.request_id,
        status: row?.status,
      });
      if (
        result.success &&
        (row.replayed === true ||
          (row.replayed === false && result.data.status === 'queued'))
      ) {
        return NextResponse.json(result.data, {
          status: row.replayed ? 200 : 202,
          headers,
        });
      }
    }
  } catch {
    // Do not expose provider, database or caller data in error responses.
  }
  return errorResponse('Unable to queue Jumia price action', 500);
}
