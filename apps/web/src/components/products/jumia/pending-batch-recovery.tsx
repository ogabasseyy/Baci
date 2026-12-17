'use client';

import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import type {
  BatchHandoffReceipt,
  BatchStagingDestination,
  PendingBatchConfirmation,
} from '@/schemas/jumia/verified-batch-handoff';
import { BatchHandoffReceiptView } from './batch-handoff-receipt';
import { pendingBatchConfirmations } from './pending-batch-confirmation';

type Props = {
  actorId: string;
  merchantId: string;
  // Undefined is the merchant-wide Channels recovery surface. Null is a
  // wizard with no eligible destination (including after disconnect).
  selectedDestination?: BatchStagingDestination | null;
};

export function PendingBatchRecovery(props: Props) {
  return (
    <ScopedRecovery
      key={JSON.stringify([
        props.actorId,
        props.merchantId,
        props.selectedDestination === undefined,
        props.selectedDestination,
      ])}
      {...props}
    />
  );
}

function ScopedRecovery({ actorId, merchantId, selectedDestination }: Props) {
  const [saved, setSaved] = useState<PendingBatchConfirmation | null>(null);
  const [receipt, setReceipt] = useState<BatchHandoffReceipt | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const pending = useRef<AbortController | null>(null);

  useEffect(() => {
    const refresh = () =>
      setSaved(pendingBatchConfirmations.load({ actorId, merchantId }));
    refresh();
    window.addEventListener(pendingBatchConfirmations.storageEvent, refresh);
    return () => {
      window.removeEventListener(
        pendingBatchConfirmations.storageEvent,
        refresh
      );
      pending.current?.abort();
    };
  }, [actorId, merchantId]);

  const canRetry =
    selectedDestination === undefined ||
    (selectedDestination !== null &&
      saved !== null &&
      selectedDestination.id === saved.request.integrationId &&
      selectedDestination.shop_id === saved.shopId &&
      selectedDestination.marketplace_key === saved.businessClientCode);

  async function retry() {
    if (!saved || !canRetry || pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    setError(null);
    try {
      const result = await pendingBatchConfirmations.confirm(
        { actorId, merchantId },
        saved,
        controller.signal
      );
      if (controller.signal.aborted) return;
      if (result.receipt) setReceipt(result.receipt);
      else setError(result.refusal);
    } catch {
      if (!controller.signal.aborted) {
        setError('The result is still unknown. Retry this saved confirmation.');
      }
    } finally {
      pending.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  if (!saved && !receipt && !error) return null;
  return (
    <section
      aria-label="Saved Jumia batch confirmation"
      className="grid gap-2 rounded-md border p-3"
    >
      {saved && (
        <>
          <p>
            Saved confirmation for shop {saved.shopId} · NG ·{' '}
            {saved.businessClientCode} ({saved.totalItems}{' '}
            {saved.totalItems === 1 ? 'item' : 'items'}).
          </p>
          {canRetry ? (
            <>
              <p>
                Retry returns the existing batch, or stages it for this original
                shop if it is still eligible. It does not send a feed to Jumia.
              </p>
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={() => void retry()}
              >
                Retry saved batch confirmation
              </Button>
            </>
          ) : (
            <p>
              Open Channels to retry this confirmation for its original shop.
            </p>
          )}
        </>
      )}
      {error && <p role="alert">{error}</p>}
      {receipt && <BatchHandoffReceiptView receipt={receipt} />}
    </section>
  );
}
