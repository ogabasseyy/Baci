import { expect, it, jest } from '@jest/globals';
import { submitSantaLetter } from './submit-santa-letter';

const mockFetch = jest.fn<(request: unknown) => Promise<unknown>>();
jest.mock('@/lib/customer-savings-api', () => ({
  getCustomerSavingsApiClient: () => ({ fetchJson: mockFetch }),
}));

it('binds letter submission to the customer and merchant with CSRF protection', async () => {
  const identity = {
    userId: 'qa-shopper',
    merchantId: 'qa-merchant',
    merchantSlug: 'ogabassey',
  };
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

it('uses the merchant slug when the shopper has no merchant ID', async () => {
  mockFetch.mockResolvedValueOnce({ decision: 'review', verifiedAmount: 800 });

  await submitSantaLetter(
    { userId: 'qa-shopper', merchantId: null, merchantSlug: 'ogabassey' },
    { letter: 'Dear Santa', goodDeed: 'I helped a neighbour.' }
  );

  expect(mockFetch).toHaveBeenLastCalledWith(
    expect.objectContaining({
      expectedUserId: 'qa-shopper',
      query: { merchantId: undefined, merchantSlug: 'ogabassey' },
    })
  );
});
