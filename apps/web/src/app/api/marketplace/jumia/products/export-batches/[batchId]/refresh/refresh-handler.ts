import { type NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { authenticateApiRequest, hasPermission } from '@/lib/api-auth';
import { checkCsrfProtection } from '@/lib/csrf';
import {
  getMerchantForApiRequest,
  toUserAccess,
} from '@/lib/get-merchant-for-api-request';
import {
  type JumiaHistoryRefreshPorts,
  type JumiaHistoryRefreshScope,
  runJumiaHistoryRefreshStep,
} from '@/lib/jumia/jumia-history-refresh-step';
import {
  jumiaHistoryReconciliationReceiptSchema,
  jumiaHistoryRefreshResultSchema,
} from '@/schemas/jumia/history-refresh-action';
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

type AuthorizedScope = JumiaHistoryRefreshScope & Readonly<{ actorId: string }>;
type HistoryCapabilities = Readonly<{
  observation?: (scope: AuthorizedScope) => JumiaHistoryRefreshPorts | null;
  /** Private R4 request store: must re-authorize the actor and atomically
   * acknowledge one finite pass bound to an exact retained receipt scope.
   * No observation cache can satisfy this authority or settle a row. */
  requestFiniteReconciliation?: (
    intent: Readonly<{
      actorId: string;
      merchantId: string;
      batchId: string;
      refreshId: string;
      maxProviderGets: 8;
    }>,
    signal: AbortSignal
  ) => Promise<unknown>;
}>;

export function createJumiaHistoryRefreshPost(
  capabilities: HistoryCapabilities = {}
) {
  return async function POST(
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
      const input = inputSchema.safeParse(
        await request.json().catch(() => null)
      );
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

      if (mode === 'observe') {
        const scope = Object.freeze({
          merchantId,
          batchId,
          refreshId,
          cursor: input.data.cursor,
        });
        const ports = capabilities.observation?.(
          Object.freeze({ ...scope, actorId: auth.user.id })
        );
        if (!ports) return reply('Provider refresh is unavailable', 503);
        const stepped = await runJumiaHistoryRefreshStep(
          scope,
          ports,
          request.signal
        );
        const parsed = jumiaHistoryRefreshResultSchema.safeParse(stepped);
        return parsed.success
          ? NextResponse.json(parsed.data, { headers })
          : reply(
              'No current provider refresh checkpoint could be confirmed',
              409
            );
      }
      if (!capabilities.requestFiniteReconciliation)
        return reply('Protected reconciliation is unavailable', 503);
      const signal = AbortSignal.any([
        request.signal,
        AbortSignal.timeout(10_000),
      ]);
      const interrupted = Promise.withResolvers<null>();
      const stop = () => interrupted.resolve(null);
      if (signal.aborted)
        return reply('No protected pass could be confirmed', 409);
      signal.addEventListener('abort', stop, { once: true });
      try {
        const received = await Promise.race([
          capabilities.requestFiniteReconciliation(
            Object.freeze({
              actorId: auth.user.id,
              merchantId,
              batchId,
              refreshId,
              maxProviderGets: 8,
            }),
            signal
          ),
          interrupted.promise,
        ]);
        const receipt =
          jumiaHistoryReconciliationReceiptSchema.safeParse(received);
        return !signal.aborted &&
          receipt.success &&
          receipt.data.batchId === batchId &&
          receipt.data.refreshId === refreshId
          ? NextResponse.json(receipt.data, { status: 202, headers })
          : reply('No protected pass could be confirmed', 409);
      } finally {
        signal.removeEventListener('abort', stop);
      }
    } catch {
      return reply('Unable to confirm Jumia history action', 500);
    }
  };
}
