import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { merchantIdParamSchema } from '@/schemas/merchant-id-param';
import {
  JUMIA_BATCH_LIST_LIMIT,
  type JumiaHistoryBatchCursor,
  type JumiaHistoryBatchPage,
  parseJumiaHistoryBatchListPage,
} from './jumia-history-batch-list-page';

type Props = {
  merchantId: string | null;
  selectedBatchId?: string | null;
  onSelect: (batchId: string) => void;
  onDenied?: () => void;
};

type State =
  | {
      kind: 'loading' | 'error' | 'invalid';
      after: JumiaHistoryBatchCursor | null;
    }
  | { kind: 'denied' }
  | { kind: 'ready'; page: JumiaHistoryBatchPage; hasPrevious: boolean };

const LIST_PATH = '/api/marketplace/jumia/products/export-batches';

async function readPage(
  merchantId: string,
  after: JumiaHistoryBatchCursor | null,
  signal: AbortSignal
): Promise<State> {
  const query = new URLSearchParams({
    merchantId,
    limit: String(JUMIA_BATCH_LIST_LIMIT),
  });
  if (after) query.set('cursor', after.cursor);
  let response: Response;
  try {
    response = await fetch(`${LIST_PATH}?${query}`, {
      method: 'GET',
      credentials: 'same-origin',
      cache: 'no-store',
      redirect: 'error',
      signal,
    });
  } catch {
    return { kind: 'error', after };
  }
  if (
    response.status === 401 ||
    response.status === 403 ||
    response.status === 404
  ) {
    return { kind: 'denied' };
  }
  if (response.status === 400) return { kind: 'invalid', after };
  if (!response.ok) return { kind: 'error', after };

  try {
    const payload: unknown = await response.json();
    const page = parseJumiaHistoryBatchListPage(payload, merchantId, after);
    return page
      ? { kind: 'ready', page, hasPrevious: after !== null }
      : { kind: 'invalid', after };
  } catch {
    return { kind: 'invalid', after };
  }
}

// Use inside the client wizard: onSelect is a local callback, not an RSC prop.
export function JumiaHistoryBatchList({
  merchantId,
  selectedBatchId,
  onSelect,
  onDenied,
}: Props) {
  const merchant = merchantIdParamSchema.safeParse(merchantId);
  const scope = merchant.success ? merchant.data.toLowerCase() : null;

  return (
    <section
      aria-label="Jumia saved export batches"
      className="grid gap-4 rounded-md border p-4"
    >
      <div>
        <h3 className="font-medium">Jumia export batches</h3>
        <p className="text-sm text-muted-foreground">
          Cached records only. This is not a live confirmation of Jumia
          approval, submission, or visibility.
        </p>
      </div>
      {scope ? (
        // Remount the view on merchant change so no old data reaches layout effects.
        <ScopedBatchList
          key={scope}
          merchantId={scope}
          selectedBatchId={selectedBatchId}
          onSelect={onSelect}
          onDenied={onDenied}
        />
      ) : (
        <p role="status" className="text-sm">
          Select a merchant to see saved export batches.
        </p>
      )}
    </section>
  );
}

