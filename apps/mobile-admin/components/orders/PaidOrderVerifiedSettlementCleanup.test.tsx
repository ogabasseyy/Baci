import '@testing-library/jest-dom/vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import { DARK_COLORS, type ThemeColors } from '@/constants/theme';
import { PaidOrderVerifiedSettlement } from './PaidOrderVerifiedSettlement';

const mocks = vi.hoisted(() => ({
  finance: vi.fn(),
  get: vi.fn(),
  set: vi.fn(),
  remove: vi.fn(),
}));
const id = '42778a83-0ed7-4fa5-9e1d-4ea7a085b217';
const colors: ThemeColors = DARK_COLORS;

vi.mock('@/lib/paid-order-amendment-api', () => ({
  PaidOrderAmendmentError: class extends Error {},
  paidOrderAmendment: { finance: mocks.finance },
}));
vi.mock('@/hooks/orders/authenticated-fetch', () => ({
  AuthenticatedFetchPreflightError: class extends Error {},
}));
vi.mock('@/lib/api-base-url', () => ({ BASE_URL: 'http://127.0.0.1' }));
vi.mock('@/lib/storage', () => ({
  asyncStorage: {
    getItem: mocks.get,
    setItem: mocks.set,
    removeItem: mocks.remove,
  },
}));
vi.mock('@/hooks/useTheme', () => ({ useTheme: () => ({ colors: {} }) }));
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
  TextInput: () => null,
}));

it('keeps settlement locked when removing the unreadable marker fails across remount', async () => {
  vi.clearAllMocks();
  const storageKey = `verified-amendment-operation:${id}:${id}:${id}`;
  const unreadableKey = `${storageKey}:unreadable`;
  const persisted = new Map([
    [storageKey, 'saved'],
    [unreadableKey, '1'],
  ]);
  let failMarkerRemoval = true;
  mocks.get.mockImplementation(
    async (key: string) => persisted.get(key) ?? null
  );
  mocks.remove.mockImplementation(async (key: string) => {
    if (key === unreadableKey && failMarkerRemoval) {
      throw new Error('storage unavailable');
    }
    persisted.delete(key);
  });
  mocks.set.mockResolvedValue(undefined);
  const queryClient = new QueryClient();
  const props = {
    orderId: id,
    amendmentId: id,
    operatorId: id,
    colors,
    refreshOrder: vi.fn().mockResolvedValue(true),
    verification: {
      canStart: false,
      canRefund: true,
      summary: { amendmentId: id },
      customer: null,
      isVerifiedFunding: true,
      canOpenVerifiedCancellation: true,
      events: [],
      bankEvidence: [],
    },
  };
  const first = render(
    <QueryClientProvider client={queryClient}>
      <PaidOrderVerifiedSettlement {...props} />
    </QueryClientProvider>
  );

  const cancel = await screen.findByRole('button', {
    name: 'Put order on hold for cancellation',
  });
  expect(cancel).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: 'Reload order status' }));
  expect(
    await screen.findByText('Unable to refresh order status. Try again.')
  ).toBeVisible();
  expect(cancel).toBeDisabled();
  first.unmount();

  render(
    <QueryClientProvider client={queryClient}>
      <PaidOrderVerifiedSettlement {...props} />
    </QueryClientProvider>
  );
  expect(
    await screen.findByRole('button', { name: 'Reload order status' })
  ).toBeVisible();
  expect(
    screen.getByRole('button', { name: 'Put order on hold for cancellation' })
  ).toBeDisabled();

  failMarkerRemoval = false;
  fireEvent.click(screen.getByRole('button', { name: 'Reload order status' }));
  await waitFor(() =>
    expect(
      screen.getByRole('button', {
        name: 'Put order on hold for cancellation',
      })
    ).toBeEnabled()
  );
  expect(persisted.has(unreadableKey)).toBe(false);
});

it('offers authoritative reload after repeated storage read failures', async () => {
  vi.clearAllMocks();
  const storageKey = `verified-amendment-operation:${id}:${id}:${id}`;
  const unreadableKey = `${storageKey}:unreadable`;
  mocks.get.mockImplementation(async (key: string) => {
    if (key === unreadableKey) return null;
    throw new Error('storage unavailable');
  });
  mocks.remove.mockResolvedValue(undefined);
  mocks.set.mockResolvedValue(undefined);
  const refreshOrder = vi.fn().mockResolvedValue(true);
  render(
    <QueryClientProvider client={new QueryClient()}>
      <PaidOrderVerifiedSettlement
        orderId={id}
        amendmentId={id}
        operatorId={id}
        colors={colors}
        refreshOrder={refreshOrder}
        verification={{
          canStart: false,
          canRefund: true,
          summary: { amendmentId: id },
          customer: null,
          isVerifiedFunding: true,
          canOpenVerifiedCancellation: true,
          events: [],
          bankEvidence: [],
        }}
      />
    </QueryClientProvider>
  );

  expect(
    await screen.findByText(/saved settlement request needs recovery/i)
  ).toBeVisible();
  expect(mocks.get).toHaveBeenCalledWith(unreadableKey);
  expect(mocks.get).toHaveBeenCalledWith(storageKey);
  expect(mocks.finance).not.toHaveBeenCalled();

  fireEvent.click(screen.getByRole('button', { name: 'Reload order status' }));
  await waitFor(() =>
    expect(
      screen.getByRole('button', {
        name: 'Put order on hold for cancellation',
      })
    ).toBeEnabled()
  );
  expect(refreshOrder).toHaveBeenCalledOnce();
  expect(mocks.remove).toHaveBeenCalledTimes(2);
  expect(mocks.remove).toHaveBeenNthCalledWith(1, storageKey);
  expect(mocks.remove).toHaveBeenNthCalledWith(2, unreadableKey);
  expect(mocks.finance).not.toHaveBeenCalled();
});
