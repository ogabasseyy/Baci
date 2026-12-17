import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';

const mocked = vi.hoisted(() => ({ fetch: vi.fn() }));
vi.mock('@/lib/api-client', () => ({ fetchWithCsrf: mocked.fetch }));

import { JumiaHistoryRecovery } from './jumia-history-recovery';

const batchId = '10000000-0000-4000-8000-000000000001';
const merchantId = '20000000-0000-4000-8000-000000000002';
const url = `/api/marketplace/jumia/products/export-batches/${batchId}/refresh`;
const onDenied = vi.fn();
const onRetried = vi.fn();
beforeEach(() => vi.resetAllMocks());

it('ends a pending action when response JSON stalls beyond the shared deadline', async () => {
  vi.useFakeTimers();
  try {
    mocked.fetch.mockResolvedValueOnce({
      status: 200,
      json: () => new Promise(() => {}),
    });
    render(
      <JumiaHistoryRecovery {...{ batchId, merchantId, onDenied, onRetried }} />
    );
    const button = screen.getByRole('button', { name: 'Refresh from Jumia' });
    fireEvent.click(button);

    expect(button).toBeDisabled();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(15_001);
    });

    expect(button).toBeEnabled();
    expect(screen.getByRole('status')).toHaveTextContent(
      /could not be confirmed/i
    );
  } finally {
    vi.useRealTimers();
  }
});

it('only asks for provider history after a click and never treats unavailable as fresh', async () => {
  mocked.fetch.mockResolvedValueOnce(new Response(null, { status: 503 }));
  render(
    <JumiaHistoryRecovery {...{ batchId, merchantId, onDenied, onRetried }} />
  );

  expect(mocked.fetch).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Refresh from Jumia' }));

  expect(
    await screen.findByText(
      'Provider refresh is unavailable. Saved history is unchanged.'
    )
  ).toBeVisible();
  expect(mocked.fetch).toHaveBeenCalledOnce();
  expect(mocked.fetch.mock.calls[0][0]).toBe(url);
  expect(JSON.parse(mocked.fetch.mock.calls[0][1].body)).toMatchObject({
    merchantId,
    mode: 'observe',
    cursor: null,
  });
  expect(onRetried).not.toHaveBeenCalled();
});

it('explicitly requests protected reconciliation separately from display refresh', async () => {
  mocked.fetch.mockResolvedValueOnce(new Response(null, { status: 503 }));
  render(
    <JumiaHistoryRecovery {...{ batchId, merchantId, onDenied, onRetried }} />
  );

  fireEvent.click(
    screen.getByRole('button', { name: 'Request creation verification' })
  );

  expect(
    await screen.findByText(
      'Creation verification is unavailable. No request was queued.'
    )
  ).toBeVisible();
  expect(JSON.parse(mocked.fetch.mock.calls[0][1].body)).toMatchObject({
    merchantId,
    mode: 'reconcile',
    cursor: null,
  });
});

it('reloads saved history only after a batch-bound retry receipt', async () => {
  mocked.fetch.mockResolvedValueOnce(Response.json({ batchId, requeued: 2 }));
  const first = render(
    <JumiaHistoryRecovery {...{ batchId, merchantId, onDenied, onRetried }} />
  );

  fireEvent.click(
    screen.getByRole('button', { name: 'Retry failed duplicate checks' })
  );

  expect(
    await screen.findByText(
      'Retry recorded for 2 duplicate checks. No feed was sent by this request.'
    )
  ).toBeVisible();
  expect(onRetried).toHaveBeenCalledOnce();
  expect(
    screen.getByRole('button', { name: 'Duplicate-check retry recorded' })
  ).toBeDisabled();
  first.unmount();
  render(
    <JumiaHistoryRecovery {...{ batchId, merchantId, onDenied, onRetried }} />
  );
  const recorded = screen.getByRole('button', {
    name: 'Duplicate-check retry recorded',
  });
  expect(recorded).toBeDisabled();
  fireEvent.click(recorded);
  expect(mocked.fetch).toHaveBeenCalledOnce();
});

it('resumes a partial pass only on a later explicit click with the acknowledged scope', async () => {
  const cursor = '30000000-0000-4000-8000-000000000003';
  const scopedBatchId = '40000000-0000-4000-8000-000000000004';
  mocked.fetch.mockImplementation(async (_path, options) => {
    const { refreshId, cursor: continued } = JSON.parse(options.body);
    return Response.json({
      batchId: scopedBatchId,
      refreshId,
      checked: continued ? 2 : 1,
      failed: 0,
      total: 2,
      complete: Boolean(continued),
      nextCursor: continued ? null : cursor,
    });
  });
  const initial = render(
    <JumiaHistoryRecovery
      batchId={scopedBatchId}
      {...{ merchantId, onDenied, onRetried }}
    />
  );
  fireEvent.click(screen.getByRole('button', { name: 'Refresh from Jumia' }));

  expect(await screen.findByText(/checked 1 of 2/i)).toBeVisible();
  expect(mocked.fetch).toHaveBeenCalledOnce();
  initial.unmount();
  render(
    <JumiaHistoryRecovery
      batchId={scopedBatchId}
      {...{ merchantId, onDenied, onRetried }}
    />
  );
  expect(mocked.fetch).toHaveBeenCalledOnce();
  fireEvent.click(
    screen.getByRole('button', { name: 'Continue Jumia refresh' })
  );

  expect(await screen.findByText(/checked 2 of 2/i)).toBeVisible();
  const prior = JSON.parse(mocked.fetch.mock.calls[0][1].body);
  expect(JSON.parse(mocked.fetch.mock.calls[1][1].body)).toMatchObject({
    refreshId: prior.refreshId,
    cursor,
  });
  expect(mocked.fetch).toHaveBeenCalledTimes(2);
});
