import { expect, it, jest } from '@jest/globals';
import { renderHook } from '@testing-library/react-native';
import { useSantaSavings } from './santa-savings';

const mockFetch = jest.fn<(request: unknown) => Promise<unknown>>();
const mockAuthState: {
  isInitialized: boolean;
  user: { id: string } | null;
} = { isInitialized: false, user: null };
const mockUseQuery =
  jest.fn<
    (options: {
      enabled: boolean;
      refetchInterval:
        | number
        | false
        | ((query: { state: { data?: { phase: string } } }) => number | false);
      queryFn: (input: { signal: AbortSignal }) => Promise<unknown>;
      staleTime?: number;
    }) => void
  >();
jest.mock('@tanstack/react-query', () => ({
  useQuery: (options: Parameters<typeof mockUseQuery>[0]) =>
    mockUseQuery(options),
}));
jest.mock('@/lib/customer-savings-api', () => ({
  getCustomerSavingsApiClient: () => ({ fetchJson: mockFetch }),
}));
jest.mock('@/lib/config', () => ({ CONFIG: { MERCHANT_SLUG: 'ogabassey' } }));
jest.mock('@/stores/auth-store', () => ({
  useAuthStore: (select: (state: typeof mockAuthState) => unknown) =>
    select(mockAuthState),
}));

it('queries only after auth hydrates and watches enrollment when requested', async () => {
  const { rerender } = renderHook(() => useSantaSavings(true));
  expect(mockUseQuery).toHaveBeenLastCalledWith(
    expect.objectContaining({ enabled: false })
  );

  mockAuthState.isInitialized = true;
  mockAuthState.user = { id: 'qa-shopper' };
  rerender({});
  expect(mockUseQuery).toHaveBeenLastCalledWith(
    expect.objectContaining({ enabled: true, refetchInterval: 15_000 })
  );

  const [{ queryFn }] = mockUseQuery.mock.calls[1];
  const signal = new AbortController().signal;
  mockFetch.mockResolvedValueOnce({ phase: 'disabled', plan: null });
  await expect(queryFn({ signal })).resolves.toEqual({
    phase: 'disabled',
    plan: null,
    autoDebitEnabled: false,
  });
  expect(mockFetch).toHaveBeenLastCalledWith({
    expectedUserId: 'qa-shopper',
    path: '/api/storefront/customer/savings/santa',
    query: { merchantId: null, merchantSlug: 'ogabassey' },
    signal,
  });
});

it('refreshes Wallet on entry and polls an upcoming or open campaign once a minute', () => {
  mockAuthState.isInitialized = true;
  mockAuthState.user = { id: 'qa-shopper' };
  const view = renderHook(
    ({ active }: { active: boolean }) => useSantaSavings('wallet', active),
    { initialProps: { active: false } }
  );
  expect(mockUseQuery).toHaveBeenLastCalledWith(
    expect.objectContaining({ enabled: false })
  );

  view.rerender({ active: true });
  expect(mockUseQuery).toHaveBeenLastCalledWith(
    expect.objectContaining({ enabled: true, staleTime: 0 })
  );

  const interval = mockUseQuery.mock.lastCall?.[0].refetchInterval;
  expect(typeof interval).toBe('function');
  if (typeof interval !== 'function') return;
  for (const phase of ['upcoming', 'open']) {
    expect(interval({ state: { data: { phase } } })).toBe(60_000);
  }
  for (const phase of ['disabled', 'closed']) {
    expect(interval({ state: { data: { phase } } })).toBe(false);
  }
  expect(interval({ state: {} })).toBe(false);
});
