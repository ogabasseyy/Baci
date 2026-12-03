import { expect, it, vi } from 'vitest';
import { apiClient } from '@/lib/api-client';
import { loadOrderReceiptPolicyLinks } from './loadOrderReceiptPolicyLinks';

vi.mock('@/lib/api-client', () => ({ apiClient: vi.fn() }));

it('returns valid receipt and proforma policy links', async () => {
  const links = {
    receiptPolicyLinks: { warranty: 'https://merchant.example/warranty' },
    proformaPolicyLinks: { terms: 'https://merchant.example/terms' },
  };
  vi.mocked(apiClient).mockResolvedValueOnce(links);
  await expect(loadOrderReceiptPolicyLinks('merchant')).resolves.toEqual(links);
});

it('falls back when the complete optional policy read stalls', async () => {
  vi.useFakeTimers();
  try {
    vi.mocked(apiClient).mockReturnValueOnce(new Promise(() => {}));
    const policyLinks = loadOrderReceiptPolicyLinks('ogabassey');
    await vi.advanceTimersByTimeAsync(1500);
    await expect(policyLinks).resolves.toBeUndefined();
  } finally {
    vi.useRealTimers();
  }
});
