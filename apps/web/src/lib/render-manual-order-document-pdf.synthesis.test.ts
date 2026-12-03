import { beforeEach, describe, expect, it, vi } from 'vitest';
import { manualDocumentMerchantSchema } from '@/schemas/manual-order-document-merchant';
import { manualDocumentOrderSchema } from '@/schemas/manual-order-document-order';
import {
  merchantFixture,
  orderFixture,
} from './manual-order-document.test-utils';
import { renderManualOrderDocumentPdf } from './render-manual-order-document-pdf';

vi.mock('@/lib/receipt-pdf-generator', () => ({
  generateReceiptBlob: vi.fn(async () => new Blob(['pdf-bytes'])),
  resolveReceiptLogoDataUri: vi.fn(async () => null),
}));

vi.mock('@/lib/storefront-trust/receipt-policy-links', () => ({
  loadPublicReceiptPolicyLinks: vi.fn(async () => undefined),
  loadPublicProformaPolicyLinks: vi.fn(async () => undefined),
}));

import { generateReceiptBlob } from '@/lib/receipt-pdf-generator';
import { loadPublicProformaPolicyLinks } from '@/lib/storefront-trust/receipt-policy-links';

const mockedPdf = vi.mocked(generateReceiptBlob);

describe('render manual order document pdf VAT synthesis', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('caps the optional proforma policy lookup at the remaining PDF deadline', async () => {
    const now = Date.now();
    const clock = vi.spyOn(Date, 'now').mockReturnValue(now);
    try {
      await renderManualOrderDocumentPdf({
        taxRows: [],
        transactionRows: [],
        order: manualDocumentOrderSchema.parse({
          ...orderFixture,
          payment_status: 'unpaid',
        }),
        merchant: manualDocumentMerchantSchema.parse(merchantFixture),
        recipientEmail: 'ada@example.com',
        preferredPaymentAccount: null,
        isPaid: false,
        pdfDocumentKind: 'proforma_invoice',
        invoiceTypeCode: '325',
        renderDeadline: now + 300,
      });
      expect(loadPublicProformaPolicyLinks).toHaveBeenCalledWith(
        'ogabassey',
        300
      );
      expect(mockedPdf.mock.calls[0]?.[2]).toMatchObject({
        documentKind: 'proforma_invoice',
        renderDeadline: now + 300,
      });
    } finally {
      clock.mockRestore();
    }
  });

  it('synthesizes an S subtotal for direct manual orders like the download', async () => {
    // Mobile-admin direct orders persist only the aggregate tax_amount
    // with no order_tax_subtotals rows: without the download path's
    // empty-row fallback the emailed invoice omits the VAT Breakdown.
    const order = manualDocumentOrderSchema.parse({
      ...orderFixture,
      tax_amount: 71250,
    });
    const merchant = manualDocumentMerchantSchema.parse({
      ...merchantFixture,
      vat_registration_status: 'registered',
      vat_rate: 7.5,
    });

    const rendered = await renderManualOrderDocumentPdf({
      taxRows: [],
      transactionRows: [],
      order,
      merchant,
      recipientEmail: 'ada@example.com',
      preferredPaymentAccount: null,
      isPaid: false,
      pdfDocumentKind: 'invoice',
      invoiceTypeCode: '380',
    });

    expect(mockedPdf).toHaveBeenCalledOnce();
    const [, , options] = mockedPdf.mock.calls[0];
    expect(options?.taxSubtotals).toEqual([
      {
        vat_category_code: 'S',
        vat_rate: 7.5,
        taxable_amount: 950000,
        tax_amount: 71250,
      },
    ]);
    // The dispatch marker snapshots the stored rows, not the synthesis.
    expect(rendered.taxSubtotals).toEqual([]);
  });

  it('excludes the VAT-free assurance premium from the synthesized S subtotal', async () => {
    // order.subtotal rolls in the assurance premium (1,000 product + 100
    // assurance = 1,100 with 75 tax): the S base must be the product-only
    // 1,000, with the premium reconciled once as O — never counted twice.
    const order = manualDocumentOrderSchema.parse({
      ...orderFixture,
      subtotal: 1100,
      total: 1100,
      tax_amount: 75,
      order_items: [
        {
          id: 'item-1',
          name: 'Pixel 10 Pro XL',
          quantity: 1,
          price: 1000,
          condition: 'new',
          variant_name: null,
          item_description: null,
          assurance_fee: 100,
        },
      ],
    });
    const merchant = manualDocumentMerchantSchema.parse({
      ...merchantFixture,
      vat_registration_status: 'registered',
      vat_rate: 7.5,
    });

    await renderManualOrderDocumentPdf({
      taxRows: [],
      transactionRows: [],
      order,
      merchant,
      recipientEmail: 'ada@example.com',
      preferredPaymentAccount: null,
      isPaid: false,
      pdfDocumentKind: 'invoice',
      invoiceTypeCode: '380',
    });

    expect(mockedPdf).toHaveBeenCalledOnce();
    const [, , options] = mockedPdf.mock.calls[0];
    expect(options?.taxSubtotals).toEqual([
      {
        vat_category_code: 'S',
        vat_rate: 7.5,
        taxable_amount: 1000,
        tax_amount: 75,
      },
      expect.objectContaining({
        vat_category_code: 'O',
        taxable_amount: 100,
      }),
    ]);
  });
});
