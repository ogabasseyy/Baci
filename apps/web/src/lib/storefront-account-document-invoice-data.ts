import type {
  InvoiceData,
  InvoiceLineItem,
  TaxSubtotal,
} from '@/lib/invoice-generator';
import type {
  StorefrontAccountDocumentMerchantRow,
  StorefrontAccountDocumentOrderRow,
  StorefrontAccountDocumentPaymentAccountRow,
} from '@/lib/storefront-account-document-bundle.types';
import {
  asRecord,
  asString,
  buildCustomerAddress,
  type normalizeShippingAddress,
} from '@/lib/storefront-account-document-values';

interface BuildStorefrontInvoiceDataInput {
  order: StorefrontAccountDocumentOrderRow;
  merchant: StorefrontAccountDocumentMerchantRow;
  invoiceTypeCode: InvoiceData['invoice_type_code'];
  currency: string;
  customerName: string;
  customerEmail: string;
  customerPhone: string | null;
  shippingAddress: ReturnType<typeof normalizeShippingAddress>;
  invoiceItems: InvoiceLineItem[];
  taxSubtotals: TaxSubtotal[];
  merchantRecordedPricing: boolean;
  subtotal: number;
  documentTaxExclusive: number;
  taxAmount: number;
  documentTaxInclusive: number;
  shippingFee: number;
  giftWrappingFee?: number;
  discountAmount: number;
  total: number;
  amountPaid: number;
  paymentAccount: StorefrontAccountDocumentPaymentAccountRow | null;
}

export function buildStorefrontInvoiceData({
  order,
  merchant,
  invoiceTypeCode,
  currency,
  customerName,
  customerEmail,
  customerPhone,
  shippingAddress,
  invoiceItems,
  taxSubtotals,
  merchantRecordedPricing,
  subtotal,
  documentTaxExclusive,
  taxAmount,
  documentTaxInclusive,
  shippingFee,
  giftWrappingFee,
  discountAmount,
  total,
  amountPaid,
  paymentAccount,
}: BuildStorefrontInvoiceDataInput): InvoiceData {
  const registeredAddress = asRecord(merchant.registered_address);
  const invoiceData: InvoiceData = {
    invoice_number: order.order_number,
    invoice_type_code: invoiceTypeCode,
    issue_date: order.invoice_issue_date
      ? new Date(order.invoice_issue_date)
      : order.transaction_date
        ? new Date(order.transaction_date)
        : new Date(order.created_at),
    tax_point_date: order.tax_point_date
      ? new Date(order.tax_point_date)
      : undefined,
    due_date: order.payment_due_date
      ? new Date(order.payment_due_date)
      : undefined,
    currency,
    buyer_reference: order.buyer_reference || undefined,
    purchase_order_reference: order.purchase_order_reference || undefined,
    merchant: {
      business_name: merchant.business_name,
      legal_entity_name: merchant.legal_entity_name || undefined,
      tax_identification_number:
        merchant.tax_identification_number || undefined,
      cac_rc_number: merchant.cac_rc_number || undefined,
      vat_registration_status:
        merchant.vat_registration_status || 'unregistered',
      vat_rate: merchant.vat_rate ?? 0,
      registered_address: registeredAddress
        ? {
            street: asString(registeredAddress.street),
            city: asString(registeredAddress.city),
            state: asString(registeredAddress.state),
            postal_code: asString(registeredAddress.postal_code),
            country: asString(registeredAddress.country),
          }
        : undefined,
      support_email: merchant.support_email || undefined,
      support_phone: merchant.support_phone || undefined,
      logo_url: merchant.logo_url || undefined,
    },
    customer: {
      name: customerName,
      email: customerEmail || undefined,
      phone: customerPhone || undefined,
      address: buildCustomerAddress(shippingAddress),
    },
    items: invoiceItems,
    tax_subtotals: taxSubtotals,
    ...(merchantRecordedPricing && { merchantRecordedPricing }),
    subtotal,
    tax_exclusive_amount: documentTaxExclusive,
    tax_amount: taxAmount,
    tax_inclusive_amount: documentTaxInclusive,
    shipping_fee: shippingFee,
    discount_amount: discountAmount,
    total,
    amount_paid: amountPaid,
    notes: order.invoice_note || order.notes || undefined,
    payment_terms: order.payment_terms || undefined,
    payment_account: paymentAccount
      ? {
          account_number: paymentAccount.account_number,
          account_name: paymentAccount.account_name || undefined,
          bank_name: paymentAccount.bank_name || undefined,
        }
      : merchant.bank_account_number
        ? {
            account_number: merchant.bank_account_number,
            account_name:
              merchant.bank_account_name ||
              merchant.legal_entity_name ||
              merchant.business_name ||
              undefined,
            bank_name: merchant.bank_name || undefined,
          }
        : undefined,
    firs_irn: order.firs_irn || undefined,
    firs_csid: order.firs_csid || undefined,
    firs_qr_code: order.firs_qr_code || undefined,
  };
  if (giftWrappingFee) {
    invoiceData.gift_wrapping_fee = giftWrappingFee;
  }
  return invoiceData;
}
