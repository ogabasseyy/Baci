import type { ReceiptFulfillmentDetails, ReceiptOrder } from '@baci/shared';
import { z } from 'zod';
import type { InvoiceData, InvoiceLineItem } from '@/lib/invoice-generator';

const invoicePaymentSchema = z.object({
  amount: z.number().positive(),
  created_at: z.string().nullable(),
  description: z.string().nullish(),
  payment_method: z.string().nullish(),
  status: z.enum(['completed', 'success']),
  transaction_type: z.enum(['payment', 'refund']),
});

export interface InvoiceReceiptOrderSource {
  invoice_issue_date?: string | null;
  created_at: string | Date;
  payment_status?: string | null;
  payment_method?: string | null;
  is_credit_order?: boolean | null;
  billing_company_name?: string | null;
}

export interface InvoiceReceiptShippingAddress {
  address?: string;
  street?: string;
  city?: string;
  state?: string;
  postal_code?: string;
  country?: string;
}

export interface InvoiceReceiptPaymentAccount {
  account_number: string;
  bank_name?: string | null;
  account_name?: string | null;
}

export interface InvoiceReceiptSourceItem {
  id: string;
  line_id: number | null;
  product_id?: string | null;
}

export interface BuildInvoiceReceiptOrderInput {
  order: InvoiceReceiptOrderSource;
  invoiceData: Pick<
    InvoiceData,
    | 'invoice_number'
    | 'currency'
    | 'total'
    | 'subtotal'
    | 'shipping_fee'
    | 'gift_wrapping_fee'
    | 'tax_amount'
    | 'discount_amount'
    | 'customer'
  >;
  amountPaid: number;
  shippingAddress: InvoiceReceiptShippingAddress | null;
  paymentAccount: InvoiceReceiptPaymentAccount | null;
  fulfillmentDetails: ReceiptFulfillmentDetails | null;
  taxBasis?: ReceiptOrder['tax_basis'] | null;
  payments?: readonly unknown[];
  items: readonly InvoiceLineItem[];
  sourceItems: readonly InvoiceReceiptSourceItem[];
}

export function buildInvoiceReceiptOrder({
  order,
  invoiceData,
  amountPaid,
  shippingAddress,
  paymentAccount,
  fulfillmentDetails,
  taxBasis,
  payments,
  items,
  sourceItems,
}: BuildInvoiceReceiptOrderInput): ReceiptOrder {
  return {
    invoice_issue_date: order.invoice_issue_date,
    order_number: invoiceData.invoice_number,
    created_at: String(order.created_at),
    currency: invoiceData.currency,
    total: invoiceData.total,
    subtotal: invoiceData.subtotal,
    shipping_fee: invoiceData.shipping_fee,
    ...(invoiceData.gift_wrapping_fee
      ? { gift_wrapping_fee: invoiceData.gift_wrapping_fee }
      : {}),
    ...(taxBasis ? { tax_basis: taxBasis } : {}),
    tax_amount: invoiceData.tax_amount,
    discount_amount: invoiceData.discount_amount,
    amount_paid: amountPaid,
    balance: Math.max(invoiceData.total - amountPaid, 0),
    payment_status: order.payment_status || 'unpaid',
    payment_method: order.payment_method || null,
    is_credit_order: Boolean(order.is_credit_order),
    billing_company_name: order.billing_company_name ?? null,
    customer_name: invoiceData.customer.name,
    customer_email: invoiceData.customer.email || '',
    customer_phone: invoiceData.customer.phone || null,
    shipping_address: shippingAddress
      ? {
          address_line1: shippingAddress.address || shippingAddress.street,
          city: shippingAddress.city,
          state: shippingAddress.state,
          postal_code: shippingAddress.postal_code,
          country: shippingAddress.country || 'NG',
        }
      : null,
    virtual_account: paymentAccount
      ? {
          account_number: paymentAccount.account_number,
          bank_name: paymentAccount.bank_name || '',
          account_name: paymentAccount.account_name || '',
        }
      : null,
    fulfillment_details: fulfillmentDetails,
    // `items` is built one-for-one from `sourceItems`. Receipt metadata must
    // use that same positional relationship so generated invoice line ids
    // cannot collide with nullable source line ids.
    items: items.map((item, index) => {
      const sourceItem = sourceItems[index];

      return {
        id: sourceItem?.id,
        line_id: sourceItem?.line_id ?? item.line_id ?? undefined,
        product_id: sourceItem?.product_id ?? undefined,
        product_name: item.name || 'Item',
        description: item.description,
        line_extension_amount: item.line_extension_amount,
        quantity: item.quantity,
        price: Number(item.price),
        sellers_item_id: item.sellers_item_id,
        unit_code: item.unit_code,
        vat_amount: item.vat_amount,
        vat_category_code: item.vat_category_code,
        vat_rate: item.vat_rate,
      };
    }),
    transactions: (payments ?? []).flatMap((row) => {
      const { data } = invoicePaymentSchema.safeParse(row);
      return data
        ? [
            {
              amount: data.amount,
              ...(data.transaction_type === 'refund' && {
                transaction_type: 'refund' as const,
              }),
              created_at: data.created_at,
              description: data.description ?? null,
              metadata: data.payment_method
                ? { payment_method: data.payment_method }
                : null,
            },
          ]
        : [];
    }),
  };
}
