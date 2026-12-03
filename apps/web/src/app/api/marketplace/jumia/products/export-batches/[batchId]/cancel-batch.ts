import { type NextRequest, NextResponse } from 'next/server';
import { authenticateApiRequest, hasPermission } from '@/lib/api-auth';
import { checkCsrfProtection } from '@/lib/csrf';
import {
  getMerchantForApiRequest,
  toUserAccess,
} from '@/lib/get-merchant-for-api-request';
import {
  jumiaProductExportBatchCancelBodySchema,
  jumiaProductExportBatchParamsSchema,
} from '@/schemas/jumia/product-export-batch-control';
import { jumiaProductExportBatchCancellationResponseSchema } from '@/schemas/jumia/product-export-batch-control-response';

const headers = { 'Cache-Control': 'private, no-store' };
const attemptedFeedConflict =
  'Jumia batch has attempted or received feed evidence; use cancel-unsent';
const cancellationRpcs = {
  whole: 'cancel_jumia_product_export_batch',
  unsent: 'cancel_unsent_jumia_product_export_batch_items',
} as const;

function errorResponse(error: string, status: number) {
  return NextResponse.json({ error }, { status, headers });
}

function cancellationUnavailable() {
  return errorResponse('Unable to cancel Jumia export batch', 500);
}

function noStoreCsrfResponse(response: Response) {
  const responseHeaders = new Headers(response.headers);
  responseHeaders.set('Cache-Control', headers['Cache-Control']);
  return new NextResponse(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers: responseHeaders,
  });
}

export function createCancelBatchHandler(mode: keyof typeof cancellationRpcs) {
  return async function POST(
    request: NextRequest,
    { params }: { params: Promise<{ batchId: string }> }
  ) {
    try {
      const auth = await authenticateApiRequest(request);
      if (auth.error || !auth.user || !auth.supabase) {
        return errorResponse('Unauthorized', 401);
      }

      const csrf = await checkCsrfProtection(request);
      if (!csrf.valid) {
        return csrf.response
          ? noStoreCsrfResponse(csrf.response)
          : errorResponse('CSRF validation failed', 403);
      }

      const path = jumiaProductExportBatchParamsSchema.safeParse(await params);
      if (!path.success) return errorResponse('Invalid batch ID', 400);
      const { batchId } = path.data;

      let body: unknown;
      try {
        body = await request.json();
      } catch {
        return errorResponse('Invalid JSON body', 400);
      }
      const input = jumiaProductExportBatchCancelBodySchema.safeParse(body);
      if (!input.success) return errorResponse('Invalid input', 400);

      const requestedMerchantId = input.data.merchantId;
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

      const { data, error } = await auth.supabase.rpc(cancellationRpcs[mode], {
        p_merchant_id: merchant.merchantId,
        p_batch_id: batchId,
      });
      if (error?.code === '42501') return errorResponse('Batch not found', 404);
      if (
        mode === 'whole' &&
        error?.code === '55000' &&
        error.message === attemptedFeedConflict
      ) {
        return errorResponse(
          'Batch has attempted feed work; use cancel-unsent',
          409
        );
      }
      if (error || !Array.isArray(data) || data.length !== 1) {
        return cancellationUnavailable();
      }

      const result =
        jumiaProductExportBatchCancellationResponseSchema.safeParse(data[0]);
      if (!result.success || result.data.batchId !== batchId) {
        return cancellationUnavailable();
      }
      return NextResponse.json(result.data, { headers });
    } catch {
      return cancellationUnavailable();
    }
  };
}
