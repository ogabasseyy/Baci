'use client';

import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { fetchWithCsrf } from '@/lib/api-client';
import {
  type BatchReview,
  type BatchReviewRequest,
  batchHandoffResponseSchema,
  batchReviewSchema,
} from '@/schemas/jumia/verified-batch-handoff';
import { requestDeadline } from './request-deadline';

const endpoint = '/api/marketplace/jumia/products/export-batches';

function retryKey(digest: string) {
  const candidate = crypto.randomUUID();
  try {
    const storageKey = `jumia-staged-batch:${digest}`;
    const previous = sessionStorage.getItem(storageKey);
    if (previous && /^[0-9a-f-]{36}$/.test(previous)) return previous;
    sessionStorage.setItem(storageKey, candidate);
  } catch {
    // The in-memory confirmation still preserves the key for a retry.
  }
  return candidate;
}

export function VerifiedBatchReview({
  reference,
  businessClientCode,
}: {
  reference: BatchReviewRequest;
  businessClientCode: string;
}) {
  const [preview, setPreview] = useState<BatchReview | null>(null);
  const [batchId, setBatchId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const pending = useRef<AbortController | null>(null);
  const confirmationKey = useRef<string | null>(null);

  useEffect(() => () => pending.current?.abort(), []);

  async function submit(confirm: boolean) {
    if (pending.current || batchId) return;
    if (confirm && !preview) return;
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    setError(null);
    try {
      let payload: object = reference;
      if (preview && confirm) {
        confirmationKey.current ??= retryKey(preview.digest);
        payload = {
          ...reference,
          digest: preview.digest,
          idempotencyKey: confirmationKey.current,
        };
      }
      const { body, ok, status } = await requestDeadline.run(
        async (signal) => {
          const response = await fetchWithCsrf(endpoint, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
            signal,
          });
          return {
            body: await response.json(),
            ok: response.ok,
            status: response.status,
          };
        },
        {
          timeoutMs: 15_000,
          timeoutMessage: 'Jumia batch request timed out',
          parentSignal: controller.signal,
        }
      );
      if (controller.signal.aborted) return;
      if (status === 402) {
        setError('Staging a new Jumia batch requires Baci Pro.');
        return;
      }
      if (status === 409 && body?.code === 'JUMIA_BATCH_REVIEW_STALE') {
        setPreview(null);
        confirmationKey.current = null;
        setError(
          'This selection or shop changed. Refresh the Gaming preview and review the full batch again.'
        );
        return;
      }
      if (!ok) throw new Error('Batch request failed');
      if (confirm) {
        const parsed = batchHandoffResponseSchema.safeParse(body);
        if (
          !parsed.success ||
          parsed.data.totalItems !== preview?.selectionItemCount
        ) {
          throw new Error('Invalid batch response');
        }
        setBatchId(parsed.data.batchId);
        return;
      }
      const parsed = batchReviewSchema.safeParse(body);
      if (
        !parsed.success ||
        parsed.data.intent.merchantId !== reference.merchantId ||
        parsed.data.intent.integrationId !== reference.integrationId ||
        parsed.data.intent.selectionId !== reference.selectionId ||
        parsed.data.intent.sourceCategoryId !== reference.sourceCategoryId ||
        parsed.data.intent.businessClientCode !== businessClientCode ||
        parsed.data.intent.items.some(
          (item) => item.jumiaCategoryCode !== reference.jumiaCategoryCode
        ) ||
        Date.parse(parsed.data.expiresAt) <= Date.now()
      ) {
        throw new Error('Invalid review response');
      }
      setPreview(parsed.data);
    } catch {
      if (!controller.signal.aborted) {
        setError(
          confirm
            ? 'The batch result could not be confirmed. Retry the same confirmation; do not start another batch.'
            : 'Unable to verify the complete Gaming batch for this shop.'
        );
      }
    } finally {
      pending.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  return (
    <section
      className="grid gap-2 rounded-md border p-3"
      aria-label="Stage a Jumia batch"
    >
      <h3 className="font-medium">Stage a full Gaming batch</h3>
      <p className="text-sm text-muted-foreground">
        This stages the full frozen selection, not the boxes checked for the
        page check. It does not upload products or save the mapping draft to
        Jumia.
      </p>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      {batchId ? (
        <p role="status">
          Saved batch {batchId}. No products were sent to Jumia.
        </p>
      ) : preview ? (
        <>
          <p>
            Shop {preview.shopId} · {preview.countryCode} ·{' '}
            {preview.intent.businessClientCode}
          </p>
          <p>
            {preview.selectionProductCount} products,{' '}
            {preview.selectionItemCount} items · Jumia category{' '}
            {reference.jumiaCategoryCode}
          </p>
          <ul
            aria-label="Seller SKUs in the batch"
            className="max-h-36 overflow-y-auto text-sm"
          >
            {preview.intent.items.map(({ sellerSku }) => (
              <li key={sellerSku}>{sellerSku}</li>
            ))}
          </ul>
          <Button
            type="button"
            onClick={() => void submit(true)}
            disabled={busy}
          >
            Stage batch intent
          </Button>
        </>
      ) : (
        <Button
          type="button"
          variant="outline"
          onClick={() => void submit(false)}
          disabled={busy}
        >
          Review full Gaming batch
        </Button>
      )}
    </section>
  );
}
