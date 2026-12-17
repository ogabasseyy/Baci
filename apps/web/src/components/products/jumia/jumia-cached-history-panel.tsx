'use client';

import { type ReactNode, useLayoutEffect } from 'react';
import { Button } from '@/components/ui/button';
import { jumiaProductExportBatchDetailRequestScopeSchema } from '@/schemas/jumia/product-export-batch-detail-wire';
import { merchantIdParamSchema } from '@/schemas/merchant-id-param';
import {
  type JumiaCachedHistoryPageState,
  latestSavedPage,
  protectedEvidence,
} from './jumia-cached-history-page-state';
import { JumiaCachedHistorySummary } from './jumia-cached-history-summary';
import { useJumiaCachedHistoryPages } from './jumia-cached-history-use-pages';

type Props = {
  merchantId: string | null;
  batchId: string | null;
  onAccessChange?: (access: JumiaCachedHistoryAccess) => void;
};
type Scope = JumiaCachedHistoryPageState['scope'];
export type JumiaCachedHistoryAccess =
  | 'checking'
  | 'ready'
  | 'closed'
  | 'unavailable'
  | 'denied';

export function JumiaCachedHistoryPanel({
  merchantId,
  batchId,
  onAccessChange,
}: Props) {
  const merchant = merchantIdParamSchema.safeParse(merchantId);
  const batch =
    jumiaProductExportBatchDetailRequestScopeSchema.shape.batchId.safeParse(
      batchId
    );
  const scope =
    merchant.success && batch.success
      ? { merchantId: merchant.data.toLowerCase(), batchId: batch.data }
      : null;
  return (
    <section
      aria-label="Jumia saved history"
      className="grid gap-4 rounded-md border p-4"
    >
      <div>
        <h3 className="font-medium">Jumia export history</h3>
        <p className="text-sm text-muted-foreground">
          Saved records only, not a live confirmation of Jumia submission,
          approval, or visibility.
        </p>
      </div>
      {scope ? (
        <SelectedHistory
          // Clear old records at commit, not after a selection-change effect.
          key={`${scope.merchantId}:${scope.batchId}`}
          scope={scope}
          onAccessChange={onAccessChange}
        />
      ) : (
        <p className="text-sm">
          Select a merchant and export batch to see saved history.
        </p>
      )}
    </section>
  );
}

const disputedMessage = 'Receipt disputed; creation remains unresolved';

function savedAccess(
  pages: JumiaCachedHistoryPageState | null,
  latest: ReturnType<typeof latestSavedPage>
): JumiaCachedHistoryAccess {
  if (!pages) return 'denied';
  // Both exact first pages must be validated before cancellation is offered.
  if (!latest || !pages.items.pages.length || !pages.feeds.pages.length) {
    return pages.items.pending || pages.feeds.pending
      ? 'checking'
      : 'unavailable';
  }
  return latest.batch.status === 'cancelled' ||
    latest.batch.cancelledItems === latest.batch.totalItems
    ? 'closed'
    : 'ready';
}

