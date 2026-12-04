import { expect, it, jest } from '@jest/globals';
import { submitSantaLetter } from './santa-savings';

const mockFetch = jest.fn<(request: unknown) => Promise<unknown>>();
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
