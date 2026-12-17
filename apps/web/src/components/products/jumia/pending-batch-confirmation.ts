'use client';

import { fetchWithCsrf } from '@/lib/api-client';
import {
  type BatchReviewRequest,
  batchHandoffResponseSchema,
  type PendingBatchConfirmation,
  pendingBatchConfirmationSchema,
} from '@/schemas/jumia/verified-batch-handoff';
import { requestDeadline } from './request-deadline';

type Scope = { actorId: string; merchantId: string };
const storageEvent = 'jumia-pending-batch-change';
const storageKey = ({ actorId, merchantId }: Scope) =>
  `jumia-pending-batch-v1:${JSON.stringify([actorId, merchantId])}`;

function load(scope: Scope): PendingBatchConfirmation | null {
  try {
    const stored = sessionStorage.getItem(storageKey(scope));
    if (!stored || stored.length > 4096) return null;
    const parsed = pendingBatchConfirmationSchema.safeParse(JSON.parse(stored));
    if (!parsed.success || parsed.data.request.merchantId !== scope.merchantId)
      return null;
    return parsed.data;
  } catch {
    return null;
  }
}

function save(
  scope: Scope,
  reference: BatchReviewRequest,
  digest: string,
  totalItems: number
) {
  if (reference.merchantId !== scope.merchantId || load(scope)) return null;
  const parsed = pendingBatchConfirmationSchema.safeParse({
    request: { ...reference, digest, idempotencyKey: crypto.randomUUID() },
    totalItems,
  });
  if (!parsed.success) return null;
  // Persist a single bounded, non-secret confirmation before making the
  // very first request. Retry does not require a new review or new digest.
  sessionStorage.setItem(storageKey(scope), JSON.stringify(parsed.data));
  return parsed.data;
}

function clear(scope: Scope, pending: PendingBatchConfirmation) {
  if (load(scope)?.request.idempotencyKey === pending.request.idempotencyKey) {
    sessionStorage.removeItem(storageKey(scope));
  }
}

function request(body: BatchReviewRequest, parentSignal: AbortSignal) {
  return requestDeadline.run(
    async (signal) => {
      const response = await fetchWithCsrf(
        '/api/marketplace/jumia/products/export-batches',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
          signal,
        }
      );
      return { body: await response.json(), status: response.status };
    },
    {
      parentSignal,
      timeoutMs: 15_000,
      timeoutMessage: 'Jumia batch request timed out',
    }
  );
}

async function confirm(
  scope: Scope,
  pending: PendingBatchConfirmation,
  signal: AbortSignal
) {
  if (load(scope)?.request.idempotencyKey !== pending.request.idempotencyKey) {
    throw new Error('Pending confirmation was not saved');
  }
  try {
    const result = await request(pending.request, signal);
    if (
      result.status === 409 &&
      result.body?.code === 'JUMIA_BATCH_REVIEW_STALE'
    ) {
      clear(scope, pending);
      return { stale: true } as const;
    }
    const parsed = batchHandoffResponseSchema.safeParse(result.body);
    if (
      !parsed.success ||
      parsed.data.totalItems !== pending.totalItems ||
      result.status !== (parsed.data.replayed ? 200 : 201)
    ) {
      throw new Error('Unconfirmed batch result');
    }
    clear(scope, pending);
    return { receipt: parsed.data } as const;
  } finally {
    window.dispatchEvent(new Event(storageEvent));
  }
}

export const pendingBatchConfirmations = {
  load,
  save,
  confirm,
  request,
  storageEvent,
};
