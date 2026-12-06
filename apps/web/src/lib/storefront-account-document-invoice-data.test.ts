import { describe, expect, it } from 'vitest';
import type {
  StorefrontAccountDocumentMerchantRow,
  StorefrontAccountDocumentOrderRow,
} from '@/lib/storefront-account-document-bundle.types';
import { buildStorefrontInvoiceData } from '@/lib/storefront-account-document-invoice-data';

const baseMerchant: StorefrontAccountDocumentMerchantRow = {
  business_name: 'Ogabassey',
  logo_url: 'https://example.com/logo.png',
  email: 'merchant@example.com',
  phone: '08000000000',
  support_email: 'support@example.com',
  support_phone: '08011111111',
  business_address: '12 Allen Avenue',
  cac_rc_number: 'RC123',
  tax_identification_number: 'TIN123',
  legal_entity_name: 'Ogabassey Ltd',
  brand_colors: null,
  vat_registration_status: 'registered',
  vat_rate: 7.5,
  bank_code: '999',
  bank_account_number: '1234567890',
  bank_name: 'Baci Bank',
  bank_account_name: null,
  social_media: null,
  pages: null,
  registered_address: {
    street: '12 Allen Avenue',
    city: 'Lagos',
    state: 'Lagos',
    postal_code: '100001',
    country: 'NG',
  },
};

const baseOrder: StorefrontAccountDocumentOrderRow = {
  id: 'order-1',
  order_number: 'ORD-1001',
  created_at: '2026-03-22T10:00:00.000Z',
  updated_at: '2026-03-22T11:00:00.000Z',
  payment_status: 'paid',
  shipping_status: 'shipped',
  currency: 'NGN',
  total: 109000,
  subtotal: 100000,
  shipping_fee: 0,
  tax_amount: 7500,
  discount_amount: 0,
  amount_paid: 109000,
  shipping_address: null,
  customer_name: null,
  customer_email: null,
  customer_phone: null,
  payment_method: 'card',
  is_credit_order: false,
  tracking_number: null,
  shipping_provider: null,
  shipping_rate_id: null,
  shipping_rate_name: null,
  notes: 'Order note',
  invoice_type_code: '380',
  invoice_issue_date: '2026-03-23T09:00:00.000Z',
  tax_point_date: '2026-03-23T09:00:00.000Z',
  payment_due_date: '2026-03-30T09:00:00.000Z',
  buyer_reference: 'BUYER-1',
  purchase_order_reference: 'PO-1',
  tax_exclusive_amount: 100000,
  tax_inclusive_amount: 109000,
  invoice_note: 'Pinned invoice note',
  firs_irn: 'IRN-1',
  firs_csid: 'CSID-1',
  firs_qr_code: 'QR-1',
  payment_terms: 'Due on receipt',
};

describe('buildStorefrontInvoiceData', () => {
  it('maps merchant-recorded pricing, gift wrapping, and explicit payment account', () => {
    const result = buildStorefrontInvoiceData({
      order: baseOrder,
      merchant: baseMerchant,
      invoiceTypeCode: '380',
      currency: 'NGN',
      customerName: 'Ada Lovelace',
      customerEmail: 'ada@example.com',
      customerPhone: '08022222222',
      shippingAddress: {
        address_line1: '12 Allen Avenue',
        address_line2: '',
        city: 'Lagos',
        state: 'Lagos',
        postal_code: '100001',
        country: 'NG',
      },
      invoiceItems: [],
      taxSubtotals: [],
      merchantRecordedPricing: true,
      subtotal: 100000,
      documentTaxExclusive: 100000,
      taxAmount: 7500,
      documentTaxInclusive: 109000,
      shippingFee: 0,
      giftWrappingFee: 1500,
      discountAmount: 0,
      total: 109000,
      amountPaid: 109000,
      paymentAccount: {
        account_number: '9998887776',
        account_name: 'Virtual Account',
        bank_name: 'Virtual Bank',
      },
    });

    expect(result.issue_date).toEqual(new Date('2026-03-23T09:00:00.000Z'));
    expect(result.merchantRecordedPricing).toBe(true);
    expect(result.gift_wrapping_fee).toBe(1500);
    expect(result.notes).toBe('Pinned invoice note');
    expect(result.payment_account).toEqual({
      account_number: '9998887776',
      account_name: 'Virtual Account',
      bank_name: 'Virtual Bank',
    });
    expect(result.merchant.registered_address?.city).toBe('Lagos');
  });

  it('falls back to merchant bank details and omits unset optional markers', () => {
    const result = buildStorefrontInvoiceData({
      order: {
        ...baseOrder,
        invoice_issue_date: null,
        invoice_note: null,
        transaction_date: '2026-03-22T12:00:00.000Z',
      },
      merchant: { ...baseMerchant, registered_address: null },
      invoiceTypeCode: '380',
      currency: 'NGN',
      customerName: 'Ada Lovelace',
      customerEmail: '',
      customerPhone: null,
      shippingAddress: null,
      invoiceItems: [],
      taxSubtotals: [],
      merchantRecordedPricing: false,
      subtotal: 100000,
      documentTaxExclusive: 100000,
      taxAmount: 7500,
      documentTaxInclusive: 107500,
      shippingFee: 0,
      giftWrappingFee: 0,
      discountAmount: 0,
      total: 107500,
      amountPaid: 107500,
      paymentAccount: null,
    });

    expect(result.issue_date).toEqual(new Date('2026-03-22T12:00:00.000Z'));
    expect(result.merchantRecordedPricing).toBeUndefined();
    expect(result.gift_wrapping_fee).toBeUndefined();
    expect(result.notes).toBe('Order note');
    expect(result.payment_account).toEqual({
      account_number: '1234567890',
      account_name: 'Ogabassey Ltd',
      bank_name: 'Baci Bank',
    });
  });
});
