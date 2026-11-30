import '@testing-library/jest-dom/vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, expect, it, vi } from 'vitest';
import type { ThemeColors } from '@/constants/theme';
import { PaidOrderChangeItems } from './PaidOrderChangeItems';

const mocks = vi.hoisted(() => ({
  workspace: vi.fn(),
  search: vi.fn(),
  preview: vi.fn(),
  confirm: vi.fn(),
  checkConfirmation: vi.fn(),
}));
const id = '42778a83-0ed7-4fa5-9e1d-4ea7a085b217';

vi.mock('@/hooks/orders/usePaidOrderAmendment', () => ({
  usePaidOrderAmendment: mocks.workspace,
}));
vi.mock('@/lib/paid-order-amendment-api', async (load) => ({
  ...(await load<typeof import('@/lib/paid-order-amendment-api')>()),
  paidOrderAmendment: {
    search: mocks.search,
    preview: mocks.preview,
  },
}));
vi.mock('@/hooks/orders/authenticated-fetch', () => ({
  AuthenticatedFetchPreflightError: class extends Error {},
}));
vi.mock('@/lib/api-base-url', () => ({ BASE_URL: 'http://127.0.0.1' }));
vi.mock('@/hooks/useTheme', () => ({ useTheme: () => ({ colors: {} }) }));
vi.mock('./PaidOrderVerifiedSettlement', () => ({
  PaidOrderVerifiedSettlement: () => null,
}));
vi.mock('@/utils/uuid', () => ({ generateUUID: () => id }));
vi.mock('@/components/ui/AppSheetModal', () => ({
  AppSheetModal: ({ children }: { children: ReactNode }) => (
    <section>{children}</section>
  ),
}));
vi.mock('react-native', () => ({
  Pressable: ({
    children,
    disabled,
    onPress,
  }: {
    children: ReactNode;
    disabled?: boolean;
    onPress: () => void;
  }) => (
    <button disabled={disabled} onClick={onPress} type="button">
      {children}
    </button>
  ),
  Text: ({ children }: { children: ReactNode }) => <span>{children}</span>,
  View: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  TextInput: ({
    accessibilityLabel,
    value,
    onChangeText,
  }: {
    accessibilityLabel: string;
    value: string;
    onChangeText: (text: string) => void;
  }) => (
    <input
      aria-label={accessibilityLabel}
      value={value}
      onChange={(e) => onChangeText(e.target.value)}
    />
  ),
}));

function showButton(
  items = [{ id, quantity: 1, name: 'Tecno Pop 10', price: 129867.5 }]
) {
  return render(
    <PaidOrderChangeItems
      colors={{} as ThemeColors}
      orderId={id}
      merchantId={id}
      items={items}
      formatPrice={(amount) => `₦${amount.toFixed(2)}`}
    />
  );
}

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
  fireEvent.click(screen.getByRole('button', { name: 'Search catalog' }));
  await waitFor(() =>
    expect(mocks.search).toHaveBeenCalledWith(id, replacementId, 'Tecno')
  );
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

it.each([
  'Cash',
  'POS',
])('records %s against the accepted preview', async (method) => {
  mocks.search.mockResolvedValue([
    { id, kind: 'variant', label: 'Tecno Pop 20' },
  ]);
  mocks.preview.mockResolvedValue({
    previewId: id,
    beforeLine: {
      name: 'Tecno Pop 10',
      unitPriceMinor: 100000,
      quantity: 1,
    },
    afterLine: {
      name: 'Tecno Pop 20',
      unitPriceMinor: 120000,
      quantity: 1,
    },
    beforeTotalMinor: 12986750,
    afterTotalMinor: 14986750,
    adjustmentMinor: 2000000,
    bankEvidence: [],
    canRecordStaffTopUp: true,
  });
  mocks.confirm.mockResolvedValue('confirmed');
  showButton();
  fireEvent.click(screen.getByRole('button', { name: 'Change items' }));
  fireEvent.change(
    screen.getByRole('textbox', { name: 'Find a replacement' }),
    {
      target: { value: 'Tecno' },
    }
  );
  fireEvent.click(screen.getByRole('button', { name: 'Search catalog' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Tecno Pop 20' }));
  fireEvent.click(await screen.findByRole('button', { name: method }));
  fireEvent.change(
    screen.getByRole('textbox', { name: 'Reason for the change' }),
    {
      target: { value: 'Customer upgrade' },
    }
  );
  fireEvent.click(screen.getByRole('button', { name: 'Customer agreed' }));
  const confirm = screen.getByRole('button', {
    name: 'Record payment and confirm change',
  });
  if (method === 'POS') {
    expect(confirm).toBeDisabled();
    fireEvent.change(
      screen.getByRole('textbox', { name: 'POS receipt reference' }),
      {
        target: { value: ' POS-123456 ' },
      }
    );
  }
  expect(confirm).toBeEnabled();
  fireEvent.click(confirm);
  await waitFor(() => expect(mocks.confirm).toHaveBeenCalledTimes(1));
  expect(mocks.confirm).toHaveBeenCalledWith({
    previewId: id,
    idempotencyKey: id,
    reason: 'Customer upgrade',
    customerAgreed: true,
    staffTopUp:
      method === 'Cash'
        ? { method: 'cash' }
        : { method: 'pos', receiptReference: 'POS-123456' },
  });
});
