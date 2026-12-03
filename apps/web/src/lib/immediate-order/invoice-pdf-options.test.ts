import { beforeEach, expect, it, vi } from 'vitest';
import type { InvoiceData } from '@/lib/invoice-generator';
import { PEPPOL_BIS_BILLING_COMPLIANCE_NOTE } from '@/lib/peppol-ubl-invoice';
import { loadPublicProformaPolicyLinks } from '@/lib/storefront-trust/receipt-policy-links';
import { buildImmediateInvoicePdfOptions } from './invoice-pdf-options';

vi.mock('@/lib/storefront-trust/receipt-policy-links', () => ({
  loadPublicProformaPolicyLinks: vi.fn(),
}));

const invoice = {
  issue_date: new Date('2026-12-03T09:00:00Z'),
  invoice_type_code: '325',
  payment_terms: 'Payment due in seven days',
  tax_subtotals: [],
} as InvoiceData;

beforeEach(() => vi.resetAllMocks());

it('includes published terms and preserves the proforma PDF metadata', async () => {
  vi.mocked(loadPublicProformaPolicyLinks).mockResolvedValue({
    terms: 'https://example.com/terms',
  });
  expect(
    await buildImmediateInvoicePdfOptions(invoice, 'example', null, false)
  ).toMatchObject({
    documentKind: 'proforma_invoice',
    documentDate: invoice.issue_date,
    paymentTerms: invoice.payment_terms,
    taxSubtotals: [],
    proformaPolicyLinks: { terms: 'https://example.com/terms' },
  });
});

it('keeps commercial invoice options separate from proforma policy links', async () => {
  const options = await buildImmediateInvoicePdfOptions(
    { ...invoice, invoice_type_code: '380' },
    'example',
    null,
    true
  );
  expect(options.documentKind).toBe('invoice');
  expect(options.complianceNote).toBe(PEPPOL_BIS_BILLING_COMPLIANCE_NOTE);
  expect(options.proformaPolicyLinks).toBeUndefined();
  expect(loadPublicProformaPolicyLinks).not.toHaveBeenCalled();
});

it('keeps the proforma renderable when no published links are returned', async () => {
  vi.mocked(loadPublicProformaPolicyLinks).mockResolvedValue(undefined);
  const options = await buildImmediateInvoicePdfOptions(
    invoice,
    'example',
    null,
    false
  );
  expect(options.documentKind).toBe('proforma_invoice');
  expect(options.proformaPolicyLinks).toBeUndefined();
});