function ScopedBatchList({
  merchantId,
  selectedBatchId,
  onSelect,
  onDenied,
}: {
  merchantId: string;
  selectedBatchId?: Props['selectedBatchId'];
  onSelect: Props['onSelect'];
  onDenied?: Props['onDenied'];
}) {
  const [state, setState] = useState<State>({ kind: 'loading', after: null });
  const request = state.kind === 'loading' ? state : null;
  const page = state.kind === 'ready' ? state.page : null;
  const activePage = useRef<JumiaHistoryBatchPage | null>(null);

  useEffect(() => {
    if (!request) return;
    const controller = new AbortController();
    void readPage(merchantId, request.after, controller.signal).then(
      (outcome) => {
        if (!controller.signal.aborted) {
          setState((current) => (current === request ? outcome : current));
        }
      }
    );
    return () => controller.abort();
  }, [merchantId, request]);

  useLayoutEffect(() => {
    activePage.current = page;
    return () => {
      activePage.current = null;
    };
  }, [page]);

  const denied = state.kind === 'denied';
  useLayoutEffect(() => {
    if (denied) onDenied?.();
  }, [denied, onDenied]);

  function navigate(after: JumiaHistoryBatchCursor | null) {
    if (page) {
      if (page !== activePage.current) return;
      activePage.current = null;
    }
    setState((current) =>
      current === state ? { kind: 'loading', after } : current
    );
  }

  if (state.kind === 'denied') {
    return (
      <p role="alert">
        Saved export batches are unavailable for this merchant.
      </p>
    );
  }

  const canRestart =
    state.kind === 'ready'
      ? state.hasPrevious
      : !request && state.after !== null;

  return (
    <>
      <p role="status" className="text-sm">
        {request && 'Loading saved export batches…'}
        {page &&
          (page.batches.length === 0
            ? 'No saved export batches on this page.'
            : `Showing ${page.batches.length} saved export ${page.batches.length === 1 ? 'batch' : 'batches'}.`)}
      </p>
      {state.kind === 'invalid' && (
        <p role="alert">Invalid saved batch response.</p>
      )}
      {state.kind === 'error' && (
        <div className="grid justify-items-start gap-2">
          <p role="alert">Could not load saved export batches.</p>
          <Button
            type="button"
            variant="outline"
            onClick={() => navigate(state.after)}
          >
            Retry saved batches
          </Button>
        </div>
      )}
      {page && page.batches.length > 0 && (
        <ul className="grid gap-2 text-sm">
          {page.batches.map((batch) => {
            const selected = batch.id.toLowerCase() === selectedBatchId;
            return (
              <li
                key={batch.id}
                className="grid justify-items-start gap-2 rounded-md border p-3"
              >
                <Button
                  type="button"
                  variant={selected ? 'secondary' : 'outline'}
                  aria-current={selected || undefined}
                  className="h-auto min-h-11 flex-wrap whitespace-normal break-all text-left"
                  onClick={() => {
                    if (activePage.current === page) onSelect(batch.id);
                  }}
                >
                  Select batch {batch.id}
                  {selected && (
                    <span aria-hidden="true" className="text-xs font-semibold">
                      Selected
                    </span>
                  )}
                </Button>
                <dl className="flex flex-wrap gap-x-4 gap-y-2">
                  <div>
                    <dt>Cached status</dt>
                    <dd>{batch.status.replaceAll('_', ' ')}</dd>
                  </div>
                  <div>
                    <dt>Cached destination</dt>
                    <dd className="break-all">
                      {batch.countryCode} · {batch.businessClientCode}
                    </dd>
                  </div>
                  <div>
                    <dt>Original items</dt>
                    <dd>{batch.totalItems}</dd>
                  </div>
                  <div>
                    <dt>Cancelled items</dt>
                    <dd>{batch.cancelledItems}</dd>
                  </div>
                  <div>
                    <dt>Cached created</dt>
                    <dd>
                      <time dateTime={batch.createdAt}>{batch.createdAt}</time>
                    </dd>
                  </div>
                  <div>
                    <dt>Cached updated</dt>
                    <dd>
                      <time dateTime={batch.updatedAt}>{batch.updatedAt}</time>
                    </dd>
                  </div>
                </dl>
              </li>
            );
          })}
        </ul>
      )}
      <nav aria-label="Saved batch pages" className="flex flex-wrap gap-2">
        <Button
          type="button"
          variant="outline"
          className="aria-disabled:cursor-default aria-disabled:opacity-50"
          aria-disabled={!canRestart}
          onClick={() => {
            if (canRestart) navigate(null);
          }}
        >
          Back to newest
        </Button>
        <Button
          type="button"
          variant="outline"
          className="aria-disabled:cursor-default aria-disabled:opacity-50"
          aria-disabled={!page?.next}
          onClick={() => {
            if (page?.next) navigate(page.next);
          }}
        >
          Next page
        </Button>
      </nav>
    </>
  );
}
