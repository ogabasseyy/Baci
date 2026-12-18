'use client';

import { useLayoutEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { fetchWithCsrf } from '@/lib/api-client';
import {
  jumiaHistoryReconciliationReceiptSchema,
  jumiaHistoryRefreshResultSchema,
  jumiaHistoryRetryReceiptSchema,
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
type Retry =
  | { kind: 'pending' | 'uncertain'; id: string }
  | { kind: 'recorded' };
const retries = new Map<string, Retry>();

export function JumiaHistoryRecovery({
  batchId,
  merchantId,
  onDenied,
  onRetried,
  onObserved,
  enabled = true,
}: {
  batchId: string;
  merchantId: string;
  onDenied: () => void;
  onRetried: () => void;
  onObserved?: () => void;
  enabled?: boolean;
}) {
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState('');
  const [fresh, setFresh] = useState<RefreshReply['fresh']>();
  const inFlight = useRef<AbortController | null>(null);
  const scopeKey = `${merchantId}:${batchId}`;
  const [retryRecorded, setRetryRecorded] = useState(
    () => retries.get(scopeKey)?.kind === 'recorded'
  );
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
    const retry = mode === 'retry-preflight' ? retries.get(scopeKey) : null;
    if (retry?.kind === 'recorded' || retry?.kind === 'pending') return;
    if (
      mode === 'retry-preflight' &&
      !retry &&
      retries.size >= MAX_OPEN_CONTINUATIONS
    ) {
      setNotice(
        'This document cannot retain another retry. Reopen the page to continue.'
      );
      return;
    }
    const controller = new AbortController();
    inFlight.current = controller;
    setPending(true);
    setNotice('');
    setFresh(undefined);
    let pendingRetry: Retry | undefined;
    try {
      const prior =
        mode === 'observe' ? continuations.get(scopeKey) : undefined;
      const refreshId = prior?.refreshId ?? retry?.id ?? crypto.randomUUID();
      if (mode === 'retry-preflight') {
        pendingRetry = { kind: 'pending', id: refreshId };
        retries.set(scopeKey, pendingRetry);
      }
      const response = await requestDeadline.run(
        async (signal) => {
          let sent = false;
          const result = await fetchWithCsrf(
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
          const body: unknown =
            result.status === 200 || result.status === 202
              ? await result.json()
              : null;
          return { status: result.status, body };
        },
        {
          timeoutMs: 15_000,
          timeoutMessage: 'Jumia history action timed out',
          parentSignal: controller.signal,
        }
      );
      if (controller.signal.aborted) return;
      if (pendingRetry && [400, 401, 403, 404, 409].includes(response.status))
        retries.delete(scopeKey);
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
        const parsed = jumiaHistoryRefreshResultSchema.safeParse(response.body);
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
          if (responseFresh) onObserved?.();
          return;
        }
      }
      if (response.status === 202 && mode === 'reconcile') {
        const receipt = jumiaHistoryReconciliationReceiptSchema.safeParse(
          response.body
        );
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
        const receipt = jumiaHistoryRetryReceiptSchema.safeParse(response.body);
        if (receipt.success && receipt.data.batchId === batchId) {
          const { requeued } = receipt.data;
          retries.set(scopeKey, { kind: 'recorded' });
          setRetryRecorded(true);
          setNotice(
            `Retry recorded for ${requeued} duplicate ${requeued === 1 ? 'check' : 'checks'}. No feed was sent by this request.`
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
      if (
        pendingRetry?.kind === 'pending' &&
        retries.get(scopeKey) === pendingRetry
      )
        retries.set(scopeKey, { kind: 'uncertain', id: pendingRetry.id });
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
            disabled={
              !enabled ||
              pending ||
              (mode === 'retry-preflight' && retryRecorded)
            }
            onClick={() => {
              void run(mode);
            }}
          >
            {mode === 'observe' && hasContinuation
              ? 'Continue Jumia refresh'
              : mode === 'retry-preflight' && retryRecorded
                ? 'Duplicate-check retry recorded'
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
            {' · Checked '}
            <time dateTime={fresh.checkedAt}>{fresh.checkedAt}</time>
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
