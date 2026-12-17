// @vitest-environment jsdom
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { JumiaHistoryPanel } from './jumia-history-panel';
import {
  click,
  confirm,
  detail,
  list,
  path,
  scope,
  unsent,
  useMockR2History,
  whole,
} from './jumia-history-panel.test-support';

describe('JumiaHistoryPanel', () => {
  const { fetcher, getCalls, postCalls, queue, queueRead, ready, select } =
    useMockR2History();
  it('does not fetch on invalid merchant, or fetch detail without an explicit selection', async () => {
    const merchant = scope(61);
    const respond = queue();
    const { rerender } = render(
      <JumiaHistoryPanel merchantId="invalid/merchant" />
    );
    expect(fetcher).not.toHaveBeenCalled();
    rerender(<JumiaHistoryPanel merchantId={merchant.merchantId} />);
    await respond(list(merchant));
    expect(getCalls()).toHaveLength(1);
    expect(postCalls()).toHaveLength(0);
    expect(
      screen.queryByRole('button', { name: whole })
    ).not.toBeInTheDocument();
  });

  it('refreshes saved list and both selected detail streams after an explicit successful cancellation', async () => {
    const merchant = scope(62);
    await ready(merchant);
    const respondCancel = queue();
    const reloadItems = queueRead(merchant, 'items');
    const reloadFeeds = queueRead(merchant, 'feeds');
    const reloadList = queueRead(merchant);
    const saved = {
      status: 'cancelled',
      cancelledItems: 60,
      updatedAt: '2026-12-02T12:01:00.123456+00:00',
    };

    click(whole);
    expect(postCalls()).toHaveLength(0);
    await act(async () => click('Confirm cancel export batch'));
    expect(postCalls()).toHaveLength(1);
    expect(postCalls()[0]?.[0]).toBe(`${path}/${merchant.batchId}/cancel`);
    expect(postCalls()[0]?.[1]?.body).toBe(
      JSON.stringify({ merchantId: merchant.merchantId })
    );
    await respondCancel({
      batchId: merchant.batchId,
      status: 'cancelled',
      cancelledItems: 60,
    });

    expect(
      getCalls()
        .slice(3)
        .map(([url]) => String(url).split('?')[0])
        .sort()
    ).toEqual([
      path,
      `${path}/${merchant.batchId}`,
      `${path}/${merchant.batchId}`,
    ]);
    expect(
      screen.queryByText('Saved feed receipt: saved-receipt')
    ).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: unsent })).toBeDisabled();
    await reloadItems(detail(merchant, 'items', saved));
    await reloadFeeds(detail(merchant, 'feeds', saved));
    await reloadList(list(merchant, saved));

    const summary = within(
      screen.getByRole('region', { name: 'Jumia saved history' })
    );
    expect(
      summary.getByText('Cancelled items').parentElement
    ).toHaveTextContent('Cancelled items60');
    expect(screen.getByRole('button', { name: whole })).toBeDisabled();
    expect(postCalls()).toHaveLength(1);
  });

  it('revalidates the collection and detail after the exact duplicate-check retry receipt', async () => {
    const merchant = scope(89);
    await ready(merchant);
    const respondRetry = queue();
    const reloadItems = queueRead(merchant, 'items');
    const reloadFeeds = queueRead(merchant, 'feeds');
    const reloadList = queueRead(merchant);

    await act(async () => click('Retry failed duplicate checks'));
    expect(postCalls()[0]?.[0]).toBe(`${path}/${merchant.batchId}/refresh`);
    await respondRetry({ batchId: merchant.batchId, requeued: 1 });
    expect(getCalls()).toHaveLength(6);
    await reloadItems(detail(merchant, 'items'));
    await reloadFeeds(detail(merchant, 'feeds'));
    await reloadList(list(merchant));
    expect(
      screen.getByRole('button', { name: 'Duplicate-check retry recorded' })
    ).toBeDisabled();
    expect(postCalls()).toHaveLength(1);
  });

  it('held ambiguity survives full remount and an unchanged saved response', async () => {
    const merchant = scope(63);
    const view = await ready(merchant);
    const respondCancel = queue();
    const reloadItems = queueRead(merchant, 'items');
    const reloadFeeds = queueRead(merchant, 'feeds');
    const reloadList = queueRead(merchant);
    await confirm(unsent);
    await respondCancel({ error: 'private timeout failure' }, 503);
    expect(getCalls()).toHaveLength(6);
    await reloadItems(detail(merchant, 'items'));
    await reloadFeeds(detail(merchant, 'feeds'));
    await reloadList(list(merchant));
    expect(screen.getByRole('button', { name: whole })).toBeDisabled();
    expect(
      screen.queryByText('private timeout failure')
    ).not.toBeInTheDocument();
    view.unmount();

    const respondList = queue();
    const respondItems = queue();
    const respondFeeds = queue();
    render(<JumiaHistoryPanel merchantId={merchant.merchantId} />);
    await respondList(list(merchant));
    select(merchant);
    await respondItems(detail(merchant, 'items'));
    await respondFeeds(detail(merchant, 'feeds'));
    expect(screen.getByRole('button', { name: unsent })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: unsent }));
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(getCalls()).toHaveLength(9);
    expect(postCalls()).toHaveLength(1);
  });

  it('clears the former merchant immediately and ignores a late POST response after the switch', async () => {
    const old = scope(64);
    const next = scope(65);
    const view = await ready(old);
    const respondCancel = queue();
    const respondOtherList = queue();
    await confirm(whole);
    const issued = postCalls()[0]?.[1]?.signal;
    view.rerender(<JumiaHistoryPanel merchantId={next.merchantId} />);

    expect(
      screen.queryByRole('region', { name: 'Jumia cancellation' })
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText('Saved feed receipt: saved-receipt')
    ).not.toBeInTheDocument();
    expect(issued?.aborted).toBe(true);
    await respondOtherList(list(next));
    await respondCancel({
      batchId: old.batchId,
      status: 'cancelled',
      cancelledItems: 60,
    });
    expect(getCalls()).toHaveLength(4);
    const otherRequest = new URL(
      String(getCalls()[3]?.[0]),
      'http://localhost'
    );
    expect(otherRequest.searchParams.get('merchantId')).toBe(next.merchantId);
    expect(postCalls()).toHaveLength(1);
  });

  it('clears selected controls and both sets of rows on a cancellation access denial', async () => {
    const merchant = scope(66);
    await ready(merchant);
    const respond = queue();
    await confirm(whole);
    await respond({ error: 'write not authorized' }, 403);

    expect(screen.getByRole('alert')).toHaveTextContent(
      /unavailable for this merchant/i
    );
    expect(screen.queryByRole('list')).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: whole })
    ).not.toBeInTheDocument();
    expect(getCalls()).toHaveLength(3);
    expect(postCalls()).toHaveLength(1);
  });

  it('clears the list and aborts the other detail section when a selected detail read is denied', async () => {
    const merchant = scope(67);
    const respondList = queue();
    const respondItems = queue();
    const lateFeeds = queue();
    render(<JumiaHistoryPanel merchantId={merchant.merchantId} />);
    await respondList(list(merchant));
    select(merchant);
    expect(screen.getByRole('button', { name: whole })).toBeDisabled();

    await respondItems({ error: 'not found' }, 404);
    expect(getCalls()[2]?.[1]?.signal?.aborted).toBe(true);
    await lateFeeds(detail(merchant, 'feeds'));
    expect(screen.getByRole('alert')).toHaveTextContent(
      /unavailable for this merchant/i
    );
    expect(screen.queryByRole('list')).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: whole })
    ).not.toBeInTheDocument();
    expect(postCalls()).toHaveLength(0);
  });

  it('allows only the separately confirmed unsent operation after exact whole-batch conflict', async () => {
    const merchant = scope(68);
    await ready(merchant);
    const conflict = queue();
    await confirm(whole);
    await conflict(
      { error: 'Batch has attempted feed work; use cancel-unsent' },
      409
    );
    expect(screen.getByRole('button', { name: whole })).toBeDisabled();
    expect(screen.getByRole('button', { name: unsent })).toBeEnabled();
    expect(postCalls()).toHaveLength(1);
    queue();
    await confirm(unsent);
    expect(postCalls()[1]?.[0]).toBe(
      `${path}/${merchant.batchId}/cancel-unsent`
    );
  });

  it('clears protected detail on a denied list refresh without another mutation', async () => {
    const merchant = scope(69);
    await ready(merchant);
    const respondCancel = queue();
    const lateItems = queueRead(merchant, 'items');
    const lateFeeds = queueRead(merchant, 'feeds');
    const rereadList = queueRead(merchant);
    await confirm(unsent);
    await respondCancel({ error: 'private failure' }, 500);
    await rereadList({ error: 'private denial' }, 401);
    await lateItems(detail(merchant, 'items'));
    await lateFeeds(detail(merchant, 'feeds'));

    expect(screen.getByRole('alert')).toHaveTextContent(
      /unavailable for this merchant/i
    );
    expect(
      screen.queryByRole('region', { name: 'Jumia saved history' })
    ).not.toBeInTheDocument();
    expect(screen.queryByText(/private/)).not.toBeInTheDocument();
    expect(postCalls()).toHaveLength(1);
  });

  it('reports a failed read-only reconciliation and does not retry the POST even when the read recovers', async () => {
    const merchant = scope(70);
    await ready(merchant);
    const respondCancel = queue();
    const rereadItems = queueRead(merchant, 'items');
    const rereadFeeds = queueRead(merchant, 'feeds');
    const rereadList = queueRead(merchant);
    await confirm(whole);
    await respondCancel({ error: 'private failure' }, 500);
    await rereadItems({ error: 'private upstream read error' }, 502);
    await rereadFeeds(detail(merchant, 'feeds'));
    await rereadList(list(merchant));
    expect(
      screen.getByText(/saved refresh did not finish/i)
    ).toBeInTheDocument();
    expect(getCalls()).toHaveLength(6);

    const retry = queue();
    click('Retry items');
    await retry(detail(merchant, 'items'));
    expect(
      screen.queryByText(/saved refresh did not finish/i)
    ).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: whole })).toBeDisabled();
    expect(getCalls()).toHaveLength(7);
    expect(postCalls()).toHaveLength(1);
  });
});
