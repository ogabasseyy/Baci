import '@testing-library/jest-dom/vitest';
import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import type { ThemeColors } from '@/constants/theme';

const { PaidOrderChangeItems } = await import('./PaidOrderChangeItems');

import { id, mocks, showButton } from './PaidOrderChangeItems.test-support';

beforeEach(() => {
  vi.resetAllMocks();
  mocks.workspace.mockReturnValue({
    canStart: true,
    workspaceFresh: true,
    canRefund: true,
    confirm: mocks.confirm,
    checkConfirmation: mocks.checkConfirmation,
  });
});

it('starts a fresh selection when the order lines change while the sheet is open', async () => {
  mocks.search.mockResolvedValue([]);
  const view = showButton([
    { id, quantity: 1, name: 'Tecno Pop 10', price: 129867.5 },
  ]);
  fireEvent.click(screen.getByRole('button', { name: 'Change items' }));
  fireEvent.change(
    screen.getByRole('textbox', { name: 'Find a replacement' }),
    {
      target: { value: 'Tecno' },
    }
  );

  const replacementId = '2ca88a1e-c3cb-48c3-849d-b733b3e9021c';
  view.rerender(
    <PaidOrderChangeItems
      colors={{} as ThemeColors}
      orderId={id}
      merchantId={id}
      items={[
        {
          id: replacementId,
          quantity: 1,
          name: 'Tecno Pop 20',
          price: 149867.5,
        },
      ]}
      formatPrice={(amount) => `₦${amount.toFixed(2)}`}
    />
  );

  expect(
    (
      screen.getByRole('textbox', {
        name: 'Find a replacement',
      }) as HTMLInputElement
    ).value
  ).toBe('');
  fireEvent.change(
    screen.getByRole('textbox', { name: 'Find a replacement' }),
    {
      target: { value: 'Tecno' },
    }
  );
  await waitFor(() =>
    expect(mocks.search).toHaveBeenCalledWith(
      id,
      replacementId,
      'Tecno',
      expect.any(AbortSignal)
    )
  );
});

it('shows eligible suggestions and ignores slower results from an old query', async () => {
  let finishOldQuery: (
    value: { id: string; kind: string; label: string }[]
  ) => void = () => {};
  const oldQuery = new Promise<{ id: string; kind: string; label: string }[]>(
    (resolve) => {
      finishOldQuery = resolve;
    }
  );
  mocks.search.mockImplementation((_order, _line, query: string) => {
    if (query === 'Tecno Pop') return oldQuery;
    return Promise.resolve([
      {
        id,
        kind: 'variant',
        label: query === 'Tecno' ? 'Tecno Spark' : 'Tecno Pop 20',
      },
    ]);
  });
  showButton();
  fireEvent.click(screen.getByRole('button', { name: 'Change items' }));
  expect(
    await screen.findByRole('button', { name: 'Tecno Spark' })
  ).toBeVisible();
  const input = screen.getByRole('textbox', { name: 'Find a replacement' });
  fireEvent.change(input, { target: { value: 'Tecno Pop' } });
  await waitFor(() =>
    expect(mocks.search).toHaveBeenCalledWith(
      id,
      id,
      'Tecno Pop',
      expect.any(AbortSignal)
    )
  );
  const oldSignal = mocks.search.mock.lastCall?.[3] as AbortSignal;
  fireEvent.change(input, { target: { value: 'Tecno Pop 20' } });
  expect(oldSignal.aborted).toBe(true);
  expect(
    await screen.findByRole('button', { name: 'Tecno Pop 20' })
  ).toBeVisible();
  await act(async () => {
    finishOldQuery([{ id, kind: 'variant', label: 'Old result' }]);
  });
  expect(screen.queryByRole('button', { name: 'Old result' })).toBeNull();
  expect(screen.getByRole('button', { name: 'Tecno Pop 20' })).toBeVisible();
  expect(screen.getByText('Search results')).toBeVisible();
});

it('labels recovery cancellations as requiring follow-up', () => {
  mocks.workspace.mockReturnValue({
    summary: {
      state: 'cancelled_for_recovery',
      balanceDueMinor: 0,
      refundOwedMinor: 0,
    },
  });
  showButton();

  expect(
    screen.getByText('Item change cancelled — recovery required')
  ).toBeVisible();
});

it('labels verified recovery cancellations as completed', () => {
  mocks.workspace.mockReturnValue({
    isVerifiedFunding: true,
    summary: {
      state: 'cancelled_for_recovery',
      balanceDueMinor: 0,
      refundOwedMinor: 0,
    },
  });
  showButton();

  expect(
    screen.getByText('Order cancelled and refunds verified.')
  ).toBeVisible();
});

it('shows a loading affordance while the amendment workspace is resolving', () => {
  mocks.workspace.mockReturnValue({
    canStart: false,
    workspaceLoading: true,
  });
  showButton();

  expect(screen.getByText('Loading item changes…')).toBeVisible();
});

it('hides the entry when the server has paused new changes', () => {
  mocks.workspace.mockReturnValue({ canStart: false });
  showButton();
  expect(screen.queryByRole('button', { name: 'Change items' })).toBeNull();
});

it('keeps a retry action visible when the initial workspace request fails', () => {
  const refreshOrder = vi.fn();
  mocks.workspace.mockReturnValue({
    canStart: false,
    summary: null,
    workspaceError: true,
    refreshOrder,
  });

  showButton();
  expect(screen.getByText('Item changes could not load.')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Retry item changes' }));
  expect(refreshOrder).toHaveBeenCalledOnce();
});

it('keeps unreadable-confirmation recovery reachable after reopening the order', () => {
  const recoverUnreadableConfirmation = vi.fn();
  mocks.workspace.mockReturnValue({
    canStart: false,
    pending: null,
    pendingUnreadable: true,
    pendingUnreadableReason: 'invalid-payload',
    recoverUnreadableConfirmation,
    confirm: mocks.confirm,
    checkConfirmation: mocks.checkConfirmation,
    refreshOrder: vi.fn(),
  });

  showButton();
  fireEvent.click(screen.getByRole('button', { name: 'Change items' }));
  expect(screen.getByText(/saved confirmation is invalid/i)).toBeVisible();
});

it('offers status recovery while new changes are paused', async () => {
  const pending = {
    previewId: id,
    idempotencyKey: id,
    reason: 'Synthetic upgrade',
    customerAgreed: true,
  };
  mocks.workspace.mockReturnValue({
    canStart: false,
    pending,
    confirm: mocks.confirm,
    checkConfirmation: mocks.checkConfirmation,
  });
  mocks.checkConfirmation.mockResolvedValue('unknown');
  showButton();
  fireEvent.click(screen.getByRole('button', { name: 'Check item change' }));
  fireEvent.click(
    screen.getByRole('button', { name: 'Check confirmation status' })
  );
  expect(
    await screen.findByText(/Confirmation is still unverified/)
  ).toBeVisible();
  expect(mocks.checkConfirmation).toHaveBeenCalledWith(pending);
  expect(
    screen.queryByRole('textbox', { name: 'Find a replacement' })
  ).toBeNull();
});
