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

vi.mock('@react-native-vector-icons/ionicons', () => ({ default: () => null }));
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
    accessibilityLabel,
    children,
    disabled,
    onPress,
  }: {
    accessibilityLabel?: string;
    children: ReactNode;
    disabled?: boolean;
    onPress: () => void;
  }) => (
    <button
      aria-label={accessibilityLabel}
      disabled={disabled}
      onClick={onPress}
      type="button"
    >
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

function showButton() {
  return render(
    <PaidOrderChangeItems
      colors={{} as ThemeColors}
      orderId={id}
      merchantId={id}
      items={[{ id, quantity: 1, name: 'Tecno Pop 10', price: 129867.5 }]}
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

it.each([
  'Cash',
  'POS',
])('records %s against the accepted preview', async (method) => {
  mocks.search.mockResolvedValue([
    { id, kind: 'variant', label: 'Tecno Pop 20' },
  ]);
  mocks.preview.mockResolvedValue({
    previewId: id,
    beforeLine: { name: 'Tecno Pop 10', unitPriceMinor: 100000, quantity: 1 },
    afterLine: { name: 'Tecno Pop 20', unitPriceMinor: 120000, quantity: 1 },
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
  fireEvent.click(await screen.findByRole('button', { name: 'Tecno Pop 20' }));
  fireEvent.click(
    await screen.findByRole('button', { name: /Continue to payment/ })
  );
  fireEvent.click(screen.getByRole('button', { name: /payment method/i }));
  fireEvent.click(await screen.findByRole('button', { name: method }));
  const reason = screen.getByRole('textbox', { name: 'Reason for the change' });
  expect(
    screen.queryByRole('button', { name: 'Customer requested an upgrade' })
  ).toBeNull();
  const chosenReason =
    method === 'Cash' ? 'Customer requested an upgrade' : 'Customer upgrade';
  fireEvent.change(reason, {
    target: { value: method === 'Cash' ? 'upgr' : chosenReason },
  });
  if (method === 'Cash') {
    expect(
      screen.queryByRole('button', { name: 'Wrong item was ordered' })
    ).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: chosenReason }));
    expect(screen.queryByRole('button', { name: chosenReason })).toBeNull();
  }
  expect(reason).toHaveValue(chosenReason);
  fireEvent.click(screen.getByRole('button', { name: 'Customer agreed' }));
  const confirm = screen.getByRole('button', {
    name: 'Record payment and confirm change',
  });
  if (method === 'POS') {
    expect(confirm).toBeDisabled();
    fireEvent.change(
      screen.getByRole('textbox', { name: 'POS receipt reference' }),
      { target: { value: ' POS-123456 ' } }
    );
  }
  expect(confirm).toBeEnabled();
  fireEvent.click(confirm);
  await waitFor(() => expect(mocks.confirm).toHaveBeenCalledOnce());
  expect(mocks.confirm).toHaveBeenCalledWith({
    previewId: id,
    idempotencyKey: id,
    reason: chosenReason,
    customerAgreed: true,
    staffTopUp:
      method === 'Cash'
        ? { method: 'cash' }
        : { method: 'pos', receiptReference: 'POS-123456' },
  });
});

it('starts the next quote with no payment method selected', async () => {
  mocks.search.mockResolvedValue([
    { id, kind: 'variant', label: 'Tecno Pop 20' },
    { id: 'second', kind: 'variant', label: 'Tecno Pop 30' },
  ]);
  mocks.preview.mockImplementation(
    async (_order, _line, item: { id: string }) => ({
      previewId: `quote-${item.id}`,
      beforeLine: { name: 'Tecno Pop 10', unitPriceMinor: 100000, quantity: 1 },
      afterLine: { name: 'Replacement', unitPriceMinor: 120000, quantity: 1 },
      beforeTotalMinor: 100000,
      afterTotalMinor: 120000,
      adjustmentMinor: 20000,
      canRecordStaffTopUp: true,
    })
  );
  showButton();
  fireEvent.click(screen.getByRole('button', { name: 'Change items' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Tecno Pop 20' }));
  fireEvent.click(
    await screen.findByRole('button', { name: /Continue to payment/ })
  );
  fireEvent.click(screen.getByRole('button', { name: 'Payment method' }));
  fireEvent.click(screen.getByRole('button', { name: 'Cash' }));
  expect(
    screen.getByRole('button', { name: 'Payment method' })
  ).toHaveTextContent('Cash');
  fireEvent.click(
    screen.getByRole('button', { name: 'Back to replacement review' })
  );
  fireEvent.click(
    screen.getByRole('button', { name: 'Choose another replacement' })
  );
  fireEvent.click(await screen.findByRole('button', { name: 'Tecno Pop 30' }));
  fireEvent.click(
    await screen.findByRole('button', { name: /Continue to payment/ })
  );
  expect(
    screen.getByRole('button', { name: 'Payment method' })
  ).toHaveTextContent('Choose payment method');
});
