import { AttemptAdmissionDenied, fetchWithCsrf } from '@/lib/api-client';
import { jumiaProductExportBatchCancellationResponseSchema } from '@/schemas/jumia/product-export-batch-control-response';
import { merchantIdParamSchema } from '@/schemas/merchant-id-param';
import { requestDeadline } from './request-deadline';

export type JumiaCancellationMode = 'whole' | 'unsent';
export type JumiaCancellationScope = { merchantId: string; batchId: string };
export type JumiaCancellationOutcome =
  | { kind: 'denied' | 'rejected' | 'uncertain' | 'conflict' }
  | {
      kind: 'success';
      result: ReturnType<
        typeof jumiaProductExportBatchCancellationResponseSchema.parse
      >;
    };

const endpointByMode = { whole: 'cancel', unsent: 'cancel-unsent' } as const;
const wholeBatchConflict = 'Batch has attempted feed work; use cancel-unsent';
const cancellationDeadlineMs = 15_000;

async function readOutcome(
  response: Response,
  batchId: string,
  mode: JumiaCancellationMode
): Promise<JumiaCancellationOutcome> {
  if ([401, 403, 404].includes(response.status)) return { kind: 'denied' };
  if (response.status === 400) return { kind: 'rejected' };
  if (response.status === 409 && mode === 'whole') {
    const body: unknown = await response.json();
    return typeof body === 'object' &&
      body !== null &&
      'error' in body &&
      body.error === wholeBatchConflict
      ? { kind: 'conflict' }
      : { kind: 'uncertain' };
  }
  if (response.status !== 200) return { kind: 'uncertain' };

  // The handler returns transformed camelCase JSON; the existing R2 schema
  // checks the corresponding database fields and produces the same wire type.
  const body: unknown = await response.json();
  if (
    typeof body !== 'object' ||
    body === null ||
    !('batchId' in body) ||
    !('status' in body) ||
    !('cancelledItems' in body)
  ) {
    return { kind: 'uncertain' };
  }
  const parsed = jumiaProductExportBatchCancellationResponseSchema.safeParse({
    batch_id: body.batchId,
    status: body.status,
    cancelled_items: body.cancelledItems,
  });
  if (
    !parsed.success ||
    parsed.data.batchId !== batchId ||
    (mode === 'whole' && parsed.data.status !== 'cancelled')
  ) {
    return { kind: 'uncertain' };
  }

  // R2 does not echo merchantId. The scoped request and route authorization
  // bind the merchant; only the batch ID can be checked against the reply.
  return { kind: 'success', result: parsed.data };
}

export async function requestJumiaHistoryCancellation(
  scope: JumiaCancellationScope,
  mode: JumiaCancellationMode,
  parentSignal?: AbortSignal
): Promise<JumiaCancellationOutcome> {
  const merchant = merchantIdParamSchema.safeParse(scope.merchantId);
  const batch =
    jumiaProductExportBatchCancellationResponseSchema.in.shape.batch_id.safeParse(
      scope.batchId
    );
  if (!merchant.success || !batch.success) return { kind: 'rejected' };

  const batchId = batch.data.toLowerCase();
  const path = `/api/marketplace/jumia/products/export-batches/${batchId}/${endpointByMode[mode]}`;
  let sent = false;
  try {
    return await requestDeadline.run(
      async (signal) => {
        const response = await fetchWithCsrf(
          path,
          {
            method: 'POST',
            body: JSON.stringify({ merchantId: merchant.data.toLowerCase() }),
            cache: 'no-store',
            redirect: 'error',
            signal,
          },
          {
            // The CSRF client may refresh the token after a rejection but may
            // not dispatch a second POST for this confirmation.
            beforeAttempt: () =>
              sent || signal.aborted
                ? { allowed: false, code: 'no-repeat' }
                : { allowed: true },
            onAttemptStart: () => {
              sent = true;
            },
          }
        );
        return readOutcome(response, batchId, mode);
      },
      {
        timeoutMs: cancellationDeadlineMs,
        timeoutMessage: 'Jumia cancellation confirmation timed out',
        parentSignal,
      }
    );
  } catch (error) {
    return !sent ||
      (error instanceof AttemptAdmissionDenied &&
        error.priorOutcome === 'csrf-rejected')
      ? { kind: 'rejected' }
      : { kind: 'uncertain' };
  }
}
