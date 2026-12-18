// @vitest-environment jsdom
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { encodeJumiaProductExportBatchCursor } from '../../../schemas/jumia/product-export-batch-control';
import { JumiaCachedHistoryPanel } from './jumia-cached-history-panel';
import {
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
