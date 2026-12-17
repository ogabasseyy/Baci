import { type NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { authenticateApiRequest, hasPermission } from '@/lib/api-auth';
import { checkCsrfProtection } from '@/lib/csrf';
import {
  getMerchantForApiRequest,
  toUserAccess,
} from '@/lib/get-merchant-for-api-request';
import { jumiaProductExportBatchParamsSchema } from '@/schemas/jumia/product-export-batch-control';

const uuid = z.uuid().transform((value) => value.toLowerCase());
const headers = { 'Cache-Control': 'private, no-store' };
const inputSchema = z.discriminatedUnion('mode', [
  z.strictObject({
    mode: z.literal('observe'),
    merchantId: uuid,
    refreshId: uuid,
    cursor: uuid.nullable(),
  }),
  z.strictObject({
    mode: z.literal('reconcile'),
    merchantId: uuid,
    refreshId: uuid,
    cursor: z.null(),
  }),
  z.strictObject({
    mode: z.literal('retry-preflight'),
    merchantId: uuid,
    refreshId: uuid,
    cursor: z.null(),
  }),
]);
const retryResult = z.strictObject({
  batchId: uuid,
  requeued: z.int().min(1).max(2_000),
});

function reply(error: string, status: number) {
  return NextResponse.json({ error }, { status, headers });
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ batchId: string }> }
) {
  try {
    const auth = await authenticateApiRequest(request);
    if (auth.error || !auth.user || !auth.supabase)
      return reply('Unauthorized', 401);
    if (!(await checkCsrfProtection(request)).valid)
      return reply('CSRF validation failed', 403);
    const path = jumiaProductExportBatchParamsSchema.safeParse(await params);
    const input = inputSchema.safeParse(await request.json().catch(() => null));
    if (!path.success || !input.success)
      return reply('Invalid history action', 400);
    const { batchId } = path.data;
    const { merchantId, mode, refreshId } = input.data;
    const merchant = await getMerchantForApiRequest(
      auth.supabase,
      auth.user.id,
      { requestedMerchantId: merchantId }
    );
    if (merchant?.merchantId !== merchantId)
      return reply('Batch not found', 404);
    if (!hasPermission(toUserAccess(merchant), 'integrations', 'manage'))
      return reply('Forbidden', 403);
    const { data: batch, error: batchError } = await auth.supabase
      .from('jumia_product_export_batches')
      .select('id')
      .eq('merchant_id', merchantId)
      .eq('id', batchId)
      .maybeSingle();
    if (batchError) return reply('Unable to check saved batch', 500);
    if (batch?.id !== batchId) return reply('Batch not found', 404);

    if (mode === 'retry-preflight') {
      const { data, error } = await auth.supabase.rpc(
        'retry_jumia_export_preflight',
        {
          p_merchant_id: merchantId,
          p_batch_id: batchId,
          p_request_id: refreshId,
        }
      );
      if (error) return reply('Unable to confirm duplicate-check retry', 500);
      if (data === null)
        return reply('No safe duplicate-check retry is available', 409);
      const result = retryResult.safeParse(data);
      return result.success && result.data.batchId === batchId
        ? NextResponse.json(result.data, { headers })
        : reply('Unable to confirm duplicate-check retry', 500);
    }

    // The prepared exact catalog adapter and private R4 settlement store
    // have no authorized request/worker runtime binding. Never borrow a
    // legacy client, forge a checkpoint, or report that a pass was queued.
    return reply(
      mode === 'observe'
        ? 'Provider refresh is unavailable'
        : 'Protected reconciliation is unavailable',
      503
    );
  } catch {
    return reply('Unable to confirm Jumia history action', 500);
  }
}
