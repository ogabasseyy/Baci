import { expect, it, jest } from '@jest/globals';
import {
  QueryClient,
  QueryObserver,
  type UseQueryOptions,
} from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react-native';
import type { santaCampaignSchema } from '@/schemas/santa-savings';
import { useSantaSavings } from './santa-savings';

const mockFetch = jest.fn<(request: unknown) => Promise<unknown>>();
const mockAuthState: {
  isInitialized: boolean;
  user: { id: string } | null;
} = { isInitialized: false, user: null };
type Campaign = ReturnType<typeof santaCampaignSchema.parse>;
type CampaignOptions = UseQueryOptions<Campaign>;
const mockUseQuery = jest.fn<(options: CampaignOptions) => void>();
jest.mock('@tanstack/react-query', () => ({
  ...jest.requireActual<typeof import('@tanstack/react-query')>(
    '@tanstack/react-query'
  ),
  useQuery: (options: CampaignOptions) => mockUseQuery(options),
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

  const [{ queryFn, queryKey }] = mockUseQuery.mock.calls[1];
  const signal = new AbortController().signal;
  if (typeof queryFn !== 'function')
    throw new Error('Expected a campaign query');
  mockFetch.mockResolvedValueOnce({ phase: 'disabled', plan: null });
  await expect(
    queryFn({ signal, queryKey, client: new QueryClient(), meta: undefined })
  ).resolves.toEqual({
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

it('polls an upcoming or open campaign once a minute when Wallet is active', () => {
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
    expect.objectContaining({ enabled: true })
  );

  const { queryKey, refetchInterval } = readOptions();
  if (typeof refetchInterval !== 'function')
    throw new Error('Expected phase-based polling');
  const client = new QueryClient({
    defaultOptions: { queries: { gcTime: Number.POSITIVE_INFINITY } },
  });
  const observer = new QueryObserver<Campaign>(client, { queryKey });
  expect(refetchInterval(observer.getCurrentQuery())).toBe(false);

  for (const phase of ['upcoming', 'open', 'disabled', 'closed'] as const) {
    client.setQueryData<Campaign>(queryKey, {
      phase,
      plan: null,
      autoDebitEnabled: false,
    });
    expect(refetchInterval(observer.getCurrentQuery())).toBe(
      phase === 'upcoming' || phase === 'open' ? 60_000 : false
    );
  }
  client.clear();
});

it('loads Wallet discovery on first focus, reuses a fresh preview, and refreshes on focus after expiration', async () => {
  const clock = jest.spyOn(Date, 'now');
  const initialTime = Date.now();
  mockAuthState.isInitialized = true;
  mockAuthState.user = { id: 'first-time-shopper' };
  mockFetch.mockClear();
  mockFetch.mockResolvedValue({ phase: 'disabled', plan: null });
  const view = renderHook(
    ({ active }: { active: boolean }) => useSantaSavings('wallet', active),
    { initialProps: { active: false } }
  );
  const client = new QueryClient({
    defaultOptions: { queries: { gcTime: Number.POSITIVE_INFINITY } },
  });
  const observer = new QueryObserver(client, readOptions());
  const unsubscribe = observer.subscribe(() => undefined);
  const setFocus = (active: boolean) => {
    view.rerender({ active });
    observer.setOptions(readOptions());
  };

  try {
    expect(mockFetch).not.toHaveBeenCalled();
    setFocus(true);
    await waitFor(() =>
      expect(observer.getCurrentResult().isSuccess).toBe(true)
    );
    expect(mockFetch).toHaveBeenCalledTimes(1);

    clock.mockReturnValue(initialTime + 15_000);
    setFocus(false);
    setFocus(true);
    expect(mockFetch).toHaveBeenCalledTimes(1);

    setFocus(false);
    clock.mockReturnValue(initialTime + 61_000);
    expect(mockFetch).toHaveBeenCalledTimes(1);
    setFocus(true);
    await waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(2));
  } finally {
    unsubscribe();
    client.clear();
    clock.mockRestore();
  }
});

function readOptions() {
  const options = mockUseQuery.mock.lastCall?.[0];
  if (!options) throw new Error('Expected the Santa query options');
  return options;
}
