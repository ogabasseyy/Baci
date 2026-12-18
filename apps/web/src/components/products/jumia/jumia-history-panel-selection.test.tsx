// @vitest-environment jsdom
import { act, render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { encodeJumiaProductExportBatchCursor } from '@/schemas/jumia/product-export-batch-control';
import { batch } from './jumia-cached-history-panel.test-support';
import { JumiaHistoryPanel } from './jumia-history-panel';
import {
  click,
  confirm,
  detail,
  list,
  path,
  scope,
  useMockR2History,
  whole,
} from './jumia-history-panel.test-support';

describe('Jumia saved history selection', () => {
  const { getCalls, postCalls, queue, queueRead, select } = useMockR2History();

  it('refreshes only the merchant list when an attempted A is abandoned for B', async () => {
    const a = scope(81);
    const b = { ...a, batchId: scope(82).batchId };
    const merchantList = {
      batches: [
        { ...batch, id: b.batchId },
        { ...batch, id: a.batchId },
      ],
      nextCursor: null,
    };
    const initialList = queueRead(a);
    const aItems = queueRead(a, 'items');
    const aFeeds = queueRead(a, 'feeds');
    render(<JumiaHistoryPanel merchantId={a.merchantId} />);
    await initialList(merchantList);
    select(a);
    await aItems(detail(a, 'items'));
    await aFeeds(detail(a, 'feeds'));

    const lateA = queue();
    await confirm(whole);
    const sentSignal = postCalls()[0]?.[1]?.signal;
    expect(sentSignal?.aborted).toBe(false);

    const rereadList = queueRead(a);
    const bItems = queueRead(b, 'items');
    const bFeeds = queueRead(b, 'feeds');
    await act(async () => select(b));
    expect(sentSignal?.aborted).toBe(true);
    expect(
      getCalls()
        .slice(3)
        .map(([input]) => String(input).split('?')[0])
        .sort()
    ).toEqual([path, `${path}/${b.batchId}`, `${path}/${b.batchId}`]);
    await bItems(detail(b, 'items', { businessClientCode: 'selected-b' }));
    await bFeeds(detail(b, 'feeds', { businessClientCode: 'selected-b' }));
    await rereadList({
      ...merchantList,
      batches: [
        merchantList.batches[0],
        { ...batch, id: a.batchId, cancelledItems: 12 },
      ],
    });
    await lateA({
      batchId: a.batchId,
      status: 'cancelled',
      cancelledItems: 60,
    });

    const rowA = screen
      .getByRole('button', { name: `Select batch ${a.batchId}` })
      .closest('li');
    expect(rowA).toHaveTextContent(/cancelled items\s*12/i);
    const selected = within(
      screen.getByRole('region', { name: 'Jumia saved history' })
    );
    expect(selected.getByText('NG · selected-b')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: whole })).toBeEnabled();
    expect(getCalls()).toHaveLength(6);
    expect(postCalls()).toHaveLength(1);
  });

  async function selectOnNewest() {
    const selected = {
      ...scope(83),
      batchId: '30000000-0000-4000-8000-00000000010a',
    };
    const wire = { ...batch, id: selected.batchId.toUpperCase() };
    const first = {
      batches: [
        ...Array.from({ length: 24 }, (_, index) => ({
          ...batch,
          id: scope(224 - index).batchId,
        })),
        wire,
      ],
      nextCursor: encodeJumiaProductExportBatchCursor(
        { kind: 'list', merchantId: selected.merchantId },
        wire
      ),
    };
    const newest = queueRead(selected);
    const selectedItems = queueRead(selected, 'items');
    const selectedFeeds = queueRead(selected, 'feeds');
    render(<JumiaHistoryPanel merchantId={selected.merchantId} />);
    await newest(first);
    const row = screen.getByRole('button', { name: `Select batch ${wire.id}` });
    click(`Select batch ${wire.id}`);
    await selectedItems(detail(selected, 'items'));
    await selectedFeeds(detail(selected, 'feeds'));
    return { selected, row };
  }

  async function leaveSelectedPage(selected: ReturnType<typeof scope>) {
    const olderPage = queueRead(selected);
    click('Next page');
    await olderPage(list({ ...selected, batchId: scope(100).batchId }));
    expect(
      screen.queryByRole('button', {
        name: `Select batch ${selected.batchId.toUpperCase()}`,
      })
    ).not.toBeInTheDocument();
  }

  it('marks the selected batch in the current collection page', async () => {
    const { row } = await selectOnNewest();
    expect(row).toHaveAttribute('aria-current', 'true');
    expect(row).toHaveTextContent('Selected');
  });

  it('keeps the normalized batch ID visible in selected detail after paginating away', async () => {
    const { selected } = await selectOnNewest();
    await leaveSelectedPage(selected);
    const detail = screen.getByRole('region', { name: 'Jumia saved history' });
    expect(detail).toHaveTextContent(`Selected batch: ${selected.batchId}`);
  });

  it('identifies the normalized off-page batch to confirm before sending any POST', async () => {
    const { selected } = await selectOnNewest();
    await leaveSelectedPage(selected);
    click(whole);
    const dialog = screen.getByRole('alertdialog');
    expect(dialog).toHaveAccessibleDescription(
      expect.stringContaining(`Batch ID: ${selected.batchId}`)
    );
    expect(postCalls()).toHaveLength(0);
  });
});
