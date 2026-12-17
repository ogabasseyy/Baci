'use client';

import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import type {
  BatchHandoffReceipt,
  PendingBatchConfirmation,
} from '@/schemas/jumia/verified-batch-handoff';
import { BatchHandoffReceiptView } from './batch-handoff-receipt';
import { pendingBatchConfirmations } from './pending-batch-confirmation';

type Props = { actorId: string; merchantId: string };

export function PendingBatchRecovery(props: Props) {
  return (
    <ScopedRecovery
      key={JSON.stringify([props.actorId, props.merchantId])}
      {...props}
    />
  );
}

function ScopedRecovery({ actorId, merchantId }: Props) {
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

  async function retry() {
    if (!saved || pending.current) return;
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
      else
        setError(
          'The old confirmation was not accepted; review a new Gaming preview before staging.'
        );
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
            Check the result of your saved confirmation before staging another
            batch.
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
      )}
      {error && <p role="alert">{error}</p>}
      {receipt && <BatchHandoffReceiptView receipt={receipt} />}
    </section>
  );
}
