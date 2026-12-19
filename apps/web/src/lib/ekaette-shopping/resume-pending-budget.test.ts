import { expect, it, vi } from 'vitest';
import { resumePendingBudget } from './resume-pending-budget';

const tenant = {
  merchantId: crypto.randomUUID(),
  merchantSlug: 'store-fixture',
  businessName: 'Shop',
  currencyCode: 'NGN',
  agenticCheckoutEnabled: false,
  priceNegotiationEnabled: false,
};
const store = { read: vi.fn(), write: vi.fn().mockResolvedValue('checkpoint') };

it('requires the actual pending question receipt before binding even a well-formed amount', async () => {
  const input = {
    tenant,
    store,
    deadlineMs: 1000,
    signal: new AbortController().signal,
  };
  const result = await resumePendingBudget({
    ...input,
    last: { role: 'user', content: '₦600000' },
    saved: {
      version: 1,
      budget: null,
      targets: [],
      coaching: { priority: null, missingDecisionInput: 'budget' },
    },
  });
  expect(result).toBeUndefined();
  expect(store.write).not.toHaveBeenCalled();
});
