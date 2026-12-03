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
const bankEvidenceId = 'f58ed34e-0761-4ffe-83f4-a4cb4bdcce14';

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

function changeItems() {
  return (
    <PaidOrderChangeItems
      colors={{} as ThemeColors}
      orderId={id}
      merchantId={id}
      items={[{ id, quantity: 1, name: 'Tecno Pop 10', price: 129867.5 }]}
      formatPrice={(amount) => `₦${amount.toFixed(2)}`}
    />
  );
}

function showButton() {
  return render(changeItems());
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
  ['bank_transfer', 'Bank transfer', true],
  ['cash', 'Cash', true],
  ['pos', 'POS', true],
  ['bank_transfer', 'Bank transfer', false],
])('submits the selected verified %s entry with the preview and consent when workspace is fresh=%s', async (method, label, workspaceFresh) => {
  mocks.workspace.mockReturnValue({
    canStart: true,
    workspaceFresh: true,
    canRefund: true,
    confirm: mocks.confirm,
    checkConfirmation: mocks.checkConfirmation,
  });
  mocks.search.mockResolvedValue([
    { id, kind: 'variant', label: 'Tecno Pop 20 · 3 GB / 64 GB' },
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
      variantName: '3 GB / 64 GB',
      unitPriceMinor: 120000,
      quantity: 1,
    },
    beforeTotalMinor: 12986750,
    afterTotalMinor: 14986750,
    adjustmentMinor: 2000000,
    bankEvidence: [{ id: bankEvidenceId, amountMinor: 2000000, method }],
  });
  mocks.confirm.mockResolvedValue('confirmed');
  const view = showButton();
  fireEvent.click(screen.getByRole('button', { name: 'Change items' }));
  fireEvent.change(
    screen.getByRole('textbox', { name: 'Find a replacement' }),
    { target: { value: 'Tecno' } }
  );
  fireEvent.click(
    await screen.findByRole('button', { name: 'Tecno Pop 20 · 3 GB / 64 GB' })
  );
  expect(await screen.findByText('Extra payment ₦20000.00')).toBeVisible();
  fireEvent.click(
    await screen.findByRole('button', { name: /Continue to payment/ })
  );
  fireEvent.change(
    screen.getByRole('textbox', { name: 'Reason for the change' }),
    { target: { value: 'Customer upgrade' } }
  );
  fireEvent.click(screen.getByRole('button', { name: 'Customer agreed' }));
  const confirmation = screen.getByRole('button', { name: 'Confirm change' });
  expect(confirmation).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: /payment method/i }));
  fireEvent.click(screen.getByRole('button', { name: label }));
  fireEvent.click(
    screen.getByRole('button', {
      name: `${label} · ₦20000.00 · ${bankEvidenceId}`,
    })
  );
  if (!workspaceFresh) {
    mocks.workspace.mockReturnValue({
      canStart: true,
      workspaceFresh: false,
      canRefund: true,
      confirm: mocks.confirm,
      checkConfirmation: mocks.checkConfirmation,
    });
    view.rerender(changeItems());
    expect(confirmation).toBeDisabled();
    expect(mocks.confirm).not.toHaveBeenCalled();
    return;
  }
  expect(confirmation).toBeEnabled();
  fireEvent.click(confirmation);
  await waitFor(() => expect(mocks.confirm).toHaveBeenCalledOnce());
  expect(mocks.confirm).toHaveBeenCalledWith({
    previewId: id,
    bankEvidenceId,
    reason: 'Customer upgrade',
    customerAgreed: true,
    idempotencyKey: id,
  });
});

it.each([
  'bank evidence',
  'staff top-up',
])('keeps both payment sources selectable when %s is selected last', async (finalSource) => {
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
    canRecordStaffTopUp: true,
    bankEvidence: [
      {
        id: bankEvidenceId,
        amountMinor: 2000000,
        method: 'bank_transfer',
      },
    ],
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
  fireEvent.click(screen.getByRole('button', { name: 'Bank transfer' }));
  expect(
    await screen.findByRole('button', {
      name: `Bank transfer · ₦20000.00 · ${bankEvidenceId}`,
    })
  ).toBeVisible();
  fireEvent.change(
    screen.getByRole('textbox', { name: 'Reason for the change' }),
    {
      target: { value: 'Customer upgrade' },
    }
  );
  fireEvent.click(screen.getByRole('button', { name: 'Customer agreed' }));
  if (finalSource === 'bank evidence') {
    fireEvent.click(screen.getByRole('button', { name: /payment method/i }));
    fireEvent.click(screen.getByRole('button', { name: 'Cash' }));
    fireEvent.click(screen.getByRole('button', { name: /payment method/i }));
    fireEvent.click(screen.getByRole('button', { name: 'Bank transfer' }));
    fireEvent.click(
      screen.getByRole('button', {
        name: `Bank transfer · ₦20000.00 · ${bankEvidenceId}`,
      })
    );
  } else {
    fireEvent.click(
      screen.getByRole('button', {
        name: `Bank transfer · ₦20000.00 · ${bankEvidenceId}`,
      })
    );
    fireEvent.click(screen.getByRole('button', { name: /payment method/i }));
    fireEvent.click(screen.getByRole('button', { name: 'Cash' }));
  }
  fireEvent.click(
    screen.getByRole('button', { name: 'Record payment and confirm change' })
  );
  await waitFor(() => expect(mocks.confirm).toHaveBeenCalledOnce());
  if (finalSource === 'bank evidence') {
    expect(mocks.confirm.mock.calls[0]?.[0]).toHaveProperty(
      'bankEvidenceId',
      bankEvidenceId
    );
    expect(mocks.confirm.mock.calls[0]?.[0]).not.toHaveProperty('staffTopUp');
  } else {
    expect(mocks.confirm.mock.calls[0]?.[0]).toHaveProperty('staffTopUp', {
      method: 'cash',
    });
    expect(mocks.confirm.mock.calls[0]?.[0]).not.toHaveProperty(
      'bankEvidenceId'
    );
  }
});
