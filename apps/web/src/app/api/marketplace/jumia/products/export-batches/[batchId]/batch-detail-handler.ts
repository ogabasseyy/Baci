import { type NextRequest, NextResponse } from 'next/server';
import { authenticateApiRequest, hasPermission } from '@/lib/api-auth';
import {
  getMerchantForApiRequest,
  toUserAccess,
} from '@/lib/get-merchant-for-api-request';
import { jumiaSavedHistoryObservationSchema } from '@/schemas/jumia/history-refresh-action';
import {
  encodeJumiaProductExportBatchCursor,
  jumiaProductExportBatchDetailQuerySchema,
  jumiaProductExportBatchParamsSchema,
} from '@/schemas/jumia/product-export-batch-control';
import {
  jumiaProductExportBatchFeedResponseSchema,
  jumiaProductExportBatchItemResponseSchema,
  jumiaProductExportBatchResponseSchema,
} from '@/schemas/jumia/product-export-batch-control-response';
import { jumiaProtectedHistorySchema } from '@/schemas/jumia/product-export-batch-detail-wire';

const headers = { 'Cache-Control': 'private, no-store' };
const batchColumns =
  'id, status, total_items, cancelled_items, business_client_code, country_code, integration_id, created_at, updated_at';
const sections = {
  items: {
    table: 'jumia_product_export_batch_items',
    columns:
      'id, source_product_id, source_variant_id, batch_feed_id, submission_status, duplicate_check_status, created_at',
    kind: 'item',
    rowSchema: jumiaProductExportBatchItemResponseSchema,
  },
  feeds: {
    table: 'jumia_product_export_batch_feeds',
    columns: 'id, feed_id, status, chunk_index, created_at',
    kind: 'feed',
    rowSchema: jumiaProductExportBatchFeedResponseSchema,
  },
} as const;

function errorResponse(error: string, status: number) {
  return NextResponse.json({ error }, { status, headers });
}

function detailUnavailable() {
  return errorResponse('Unable to load Jumia export batch', 500);
}

type SavedObservationLoader = (
  scope: Readonly<{ actorId: string; merchantId: string; batchId: string }>,
  itemIds: readonly string[],
  signal: AbortSignal
) => Promise<unknown[]>;

export function createJumiaBatchDetailGet(
  loadSavedObservations?: SavedObservationLoader
) {
  return async function GET(
    request: NextRequest,
    { params }: { params: Promise<{ batchId: string }> }
  ) {
    try {
      const auth = await authenticateApiRequest(request);
      if (auth.error || !auth.user || !auth.supabase) {
        return errorResponse('Unauthorized', 401);
      }

      const path = jumiaProductExportBatchParamsSchema.safeParse(await params);
      if (!path.success) return errorResponse('Invalid batch ID', 400);
      const { batchId } = path.data;
      const input = jumiaProductExportBatchDetailQuerySchema(batchId).safeParse(
        request.nextUrl.searchParams
      );
      if (!input.success) return errorResponse('Invalid query parameters', 400);

      const {
        merchantId: requestedMerchantId,
        limit,
        section,
        cursor,
        history,
      } = input.data;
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

      const { data: batchRow, error: batchError } = await auth.supabase
        .from('jumia_product_export_batches')
        .select(batchColumns)
        .eq('merchant_id', merchantId)
        .eq('id', batchId)
        .maybeSingle();
      if (batchError) return detailUnavailable();
      if (batchRow === null) return errorResponse('Batch not found', 404);
      const batch = jumiaProductExportBatchResponseSchema.safeParse(batchRow);
      if (!batch.success || batch.data.id !== batchId)
        return detailUnavailable();

      const { table, columns, kind, rowSchema } = sections[section];
      let query = auth.supabase
        .from(table)
        .select(columns)
        .eq('merchant_id', merchantId)
        .eq('batch_id', batchId)
        .order('created_at', { ascending: false })
        .order('id', { ascending: false });
      if (cursor) {
        // Only validated ISO timestamp and UUID values enter the filter syntax.
        query = query.or(
          `created_at.lt."${cursor.createdAt}",and(created_at.eq."${cursor.createdAt}",id.lt."${cursor.id}")`
        );
      }
      const { data, error } = await query.limit(limit + 1);
      if (error || !Array.isArray(data) || data.length > limit + 1) {
        return detailUnavailable();
      }

      const rows = [];
      for (const row of data) {
        const parsed = rowSchema.safeParse(row);
        if (!parsed.success) return detailUnavailable();
        rows.push(parsed.data);
      }
      const lastIncludedRow = rows.length > limit ? rows[limit - 1] : undefined;
      const nextCursor = lastIncludedRow
        ? encodeJumiaProductExportBatchCursor(
            { kind, merchantId, batchId },
            lastIncludedRow
          )
        : null;
      const page = rows.slice(0, limit);
      let protectedHistory:
        | ReturnType<typeof jumiaProtectedHistorySchema.parse>
        | undefined;
      if (history === 'protected') {
        const feedIds = new Set<string>();
        for (const row of page) {
          if ('batchFeedId' in row) {
            if (row.batchFeedId !== null) feedIds.add(row.batchFeedId);
          } else feedIds.add(row.id);
        }
        const { data: snapshot, error: snapshotError } =
          await auth.supabase.rpc('read_jumia_export_protected_history', {
            p_merchant_id: merchantId,
            p_batch_id: batchId,
            p_feed_ids: [...feedIds],
          });
        if (!snapshotError && snapshot === null)
          return errorResponse('Batch not found', 404);
        const result = jumiaProtectedHistorySchema.safeParse(snapshot);
        if (
          snapshotError ||
          !result.success ||
          result.data.batchId !== batchId ||
          result.data.attempted > batch.data.totalItems ||
          result.data.disputes.some((id) => !feedIds.has(id))
        ) {
          return detailUnavailable();
        }
        protectedHistory = result.data;
      }
      let savedObservations:
        | ReturnType<typeof jumiaSavedHistoryObservationSchema.parse>[]
        | undefined;
      if (
        loadSavedObservations &&
        history === 'protected' &&
        section === 'items'
      ) {
        const itemIds = page.map(({ id }) => id);
        const saved = await loadSavedObservations(
          Object.freeze({ actorId: auth.user.id, merchantId, batchId }),
          Object.freeze(itemIds),
          request.signal
        );
        if (!Array.isArray(saved) || saved.length > itemIds.length)
          return detailUnavailable();
        const remaining = new Set(itemIds);
        savedObservations = [];
        for (const value of saved) {
          const parsed = jumiaSavedHistoryObservationSchema.safeParse(value);
          if (!parsed.success || !remaining.delete(parsed.data.itemId))
            return detailUnavailable();
          savedObservations.push(parsed.data);
        }
      }
      return NextResponse.json(
        {
          batch: batch.data,
          section,
          items: section === 'items' ? page : [],
          feeds: section === 'feeds' ? page : [],
          nextCursor,
          ...(protectedHistory && { protectedHistory }),
          ...(savedObservations && { savedObservations }),
        },
        { headers }
      );
    } catch {
      return detailUnavailable();
    }
  };
}
