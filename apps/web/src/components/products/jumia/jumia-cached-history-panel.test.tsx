// @vitest-environment jsdom
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { useLayoutEffect } from 'react';
import { describe, expect, it } from 'vitest';
import { encodeJumiaProductExportBatchCursor } from '../../../schemas/jumia/product-export-batch-control';
import { JumiaCachedHistoryPanel } from './jumia-cached-history-panel';
import {
  batch,
  feedCursor,
  feeds,
  itemCursor,
  items,
  selection,
  useMockR2Detail,
} from './jumia-cached-history-panel.test-support';

describe('Jumia cached history detail', () => {
  const { request, requests } = useMockR2Detail();
  const panel = () =>
    screen.getByRole('region', { name: 'Jumia saved history' });
  const click = (name: string) =>
    fireEvent.click(within(panel()).getByRole('button', { name }));

  it.each([
    'merchantId',
    'batchId',
  ] as const)('does not request history without an explicit valid %s', (field) => {
    const { rerender } = render(
      <JumiaCachedHistoryPanel {...{ ...selection, [field]: null }} />
    );
    expect(panel()).toHaveTextContent(/select a merchant and export batch/i);
    rerender(
      <JumiaCachedHistoryPanel {...{ ...selection, [field]: 'invalid/id' }} />
    );
    expect(panel()).toHaveTextContent(/select a merchant and export batch/i);
    expect(requests).toHaveLength(0);
  });

  it('loads the two exact R2 sections independently and does not turn a saved receipt into item approval', async () => {
    render(<JumiaCachedHistoryPanel {...selection} />);
    expect(panel()).toHaveTextContent(/loading saved items/i);
    expect(panel()).toHaveTextContent(/loading saved feeds/i);
    expect(request('items')).toMatchObject({ ...selection, cursor: null });
    expect(request('feeds')).toMatchObject({ ...selection, cursor: null });

    await act(async () =>
      request('feeds').respond({
        ...feeds,
        batch: {
          ...batch,
          cancelledItems: 4,
          updatedAt: '2026-12-02T13:00:00.123457+01:00',
        },
      })
    );
    expect(panel()).toHaveTextContent(/saved feed receipt: saved-receipt/i);
    expect(panel()).toHaveTextContent(/loading saved items/i);

    // The item response arrives later but describes an older batch snapshot.
    await act(async () => request('items').respond(items));
    expect(panel()).toHaveTextContent(/original items\s*60/i);
    expect(panel()).toHaveTextContent(/cancelled items\s*4/i);
    expect(panel()).toHaveTextContent(/saved creation confirmed/i);
    expect(panel()).toHaveTextContent(/QC status unknown/i);
    expect(panel()).toHaveTextContent(/product unknown/i);
    expect(panel()).toHaveTextContent(/visibility unknown/i);
    expect(panel()).toHaveTextContent(/not a live confirmation/i);
    expect(within(panel()).queryByText(/^approved$/i)).not.toBeInTheDocument();
    expect(requests).toHaveLength(2);
  });

  it('keeps a late dispute visible across an earlier item page with the same batch timestamp', async () => {
    render(<JumiaCachedHistoryPanel {...selection} />);
    await act(async () =>
      request('items').respond({
        ...items,
        protectedHistory: {
          batchId: batch.id,
          observedAt: '2026-12-17T01:00:00Z',
          attempted: 1,
          receipted: 1,
          unresolved: 0,
          disputed: 0,
          disputes: [],
        },
      })
    );
    await act(async () =>
      request('feeds').respond({
        ...feeds,
        protectedHistory: {
          batchId: batch.id,
          observedAt: '2026-12-17T01:00:01Z',
          attempted: 1,
          receipted: 0,
          unresolved: 1,
          disputed: 1,
          disputes: [feeds.feeds[0].id],
        },
      })
    );

    expect(panel()).toHaveTextContent(/items with disputed evidence\s*1/i);
    expect(
      within(panel()).getByRole('region', { name: 'Saved items' })
    ).toHaveTextContent(/receipt disputed/i);
    expect(panel()).not.toHaveTextContent('saved-receipt');
  });

  it('does not let an older feed projection overwrite newer item summary counts when dispute totals tie', async () => {
    render(<JumiaCachedHistoryPanel {...selection} />);
    await act(async () =>
      request('items').respond({
        ...items,
        protectedHistory: {
          batchId: batch.id,
          observedAt: '2026-12-17T01:00:01Z',
          attempted: 2,
          receipted: 2,
          unresolved: 0,
          disputed: 0,
          disputes: [],
        },
      })
    );
    await act(async () =>
      request('feeds').respond({
        ...feeds,
        protectedHistory: {
          batchId: batch.id,
          observedAt: '2026-12-17T01:00:00Z',
          attempted: 2,
          receipted: 1,
          unresolved: 1,
          disputed: 0,
          disputes: [],
        },
      })
    );

    expect(panel()).toHaveTextContent(
      /items with a recorded, undisputed feed receipt\s*2/i
    );
    expect(panel()).toHaveTextContent(/unresolved attempted items\s*0/i);
  });

  it('pages each stream only with its own advertised cursor and retries an unavailable continuation', async () => {
    render(<JumiaCachedHistoryPanel {...selection} />);
    await act(async () => {
      request('items').respond({ ...items, nextCursor: itemCursor });
      request('feeds').respond({ ...feeds, nextCursor: feedCursor });
    });

    click('Load more items');
    click('Load more feeds');
    expect(request('items', 1).cursor).toBe(itemCursor);
    expect(request('feeds', 1).cursor).toBe(feedCursor);
    await act(async () => {
      request('items', 1).respond({ error: 'do not expose' }, 503);
      request('feeds', 1).respond({ ...feeds, feeds: [] });
    });
    expect(within(panel()).getByRole('alert')).toHaveTextContent(
      /earlier saved items/i
    );
    expect(panel()).not.toHaveTextContent('do not expose');
    expect(panel()).toHaveTextContent(/saved creation confirmed/i);
    expect(panel()).toHaveTextContent('saved-receipt');
    expect(
      within(panel()).queryByRole('button', { name: 'Load more feeds' })
    ).not.toBeInTheDocument();

    click('Retry items');
    expect(request('items', 2).cursor).toBe(itemCursor);
    await act(async () => request('items', 2).respond({ ...items, items: [] }));
    expect(within(panel()).queryByRole('alert')).not.toBeInTheDocument();
    expect(panel()).toHaveTextContent(/saved creation confirmed/i);
    expect(requests).toHaveLength(5);
  });

  it('does not present a mismatched first response as empty history and retries only the failed section', async () => {
    render(<JumiaCachedHistoryPanel {...selection} />);
    await act(async () => {
      request('items').respond(feeds);
      request('feeds').respond({ ...feeds, feeds: [] });
    });
    expect(within(panel()).getByRole('alert')).toHaveTextContent(
      /could not load saved items/i
    );
    expect(panel()).not.toHaveTextContent(/no saved items/i);
    expect(panel()).toHaveTextContent(/no saved feeds/i);
    click('Retry items');
    expect(request('items', 1).cursor).toBeNull();
    await act(async () => request('items', 1).respond({ ...items, items: [] }));
    expect(panel()).toHaveTextContent(/no saved items/i);
    expect(requests).toHaveLength(3);
  });

  it.each([
    401, 403, 404,
  ])('clears both protected streams on a %s continuation even if the sibling arrives late', async (status) => {
    render(<JumiaCachedHistoryPanel {...selection} />);
    await act(async () => {
      request('items').respond({ ...items, nextCursor: itemCursor });
      request('feeds').respond({ ...feeds, nextCursor: feedCursor });
    });
    click('Load more items');
    click('Load more feeds');
    await act(async () =>
      request('items', 1).respond({ error: 'hidden' }, status)
    );
    expect(within(panel()).getByRole('alert')).toHaveTextContent(
      /saved history is unavailable/i
    );
    expect(panel()).not.toHaveTextContent(
      /saved-receipt|test-ng|original items|submission unknown/i
    );
    expect(request('feeds', 1).signal?.aborted).toBe(true);

    await act(async () => request('feeds', 1).respond(feeds));
    expect(panel()).not.toHaveTextContent('saved-receipt');
    click('Retry saved history');
    expect(request('items', 2).cursor).toBeNull();
    expect(request('feeds', 2).cursor).toBeNull();
  });

  it.each([
    { merchantId: '10000000-0000-4000-8000-000000000002' },
    { batchId: '30000000-0000-4000-8000-000000000004' },
  ])('never commits previous selection content when changing to %j', async (change) => {
    const next = { ...selection, ...change };
    const committed: string[] = [];
    function Probe({ current }: { current: typeof selection }) {
      useLayoutEffect(() => {
        committed.push(panel().textContent ?? '');
      });
      return <JumiaCachedHistoryPanel {...current} />;
    }

    const { rerender } = render(<Probe current={selection} />);
    await act(async () => request('items').respond(items));
    expect(panel()).toHaveTextContent('test-ng');

    rerender(<Probe current={next} />);
    expect(committed[1]).toMatch(/loading saved items/i);
    expect(committed[1]).not.toMatch(/test-ng|submission unknown/i);
    expect(request('feeds').signal?.aborted).toBe(true);
    expect(request('items', 1)).toMatchObject({ ...next, cursor: null });
    expect(request('feeds', 1)).toMatchObject({ ...next, cursor: null });

    // The mocked server intentionally ignores abort, and the merchant-only
    // change has the same batch ID as the late response.
    await act(async () => request('feeds').respond(feeds));
    expect(panel()).not.toHaveTextContent(/test-ng|saved-receipt/i);
    await act(async () =>
      request('feeds', 1).respond({
        ...feeds,
        batch: { ...batch, id: next.batchId, businessClientCode: 'new-ng' },
        feeds: [],
      })
    );
    expect(panel()).toHaveTextContent('new-ng');
  });

  it('loads the next item window without retaining the earliest pages or holding the feed stream', async () => {
    render(<JumiaCachedHistoryPanel {...selection} />);
    await act(async () =>
      request('feeds').respond({ ...feeds, nextCursor: feedCursor })
    );
    for (let index = 0; index < 10; index++) {
      if (index > 0) click('Load more items');
      const row = {
        ...items.items[0],
        id: `50000000-0000-4000-8000-0000000000${index.toString().padStart(2, '0')}`,
      };
      const nextCursor = encodeJumiaProductExportBatchCursor(
        { ...selection, kind: 'item' },
        row
      );
      await act(async () =>
        request('items', index).respond({ ...items, items: [row], nextCursor })
      );
    }
    expect(panel()).toHaveTextContent(/loaded 10 of 60 original items/i);
    expect(panel()).toHaveTextContent(/item history is incomplete/i);
    click('Load more items');
    await act(async () =>
      request('items', 10).respond({
        ...items,
        items: [
          { ...items.items[0], id: '50000000-0000-4000-8000-000000000099' },
        ],
        nextCursor: null,
      })
    );
    expect(panel()).toHaveTextContent(
      /showing 1 saved item after 10 earlier items/i
    );
    expect(
      within(panel()).getAllByText(/saved creation confirmed/i)
    ).toHaveLength(1);
    click('Load more feeds');
    expect(request('feeds', 1).cursor).toBe(feedCursor);
    expect(requests.filter((entry) => entry.section === 'items')).toHaveLength(
      11
    );
  });
});
