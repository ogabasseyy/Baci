import { type NextRequest, NextResponse } from 'next/server';
import { authenticateApiRequest, hasPermission } from '@/lib/api-auth';
import {
  getMerchantForApiRequest,
  toUserAccess,
} from '@/lib/get-merchant-for-api-request';
import {
  encodeJumiaProductExportBatchCursor,
  jumiaProductExportBatchListQuerySchema,
} from '@/schemas/jumia/product-export-batch-control';
import { jumiaProductExportBatchResponseSchema } from '@/schemas/jumia/product-export-batch-control-response';
import { handoffJumiaBatch } from './verified-handler';

export const POST = handoffJumiaBatch;

const headers = { 'Cache-Control': 'private, no-store' };
const batchColumns =
  'id, status, total_items, cancelled_items, business_client_code, country_code, integration_id, created_at, updated_at';

function errorResponse(error: string, status: number) {
  return NextResponse.json({ error }, { status, headers });
}

function listUnavailable() {
  return errorResponse('Unable to load Jumia export batches', 500);
}

export async function GET(request: NextRequest) {
  try {
    const auth = await authenticateApiRequest(request);
    if (auth.error || !auth.user || !auth.supabase) {
      return errorResponse('Unauthorized', 401);
    }

    const input = jumiaProductExportBatchListQuerySchema.safeParse(
      request.nextUrl.searchParams
    );
    if (!input.success) return errorResponse('Invalid query parameters', 400);

    const { merchantId: requestedMerchantId, limit, cursor } = input.data;
    const merchant = await getMerchantForApiRequest(
      auth.supabase,
      auth.user.id,
      {
        requestedMerchantId,
      }
    );
    if (!merchant || merchant.merchantId !== requestedMerchantId) {
      return errorResponse('Merchant not found', 404);
    }
    if (!hasPermission(toUserAccess(merchant), 'integrations', 'manage')) {
      return errorResponse('Forbidden', 403);
    }

    const { merchantId } = merchant;
    let query = auth.supabase
      .from('jumia_product_export_batches')
      .select(batchColumns)
      .eq('merchant_id', merchantId)
      .order('created_at', { ascending: false })
      .order('id', { ascending: false });
    if (cursor) {
      // The cursor schema admits only a validated ISO timestamp and UUID.
      query = query.or(
        `created_at.lt."${cursor.createdAt}",and(created_at.eq."${cursor.createdAt}",id.lt."${cursor.id}")`
      );
    }

    const { data, error } = await query.limit(limit + 1);
    if (error || !Array.isArray(data) || data.length > limit + 1) {
      return listUnavailable();
    }

    const batches = [];
    for (const row of data) {
      const batch = jumiaProductExportBatchResponseSchema.safeParse(row);
      if (!batch.success) return listUnavailable();
      batches.push(batch.data);
    }

    const lastIncludedBatch =
      batches.length > limit ? batches[limit - 1] : undefined;
    const nextCursor = lastIncludedBatch
      ? encodeJumiaProductExportBatchCursor(
          { kind: 'list', merchantId },
          lastIncludedBatch
        )
      : null;
    return NextResponse.json(
      { batches: batches.slice(0, limit), nextCursor },
      { headers }
    );
  } catch {
    return listUnavailable();
  }
}
