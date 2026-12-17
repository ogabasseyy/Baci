// @vitest-environment jsdom
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { JumiaCachedHistoryPanel } from './jumia-cached-history-panel';
import {
  batch,
  feeds,
  itemCursor,
  items,
  selection,
  useMockR2Detail,
} from './jumia-cached-history-panel.test-support';

describe('saved Jumia duplicate preflight', () => {
  const { request, requests } = useMockR2Detail();
  const savedItems = () => screen.getByRole('region', { name: 'Saved items' });

  it.each([
    ['queued', /waiting to check the seller SKU/i, null],
    ['checking', /seller SKU check was in progress/i, null],
    ['not_found', /no matching seller SKU found/i, null],
    ['found', /existing seller SKU found/i, /blocked.*did not link/i],
    ['ambiguous', /seller SKU check was inconclusive/i, /verify in Jumia/i],
    ['failed', /could not check the seller SKU/i, /verify in Jumia/i],
  ])('shows %s as saved duplicate evidence, separate from submission', async (status, label, guidance) => {
    render(<JumiaCachedHistoryPanel {...selection} />);

    await act(async () => {
      request('items').respond({
        ...items,
        batch: { ...batch, status: 'preflight_blocked' },
        items: [
          {
            ...items.items[0],
            duplicateCheckStatus: status,
            batchFeedId: null,
            submissionStatus: 'queued',
          },
        ],
      });
      request('feeds').respond({ ...feeds, feeds: [] });
    });

    const row = within(savedItems()).getByRole('listitem');
    expect(within(row).getByText(/saved duplicate check:/i)).toHaveTextContent(
      label
    );
    expect(within(row).getByText(/submission not started/i)).toBeVisible();
    expect(row).toHaveTextContent(
      /feed status unknown.*QC status unknown.*product unknown.*visibility unknown/i
    );
    if (guidance) expect(row).toHaveTextContent(guidance);
    if (status === 'found') {
      expect(row).toHaveTextContent(/check the existing listing in Jumia/i);
      expect(row).toHaveTextContent(/cancel unsent work if appropriate/i);
      expect(row).toHaveTextContent(
        /resolve the conflict before confirming a new selection/i
      );
    }
    expect(within(row).queryByRole('button')).not.toBeInTheDocument();
    expect(within(row).queryByRole('link')).not.toBeInTheDocument();
    expect(requests).toHaveLength(2);
  });

  it('keeps loaded coverage tied to the selection even on a terminal partial page', async () => {
    const { rerender } = render(<JumiaCachedHistoryPanel {...selection} />);
    await act(async () =>
      request('items').respond({ ...items, nextCursor: itemCursor })
    );

    expect(savedItems()).toHaveTextContent(/loaded 1 of 60 original items/i);
    expect(savedItems()).toHaveTextContent(/item history is incomplete/i);
    fireEvent.click(
      within(savedItems()).getByRole('button', { name: 'Load more items' })
    );
    await act(async () => request('items', 1).respond({ ...items, items: [] }));
    expect(savedItems()).toHaveTextContent(/loaded 1 of 60 original items/i);
    expect(savedItems()).toHaveTextContent(/item history is incomplete/i);

    rerender(
      <JumiaCachedHistoryPanel
        {...selection}
        batchId="30000000-0000-4000-8000-000000000004"
      />
    );
    expect(savedItems()).not.toHaveTextContent(
      /loaded 1 of 60 original items/i
    );
  });

  it('rejects unrecognized duplicate evidence instead of rendering provider content', async () => {
    render(<JumiaCachedHistoryPanel {...selection} />);

    await act(async () =>
      request('items').respond({
        ...items,
        items: [
          {
            ...items.items[0],
            duplicateCheckStatus: '<img src="provider-detail">',
          },
        ],
      })
    );

    expect(within(savedItems()).getByRole('alert')).toHaveTextContent(
      /could not load saved items/i
    );
    expect(savedItems()).not.toHaveTextContent(/provider-detail/i);
    expect(within(savedItems()).queryByRole('img')).not.toBeInTheDocument();
  });
});
