import { fireEvent, render, screen } from '@testing-library/react';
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
  render(
    <JumiaHistoryRecovery {...{ batchId, merchantId, onDenied, onRetried }} />
  );

  fireEvent.click(
    screen.getByRole('button', { name: 'Retry failed duplicate checks' })
  );

  expect(
    await screen.findByText(
      'Requeued 2 duplicate checks. No feed was sent by this request.'
    )
  ).toBeVisible();
  expect(onRetried).toHaveBeenCalledOnce();
});
