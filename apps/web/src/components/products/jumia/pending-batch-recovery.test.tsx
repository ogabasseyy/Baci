import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import type { PendingBatchConfirmation } from '@/schemas/jumia/verified-batch-handoff';
import { pendingBatchConfirmations } from './pending-batch-confirmation';
import { PendingBatchRecovery } from './pending-batch-recovery';

vi.mock('./pending-batch-confirmation', () => ({
  pendingBatchConfirmations: {
    load: vi.fn(),
    confirm: vi.fn(),
    storageEvent: 'synthetic-pending-change',
  },
}));

const scope = {
  actorId: 'd4485970-8a52-4687-95d9-84984b37129f',
  merchantId: 'c4485970-8a52-4687-95d9-84984b37129f',
};
const saved: PendingBatchConfirmation = {
  request: {
    merchantId: scope.merchantId,
    integrationId: scope.merchantId,
    selectionId: scope.merchantId,
    sourceCategoryId: scope.merchantId,
    jumiaCategoryCode: '42',
    digest: `jumia-exact-batch-v1:${'a'.repeat(64)}`,
    idempotencyKey: 'synthetic-confirmed-key',
  },
  totalItems: 2,
  shopId: 'original-shop',
  businessClientCode: 'synthetic-client',
};
const retryName = 'Retry saved batch confirmation';
const load = vi.mocked(pendingBatchConfirmations.load);
const confirm = vi.mocked(pendingBatchConfirmations.confirm);

beforeEach(() => {
  load.mockReset().mockReturnValue(saved);
  confirm.mockReset();
});

it('has no recovery controls without a saved confirmation', () => {
  load.mockReturnValue(null);
  render(<PendingBatchRecovery {...scope} />);

  expect(screen.queryByRole('button', { name: retryName })).toBeNull();
  expect(confirm).not.toHaveBeenCalled();
});

it('discloses the original destination and renders a successful retry receipt', async () => {
  confirm.mockImplementationOnce(async () => {
    load.mockReturnValue(null);
    window.dispatchEvent(new Event(pendingBatchConfirmations.storageEvent));
    return {
      receipt: {
        batchId: scope.merchantId,
        status: 'cancelled',
        totalItems: 2,
        replayed: true,
      },
    };
  });
  render(<PendingBatchRecovery {...scope} />);

  expect(
    screen.getByText(/original-shop · NG · synthetic-client \(2 items\)/)
  ).toBeVisible();
  expect(screen.getByText(/or stages it for this original shop/)).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: retryName }));

  const result = await screen.findByRole('status');
  expect(result).toHaveTextContent(
    `Existing batch ${scope.merchantId}. Current status: cancelled.`
  );
  expect(screen.queryByRole('button', { name: retryName })).toBeNull();
  expect(confirm).toHaveBeenCalledExactlyOnceWith(
    scope,
    saved,
    expect.any(AbortSignal)
  );
});

it('shows an ambiguous error and keeps the same confirmation available for retry', async () => {
  confirm.mockRejectedValueOnce(new Error('synthetic network interruption'));
  render(<PendingBatchRecovery {...scope} />);

  fireEvent.click(screen.getByRole('button', { name: retryName }));

  expect(await screen.findByRole('alert')).toHaveTextContent(
    'The result is still unknown'
  );
  expect(screen.getByRole('button', { name: retryName })).toBeEnabled();
  expect(screen.queryByRole('status')).toBeNull();
});

it('shows the terminal refusal without a retry for the cleared confirmation', async () => {
  confirm.mockImplementationOnce(async () => {
    load.mockReturnValue(null);
    window.dispatchEvent(new Event(pendingBatchConfirmations.storageEvent));
    return {
      refusal:
        'This confirmation was not accepted. Staging a new Jumia batch requires Baci Pro.',
    };
  });
  render(<PendingBatchRecovery {...scope} />);

  fireEvent.click(screen.getByRole('button', { name: retryName }));

  expect(await screen.findByRole('alert')).toHaveTextContent(
    'requires Baci Pro'
  );
  expect(screen.queryByRole('button', { name: retryName })).toBeNull();
});

it('directs a different-shop wizard to Channels without retrying there', () => {
  render(
    <PendingBatchRecovery
      {...scope}
      selectedDestination={{
        id: saved.request.integrationId,
        shop_id: 'different-shop',
        marketplace_key: saved.businessClientCode,
        country_code: 'NG',
        is_active: true,
      }}
    />
  );

  expect(screen.getByText(/Open Channels to retry/)).toBeVisible();
  expect(screen.queryByRole('button', { name: retryName })).toBeNull();
  expect(confirm).not.toHaveBeenCalled();
});
