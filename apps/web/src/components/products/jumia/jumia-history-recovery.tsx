'use client';

import { useLayoutEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { fetchWithCsrf } from '@/lib/api-client';
import {
  jumiaHistoryReconciliationReceiptSchema,
  jumiaHistoryRefreshResultSchema,
} from '@/schemas/jumia/history-refresh-action';
import { requestDeadline } from './request-deadline';

const actions = {
  observe: 'Refresh from Jumia',
  reconcile: 'Request creation verification',
  'retry-preflight': 'Retry failed duplicate checks',
} as const;
type Mode = keyof typeof actions;
type RefreshReply = ReturnType<typeof jumiaHistoryRefreshResultSchema.parse>;
// Keep only opaque, scope-bound handles across panel close/reopen in this
// document. Never persist a fresh response or treat a handle as authority.
const continuations = new Map<string, { refreshId: string; cursor: string }>();
const MAX_OPEN_CONTINUATIONS = 128;

export function JumiaHistoryRecovery({
  batchId,
  merchantId,
  onDenied,
  onRetried,
  enabled = true,
}: {
  batchId: string;
  merchantId: string;
  onDenied: () => void;
  onRetried: () => void;
  enabled?: boolean;
}) {
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState('');
  const [fresh, setFresh] = useState<RefreshReply['fresh']>();
  const inFlight = useRef<AbortController | null>(null);
  const retryId = useRef<string | null>(null);
  const scopeKey = `${merchantId}:${batchId}`;
  const [hasContinuation, setHasContinuation] = useState(() =>
    continuations.has(scopeKey)
  );
  useLayoutEffect(
    () => () => {
      inFlight.current?.abort();
    },
    []
  );

  async function run(mode: Mode) {
    if (!enabled || inFlight.current) return;
    const controller = new AbortController();
    inFlight.current = controller;
    setPending(true);
    setNotice('');
    setFresh(undefined);
    try {
      const prior =
        mode === 'observe' ? continuations.get(scopeKey) : undefined;
      const refreshId =
        prior?.refreshId ??
        (mode === 'retry-preflight' ? retryId.current : null) ??
        crypto.randomUUID();
      if (mode === 'retry-preflight') retryId.current = refreshId;
      const response = await requestDeadline.run(
        (signal) => {
          let sent = false;
          return fetchWithCsrf(
            `/api/marketplace/jumia/products/export-batches/${encodeURIComponent(batchId)}/refresh`,
            {
              method: 'POST',
              cache: 'no-store',
              redirect: 'error',
              signal,
              body: JSON.stringify({
                merchantId,
                refreshId,
                cursor: prior?.cursor ?? null,
                mode,
              }),
            },
            {
              beforeAttempt: () =>
                sent || signal.aborted
                  ? { allowed: false, code: 'no-repeat' }
                  : { allowed: true },
              onAttemptStart: () => {
                sent = true;
              },
            }
          );
        },
        {
          timeoutMs: 15_000,
          timeoutMessage: 'Jumia history action timed out',
          parentSignal: controller.signal,
        }
      );
      if (controller.signal.aborted) return;
      if ([401, 403, 404].includes(response.status)) {
        continuations.delete(scopeKey);
        setHasContinuation(false);
        onDenied();
        return;
      }
      if (response.status === 503 && mode !== 'retry-preflight') {
        setNotice(
          mode === 'observe'
            ? 'Provider refresh is unavailable. Saved history is unchanged.'
            : 'Creation verification is unavailable. No request was queued.'
        );
        return;
      }
      if (response.status === 409 && mode === 'retry-preflight') {
        setNotice(
          'No safe duplicate-check retry is available. A batch can be retried once; matching or inconclusive SKUs stay blocked.'
        );
        return;
      }
      if (response.status === 409 && mode === 'observe') {
        if (continuations.get(scopeKey) === prior)
          continuations.delete(scopeKey);
        setHasContinuation(continuations.has(scopeKey));
        setNotice(
          'This refresh checkpoint could not be continued. You can explicitly start another refresh.'
        );
        return;
      }
      if (response.status === 200 && mode === 'observe') {
        const parsed = jumiaHistoryRefreshResultSchema.safeParse(
          await response.json()
        );
        if (controller.signal.aborted) return;
        if (
          parsed.success &&
          parsed.data.batchId === batchId &&
          parsed.data.refreshId === refreshId &&
          (parsed.data.nextCursor === null ||
            parsed.data.nextCursor !== prior?.cursor)
        ) {
          const {
            checked,
            failed,
            total,
            nextCursor,
            fresh: responseFresh,
          } = parsed.data;
          if (nextCursor === null) continuations.delete(scopeKey);
          else if (prior || continuations.size < MAX_OPEN_CONTINUATIONS)
            continuations.set(scopeKey, { refreshId, cursor: nextCursor });
          setHasContinuation(continuations.has(scopeKey));
          const tail = continuations.has(scopeKey)
            ? ' Continue to check the remaining items.'
            : nextCursor
              ? ' This browser cannot retain another continuation.'
              : '';
          setNotice(
            `Checked ${checked} of ${total}; ${failed} inconclusive.${tail}`
          );
          setFresh(responseFresh);
          return;
        }
      }
      if (response.status === 202 && mode === 'reconcile') {
        const receipt = jumiaHistoryReconciliationReceiptSchema.safeParse(
          await response.json()
        );
        if (controller.signal.aborted) return;
        if (
          receipt.success &&
          receipt.data.batchId === batchId &&
          receipt.data.refreshId === refreshId
        ) {
          setNotice(
            'A bounded creation verification pass was requested. The outcome is not yet verified.'
          );
          return;
        }
      }
      if (response.status === 200 && mode === 'retry-preflight') {
        const data: unknown = await response.json();
        if (controller.signal.aborted) return;
        if (
          typeof data === 'object' &&
          data !== null &&
          'batchId' in data &&
          data.batchId === batchId &&
          'requeued' in data &&
          typeof data.requeued === 'number' &&
          Number.isSafeInteger(data.requeued) &&
          data.requeued >= 1 &&
          data.requeued <= 2_000
        ) {
          setNotice(
            `Requeued ${data.requeued} duplicate ${data.requeued === 1 ? 'check' : 'checks'}. No feed was sent by this request.`
          );
          onRetried();
          return;
        }
      }
      setNotice(
        'The history action could not be confirmed. Saved observations are not fresh evidence.'
      );
    } catch {
      if (!controller.signal.aborted)
        setNotice(
          'The history action could not be confirmed. Saved observations are not fresh evidence.'
        );
    } finally {
      inFlight.current = null;
      if (!controller.signal.aborted) setPending(false);
    }
  }

  return (
    <section aria-label="Jumia history recovery" className="grid gap-2">
      <div className="flex flex-wrap gap-2">
        {(Object.keys(actions) as Mode[]).map((mode) => (
          <Button
            key={mode}
            type="button"
            variant="outline"
            disabled={!enabled || pending}
            onClick={() => {
              void run(mode);
            }}
          >
            {mode === 'observe' && hasContinuation
              ? 'Continue Jumia refresh'
              : actions[mode]}
          </Button>
        ))}
      </div>
      <p className="text-sm text-muted-foreground">
        Duplicate-check retry is limited to eligible failed reads, once per
        batch. It does not resend a feed.
      </p>
      {notice && (
        <p role="status" className="text-sm">
          {notice}
        </p>
      )}
      {fresh && (
        <section className="text-sm" aria-label="Fresh Jumia observation">
          <p className="break-all">
            Fresh response for item {fresh.itemId} only
            {fresh.live ? ' · Live' : ''}
          </p>
          <p>
            Product found · QC {fresh.listing.qc.replaceAll('-', ' ')} ·{' '}
            {fresh.listing.clientListing} ·{' '}
            {fresh.listing.visibility.replaceAll('-', ' ')}
          </p>
        </section>
      )}
    </section>
  );
}