function SelectedHistory({
  scope,
  onAccessChange,
}: {
  scope: Scope;
  onAccessChange?: Props['onAccessChange'];
}) {
  const { pages, load, retry } = useJumiaCachedHistoryPages(scope);
  const latest = pages && latestSavedPage(pages);
  const access = savedAccess(pages, latest);
  useLayoutEffect(() => {
    onAccessChange?.(access);
  }, [access, onAccessChange]);

  if (!pages) {
    return (
      <div className="grid gap-2 justify-items-start">
        <p role="alert">Saved history is unavailable for this selection.</p>
        <Button type="button" variant="outline" onClick={retry}>
          Retry saved history
        </Button>
      </div>
    );
  }

  const items = pages.items.pages.flatMap((page) => page.rows);
  const feeds = pages.feeds.pages.flatMap((page) => page.feeds);
  const { counts, disputedFeedIds } = protectedEvidence(pages);
  return (
    <>
      <p className="text-sm break-all">Selected batch: {scope.batchId}</p>
      {latest && (
        <JumiaCachedHistorySummary
          updatedAt={latest.batch.updatedAt}
          destinationLabel={latest.destinationLabel}
          connectionNotice={latest.connectionNotice}
          original={latest.counts.original}
          cancelled={latest.counts.cancelled}
          counts={counts}
        />
      )}
      <HistorySection
        section="items"
        stream={pages.items}
        hasRows={items.length > 0}
        onLoad={() => load('items')}
      >
        {latest && (
          <p className="text-sm text-muted-foreground">
            {pages.items.discardedRows
              ? `Showing ${items.length} ${items.length === 1 ? 'saved item' : 'saved items'} after ${pages.items.discardedRows} earlier items.`
              : `Loaded ${items.length} of ${latest.counts.original} original items.`}
            {(pages.items.seenIds.size !== latest.counts.original ||
              pages.items.nextCursor !== null) &&
              ' Item history is incomplete for this selection.'}
          </p>
        )}
        {items.length > 0 && (
          <p className="text-sm text-muted-foreground">
            Each item’s status reflects the saved batch state from its item
            page.
          </p>
        )}
        {items.length > 0 && (
          <ul className="grid gap-2 text-sm">
            {items.map((item) => (
              <li key={item.id} className="grid gap-1 rounded-md border p-2">
                <p className="break-all">
                  Source product: {item.sourceProductId}
                </p>
                {item.sourceVariantId && (
                  <p className="break-all">
                    Source variant: {item.sourceVariantId}
                  </p>
                )}
                <p>Saved duplicate check: {item.duplicateCheck.label}</p>
                {item.duplicateCheck.guidance && (
                  <p className="text-muted-foreground">
                    {item.duplicateCheck.guidance}
                  </p>
                )}
                <p>
                  {item.batchFeedId && disputedFeedIds.has(item.batchFeedId)
                    ? disputedMessage
                    : item.submission.label}
                </p>
                {item.savedLifecycle ? (
                  <p className="text-muted-foreground">
                    {item.feed.label} · Saved, unverified · Product found · QC{' '}
                    {item.savedLifecycle.listing.qc.replaceAll('-', ' ')} ·{' '}
                    {item.savedLifecycle.listing.clientListing} ·{' '}
                    {item.savedLifecycle.listing.visibility.replaceAll(
                      '-',
                      ' '
                    )}{' '}
                    · Last checked{' '}
                    <time dateTime={item.savedLifecycle.checkedAt}>
                      {item.savedLifecycle.checkedAt}
                    </time>
                  </p>
                ) : (
                  <p className="text-muted-foreground">
                    {item.feed.label} · {item.qc.label} · {item.product.label} ·{' '}
                    {item.visibility.label}
                  </p>
                )}
              </li>
            ))}
          </ul>
        )}
      </HistorySection>
      <HistorySection
        section="feeds"
        stream={pages.feeds}
        hasRows={feeds.length > 0}
        onLoad={() => load('feeds')}
      >
        {feeds.length > 0 && (
          <ul className="grid gap-2 text-sm">
            {feeds.map((feed) => (
              <li key={feed.id} className="grid gap-1 rounded-md border p-2">
                <p className="break-all">
                  {disputedFeedIds.has(feed.id)
                    ? disputedMessage
                    : feed.receipt.kind === 'recorded'
                      ? `Saved feed receipt: ${feed.receipt.feedId}`
                      : 'No feed receipt recorded'}
                </p>
                {!disputedFeedIds.has(feed.id) && (
                  <p className="text-muted-foreground">
                    Saved feed status: {feed.status.replaceAll('_', ' ')}
                  </p>
                )}
              </li>
            ))}
          </ul>
        )}
      </HistorySection>
    </>
  );
}

function HistorySection({
  section,
  stream,
  hasRows,
  onLoad,
  children,
}: {
  section: 'items' | 'feeds';
  stream: JumiaCachedHistoryPageState['items' | 'feeds'];
  hasRows: boolean;
  onLoad: () => void;
  children: ReactNode;
}) {
  const title = section === 'items' ? 'Items' : 'Feeds';
  const failed = stream.status === 'stale' || stream.status === 'unavailable';
  const hasMore = typeof stream.nextCursor === 'string';
  return (
    <section aria-label={`Saved ${section}`} className="grid gap-2">
      <h4 className="font-medium">{title}</h4>
      {stream.pending && <p role="status">Loading saved {section}…</p>}
      {failed && !stream.pending && (
        <p role="alert">
          {stream.status === 'stale'
            ? `Could not load more saved ${section}. Showing earlier saved ${section}.`
            : `Could not load saved ${section}.`}
        </p>
      )}
      {stream.status === 'cached' && !stream.pending && !hasRows && (
        <p role="status">No saved {section} returned for this batch.</p>
      )}
      {children}
      {(failed || hasMore) && (
        <Button
          type="button"
          variant="outline"
          className="justify-self-start"
          onClick={onLoad}
          disabled={Boolean(stream.pending)}
        >
          {failed ? `Retry ${section}` : `Load more ${section}`}
        </Button>
      )}
    </section>
  );
}
