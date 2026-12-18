import { beforeEach, expect, it, vi } from 'vitest';
import { resolveReceiptPolicyLinks } from '@/lib/storefront-trust/receipt-policy-links';
import { finalizeAccountDocument } from './storefront-account-document-finalize';

vi.mock('@/lib/storefront-trust/receipt-policy-links', () => ({
  resolveReceiptPolicyLinks: vi.fn(),
}));

function accountDocument(receiptEligible = true) {
  return {
    bundle: {
      invoiceData: { invoice_number: 'ORDER-1' },
      receiptOrder: { order_number: 'ORDER-1' },
      order: { receipt_eligible: receiptEligible },
    } as Parameters<typeof finalizeAccountDocument>[0]['bundle'],
    merchantSlug: 'example',
    orderNumber: 'ORDER-1',
    includeReceiptPolicyLinks: true,
  };
}

beforeEach(() => vi.resetAllMocks());

it('adds revision metadata and the eligible receipt policy links', async () => {
  vi.mocked(resolveReceiptPolicyLinks).mockResolvedValue({
    returns: 'https://example.com/returns',
  });
  expect(
    await finalizeAccountDocument({ ...accountDocument(), documentNumber: 2 })
  ).toMatchObject({
    invoiceData: {
      invoice_number: 'ORDER-1-R2',
      notes: 'Revised invoice R2 for order ORDER-1',
    },
    receiptOrder: { order_number: 'ORDER-1-R2' },
    receiptPolicyLinks: { returns: 'https://example.com/returns' },
  });
});

it('returns the original document when optional policy resolution fails', async () => {
  vi.mocked(resolveReceiptPolicyLinks).mockRejectedValue(new Error('offline'));
  const result = await finalizeAccountDocument(accountDocument());
  expect(result.invoiceData.invoice_number).toBe('ORDER-1');
  expect(result.receiptPolicyLinks).toBeUndefined();
});

it('skips receipt link resolution for an ineligible order', async () => {
  await finalizeAccountDocument(accountDocument(false));
  expect(resolveReceiptPolicyLinks).not.toHaveBeenCalled();
});
