import { expect, it, jest } from '@jest/globals';
import { renderHook } from '@testing-library/react-native';
import { submitSantaLetter, useSantaSavings } from './santa-savings';

const mockFetch = jest.fn<(request: unknown) => Promise<unknown>>();
const mockUseQuery =
  jest.fn<
    (options: {
      queryFn: (input: { signal: AbortSignal }) => Promise<unknown>;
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
jest.mock('@/stores/auth-store', () => ({ useAuthStore: jest.fn() }));

const identity = {
  userId: 'qa-shopper',
  merchantId: 'qa-merchant',
  merchantSlug: 'ogabassey',
};

it('binds letter submission to the customer and merchant with CSRF protection', async () => {
  mockFetch.mockResolvedValueOnce({
    decision: 'approved',
    verifiedAmount: 950,
  });
  const letter = { letter: 'Dear Santa' };
  await expect(submitSantaLetter(identity, letter)).resolves.toEqual({
    decision: 'approved',
    verifiedAmount: 950,
  });
  expect(mockFetch).toHaveBeenLastCalledWith({
    body: letter,
    method: 'POST',
    includeCsrf: true,
    path: '/api/storefront/customer/savings/santa',
    expectedUserId: 'qa-shopper',
    query: { merchantId: 'qa-merchant', merchantSlug: 'ogabassey' },
  });
});

it('rejects a response with an invalid verified amount', async () => {
  mockFetch.mockResolvedValueOnce({ decision: 'approved', verifiedAmount: -1 });
  await expect(
    submitSantaLetter(identity, { letter: 'Dear Santa' })
  ).rejects.toThrow();
});

it('parses the server plan and refuses an unsupported target percentage', async () => {
  renderHook(() => useSantaSavings());
  const [{ queryFn }] = mockUseQuery.mock.calls[0];
  const request = { signal: new AbortController().signal };
  const plan = {
    goalId: '40000000-0000-4000-8000-000000000001',
    device: 'Synthetic device',
    devicePrice: 100.01,
    targetPercent: 80,
    saved: 80.01,
    target: 80.01,
    canWrite: true,
    requiresGoodDeed: true,
    decision: null,
    verifiedAmount: null,
  };
  const response = {
    phase: 'open',
    plan,
    autoDebitEnabled: false,
    today: '2026-12-07',
    deadline: '2026-12-25',
  };
  mockFetch.mockResolvedValueOnce(response);
  await expect(queryFn(request)).resolves.toEqual(response);

  mockFetch.mockResolvedValueOnce({
    ...response,
    plan: { ...plan, targetPercent: 81 },
  });
  await expect(queryFn(request)).rejects.toThrow();
});
