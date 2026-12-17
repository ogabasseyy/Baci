'use client';

import { useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { merchantIdParamSchema } from '@/schemas/merchant-id-param';
import {
  type JumiaCachedHistoryAccess,
  JumiaCachedHistoryPanel,
} from './jumia-cached-history-panel';
import { JumiaHistoryBatchList } from './jumia-history-batch-list';
import { JumiaHistoryCancellation } from './jumia-history-cancellation';
import type {
  JumiaCancellationMode,
  JumiaCancellationOutcome,
} from './jumia-history-cancellation-request';
import { JumiaHistoryRecovery } from './jumia-history-recovery';

type Entry =
  | { kind: 'pending'; mode: JumiaCancellationMode }
  | { kind: 'success' | 'uncertain'; revision: number }
  | { kind: 'conflict' | 'held' };

// Intent admission lives for this browser document, not a React mount.
// Never evict an unresolved attempt to make room for another mutation.
const MAX_TRACKED_ATTEMPTS = 128;
const full: Entry = { kind: 'held' };
const attempts = new Map<string, Entry>();
const collectionRevisions = new Map<string, number>();
const subscribers = new Set<() => void>();
let reconciliationRevision = 0;

function subscribe(listener: () => void) {
  subscribers.add(listener);
  return () => subscribers.delete(listener);
}

function readAttempt(key: string): Entry | null {
  return (
    attempts.get(key) ?? (attempts.size >= MAX_TRACKED_ATTEMPTS ? full : null)
  );
}

function record(key: string, entry: Entry) {
  attempts.set(key, entry);
  for (const notify of subscribers) notify();
}

function allowsMode(attempt: Entry | null, mode: JumiaCancellationMode) {
  return attempt === null || (attempt.kind === 'conflict' && mode === 'unsent');
}

function settleAttempt(
  merchantId: string,
  key: string,
  mode: JumiaCancellationMode,
  outcome: JumiaCancellationOutcome
) {
  const attempt = attempts.get(key);
  if (attempt?.kind !== 'pending' || attempt.mode !== mode) return false;
  if (outcome.kind === 'success' || outcome.kind === 'uncertain') {
    const revision = ++reconciliationRevision;
    // Notify the merchant's collection even if a different detail is selected.
    collectionRevisions.set(merchantId, revision);
    record(key, { kind: outcome.kind, revision });
  } else {
    record(
      key,
      outcome.kind === 'conflict' ? { kind: 'conflict' } : { kind: 'held' }
    );
  }
  return true;
}

/** Saved history for the authenticated R2 collection, detail and cancellation. */
export function JumiaHistoryPanel({
  merchantId,
}: {
  merchantId: string | null;
}) {
  const merchant = merchantIdParamSchema.safeParse(merchantId);
  const scope = merchant.success ? merchant.data.toLowerCase() : null;
  return (
    <section aria-label="Saved Jumia export history" className="grid gap-4">
      {scope ? (
        <MerchantHistory key={scope} merchantId={scope} />
      ) : (
        <p role="status">
          Select a merchant to see saved Jumia export history.
        </p>
      )}
    </section>
  );
}

function MerchantHistory({ merchantId }: { merchantId: string }) {
  const [batchId, setBatchId] = useState<string | null>(null);
  const listRevision = useSyncExternalStore(
    subscribe,
    () => collectionRevisions.get(merchantId) ?? 0,
    () => 0
  );
  const [denied, setDenied] = useState(false);
  const live = useRef(false);

  useLayoutEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);

  function deny() {
    if (!live.current) return;
    live.current = false;
    setBatchId(null);
    setDenied(true);
  }

  if (denied) {
    return (
      <p role="alert">
        Saved Jumia export history is unavailable for this merchant.
      </p>
    );
  }

  return (
    <>
      <JumiaHistoryBatchList
        key={listRevision}
        merchantId={merchantId}
        selectedBatchId={batchId}
        onSelect={(id) => {
          if (live.current) setBatchId(id.toLowerCase());
        }}
        onDenied={deny}
      />
      {batchId && (
        <SelectedBatch
          key={batchId}
          merchantId={merchantId}
          batchId={batchId}
          onDenied={deny}
          isMerchantActive={() => live.current}
        />
      )}
    </>
  );
}

function SelectedBatch({
  merchantId,
  batchId,
  onDenied,
  isMerchantActive,
}: {
  merchantId: string;
  batchId: string;
  onDenied: () => void;
  isMerchantActive: () => boolean;
}) {
  const key = `${merchantId}:${batchId}`;
  const attempt = useSyncExternalStore(
    subscribe,
    () => readAttempt(key),
    () => null
  );
  const cancellationRevision =
    attempt?.kind === 'success' || attempt?.kind === 'uncertain'
      ? attempt.revision
      : 0;
  const [readRevision, setReadRevision] = useState(0);
  const revision = `${cancellationRevision}:${readRevision}`;
  const [observed, setObserved] = useState<{
    revision: string;
    access: JumiaCachedHistoryAccess;
  } | null>(null);
  const committedAccess = useRef<typeof observed>(null);
  const live = useRef(false);

  useLayoutEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);

  const access = observed?.revision === revision ? observed.access : 'checking';
  const readReady = access === 'ready';

  return (
    <div className="grid gap-3">
      <JumiaCachedHistoryPanel
        key={revision}
        merchantId={merchantId}
        batchId={batchId}
        onAccessChange={(access) => {
          if (!live.current) return;
          committedAccess.current = { revision, access };
          if (access === 'denied') onDenied();
          else
            setObserved((prior) =>
              prior?.revision === revision && prior.access === access
                ? prior
                : { revision, access }
            );
        }}
      />
      {(attempt?.kind === 'success' || attempt?.kind === 'uncertain') && (
        <p role="status">
          {attempt.kind === 'uncertain'
            ? 'The cancellation outcome is unconfirmed. This batch stays locked against repeat cancellation.'
            : 'Cancellation was recorded. This batch stays locked against repeat cancellation.'}
          {access === 'checking' && ' Checking the saved batch again.'}
          {access === 'unavailable' &&
            ' The saved refresh did not finish. You can retry the failed read.'}
        </p>
      )}
      {attempt?.kind === 'held' && (
        <p role="status">
          Cancellation is held for this batch. Saved history is still available.
        </p>
      )}
      <JumiaHistoryRecovery
        merchantId={merchantId}
        batchId={batchId}
        enabled={readReady}
        onDenied={onDenied}
        onObserved={() => setReadRevision((value) => value + 1)}
        onRetried={() => {
          setReadRevision((value) => value + 1);
          collectionRevisions.set(merchantId, ++reconciliationRevision);
          for (const notify of subscribers) notify();
        }}
      />
      <JumiaHistoryCancellation
        merchantId={merchantId}
        batchId={batchId}
        admission={{
          whole: readReady && allowsMode(attempt, 'whole'),
          unsent: readReady && allowsMode(attempt, 'unsent'),
          begin(mode) {
            if (
              !readReady ||
              committedAccess.current?.revision !== revision ||
              committedAccess.current.access !== 'ready' ||
              !live.current ||
              !isMerchantActive() ||
              !allowsMode(readAttempt(key), mode)
            ) {
              return false;
            }
            record(key, { kind: 'pending', mode });
            return true;
          },
          settle(mode, outcome) {
            if (
              settleAttempt(merchantId, key, mode, outcome) &&
              outcome.kind === 'denied' &&
              live.current &&
              isMerchantActive()
            ) {
              onDenied();
            }
          },
        }}
      />
    </div>
  );
}
