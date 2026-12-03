import {
  getPaystackDvaAccountNumberFromTransactions,
  selectPreferredOrderPaymentAccount,
} from '@baci/shared';
import type { SupabaseClient } from '@supabase/supabase-js';
import { ORDER_COLUMNS } from '@/lib/order-queries';
import { loadPaidOrderDocument } from '@/lib/orders/paid-order-amendment-document';
import { buildStorefrontAccountDocumentBundle } from '@/lib/storefront-account-document-bundle';
import type {
  StorefrontAccountDocumentCustomerRow,
  StorefrontAccountDocumentItemRow,
  StorefrontAccountDocumentMerchantRow,
  StorefrontAccountDocumentOrderRow,
  StorefrontAccountDocumentPaymentAccountRow,
  StorefrontAccountDocumentTaxSubtotalRow,
  StorefrontAccountDocumentTransactionRow,
} from '@/lib/storefront-account-document-bundle.types';
import {
  getCurrentDocumentKind,
  isManualOrder,
  normalizePaymentStatus,
  normalizeShippingStatus,
} from '@/lib/storefront-account-document-eligibility';
import { toOrderPaymentAccount } from '@/lib/storefront-customer-payment-account-adapter';
import { loadStorefrontCustomerPaymentAccounts } from '@/lib/storefront-customer-payment-accounts';
import { loadStorefrontCustomerTaxSubtotals } from '@/lib/storefront-customer-tax-subtotals';
import { loadStorefrontCustomerTransactions } from '@/lib/storefront-customer-transactions';
import { resolveReceiptPolicyLinks } from '@/lib/storefront-trust/receipt-policy-links';
import type { PaidOrderDocumentVersion } from '@/schemas/order-amendment-document';

const MERCHANT_COLUMNS =
  'id, slug, business_name, logo_url, email, phone, support_email, support_phone, rider_phone_number, business_address, cac_rc_number, tax_identification_number, legal_entity_name, brand_colors, vat_registration_status, vat_rate, bank_code, bank_account_number, bank_name, bank_account_name, social_media, pages, registered_address, trust_profile';

const ORDER_SELECT = `${ORDER_COLUMNS}, transaction_date, recorded_by_user_id, external_source, import_job_id, is_credit_order, invoice_type_code, invoice_issue_date, tax_point_date, payment_due_date, buyer_reference, purchase_order_reference, tax_exclusive_amount, tax_inclusive_amount, invoice_note, firs_irn, firs_csid, firs_qr_code, payment_terms, shipping_rate_id, shipping_rate_name, shipping_pickup_details`;

interface StorefrontAccountDocumentParams {
  supabase: SupabaseClient;
  userId: string;
  merchantSlug: string;
  orderId: string;
  version?: PaidOrderDocumentVersion;
  view?: 'order' | 'fulfilled_receipt';
  includeReceiptPolicyLinks?: boolean;
}

export class StorefrontAccountDocumentError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string
  ) {
    super(message);
    this.name = 'StorefrontAccountDocumentError';
  }
}

export async function getStorefrontAccountDocumentData({
  supabase,
  userId,
  merchantSlug,
  orderId,
  version,
  view,
  includeReceiptPolicyLinks,
}: StorefrontAccountDocumentParams) {
  const { data: merchant, error: merchantError } = await supabase
    .from('merchants')
    .select(MERCHANT_COLUMNS)
    .eq('slug', merchantSlug)
    .maybeSingle();

  if (merchantError || !merchant) {
    throw new StorefrontAccountDocumentError(
      'Store not found',
      404,
      'NOT_FOUND'
    );
  }

  const { data: customer, error: customerError } = await supabase
    .from('customers')
    .select('id, first_name, last_name, email, phone')
    .eq('merchant_id', merchant.id)
    .eq('user_id', userId)
    .maybeSingle();

  if (customerError || !customer) {
    throw new StorefrontAccountDocumentError(
      'Customer not found',
      404,
      'NOT_FOUND'
    );
  }

  const { data: order, error: orderError } = await supabase
    .from('orders')
    .select(ORDER_SELECT)
    .eq('id', orderId)
    .eq('merchant_id', merchant.id)
    .eq('customer_id', customer.id)
    .maybeSingle();

  if (orderError || !order) {
    throw new StorefrontAccountDocumentError(
      'Order not found',
      404,
      'NOT_FOUND'
    );
  }

  const document =
    order.source === 'online_store' || version
      ? await loadPaidOrderDocument(
          supabase,
          orderId,
          view ? 'live' : (version ?? 'original')
        )
      : { data: null, error: null };
  if (document.error) {
    throw new StorefrontAccountDocumentError(
      'Unable to load order revision',
      document.error === 'not_found' ? 404 : 503,
      'DOCUMENT_DATA_ERROR'
    );
  }
  if (document.data) Object.assign(order, document.data.inputs.order);
  const amendment = document.data?.amendment;
  const documentNumber =
    view === 'fulfilled_receipt'
      ? amendment?.documentNumber
      : document.data?.documentNumber;
  if (
    document.data &&
    view !== 'order' &&
    !('fulfillment_details' in document.data.inputs.order)
  ) {
    order.fulfillment_details = null;
  }
  const [
    itemsResult,
    transactionsResult,
    paymentAccountsResult,
    taxResult,
    canCancelResult,
  ] = await Promise.all([
    document.data
      ? { data: document.data.inputs.items, error: null }
      : supabase
          .from('order_items')
          .select(
            'id, product_id, variant_id, condition, variant_name, name, item_description, quantity, price, assurance_fee, line_extension_amount, line_id, unit_code, vat_category_code, vat_rate, vat_amount, sellers_item_id, fulfillment_data'
          )
          .eq('order_id', orderId),
    amendment && (document.data?.inputs.payments || view !== 'order')
      ? { data: document.data?.inputs.payments ?? [], error: null }
      : loadStorefrontCustomerTransactions(supabase, [orderId]),
    // Keep the archived payment instructions out of an amended order.
    // Existing payment evidence comes from the pinned document or live history.
    amendment
      ? { data: [], error: null }
      : loadStorefrontCustomerPaymentAccounts(supabase, [orderId]),
    // The tax table is merchant/staff-readable: a direct select returns []
    // under customer RLS, so the download gate would validate an empty set
    // and serve an invoice the sender rejects. Load the ownership-checked
    // customer projection like transactions and payment accounts.
    document.data?.inputs.taxSubtotals != null
      ? { data: document.data.inputs.taxSubtotals, error: null }
      : amendment
        ? { data: [], error: null }
        : loadStorefrontCustomerTaxSubtotals(supabase, [orderId]),
    // Authoritative gate for the customer "Cancel Order" CTA. The customer-scoped
    // client cannot read the merchant-only transactions table, so this server RPC
    // is the source of truth. Fail-closed: any error means "not cancellable".
    supabase.rpc('customer_order_can_cancel', { p_order_id: orderId }),
  ]);

  if (
    itemsResult.error ||
    transactionsResult.error ||
    paymentAccountsResult.error ||
    taxResult.error
  ) {
    console.error('Storefront document bundle query failed:', {
      itemsError: itemsResult.error,
      transactionsError: transactionsResult.error,
      paymentAccountsError: paymentAccountsResult.error,
      taxError: taxResult.error,
      merchantSlug,
      orderId,
    });
    throw new StorefrontAccountDocumentError(
      'Failed to load order documents',
      500,
      'DOCUMENT_DATA_ERROR'
    );
  }

  const canCancel = canCancelResult.error
    ? false
    : canCancelResult.data === true && !amendment?.holdFulfillment;

  const paymentStatus = normalizePaymentStatus(order.payment_status);
  const shippingStatus = normalizeShippingStatus(order.shipping_status);
  // Treat fully-covered manual orders as paid for Paystack DVA display: the
  // balance was received even under a non-paid label. Imported and
  // externally sourced orders are excluded like everywhere else: their
  // historical DVAs must never print as payment instructions.
  const paymentReceived =
    paymentStatus === 'paid' ||
    (isManualOrder({
      externalSource: order.external_source,
      importJobId: order.import_job_id,
      recordedByUserId: order.recorded_by_user_id,
    }) &&
      order.total != null &&
      order.amount_paid != null &&
      Number.isFinite(Number(order.total)) &&
      Number.isFinite(Number(order.amount_paid)) &&
      Number(order.amount_paid) >= Number(order.total));
  const transactionRows = (transactionsResult.data ||
    []) as StorefrontAccountDocumentTransactionRow[];
  // The kind gate is child-aware: a covered balance with a rejected
  // payment classifies as invoice, matching the availability verdict, so
  // the receipt route never serves a PDF the sender would skip.
  const currentDocumentKind = getCurrentDocumentKind({
    paymentStatus: order.payment_status,
    shippingStatus: order.shipping_status,
    externalSource: order.external_source,
    importJobId: order.import_job_id,
    recordedByUserId: order.recorded_by_user_id,
    total: order.total,
    amountPaid: order.amount_paid,
    money: {
      total: order.total,
      subtotal: order.subtotal,
      shipping_fee: order.shipping_fee,
      tax_amount: order.tax_amount,
      discount_amount: order.discount_amount,
      amount_paid: order.amount_paid,
      currency: order.currency,
    },
    items: itemsResult.data || [],
    payments: transactionRows,
  });

  const sellerTax = document.data?.inputs.sellerTax;
  const bundle = buildStorefrontAccountDocumentBundle({
    merchant: (amendment
      ? {
          ...merchant,
          bank_code: null,
          bank_account_number: null,
          bank_account_name: null,
          bank_name: null,
          ...(sellerTax && {
            vat_registration_status: sellerTax.registrationStatus,
            vat_rate: sellerTax.rate,
          }),
        }
      : merchant) as StorefrontAccountDocumentMerchantRow,
    customer: customer as StorefrontAccountDocumentCustomerRow,
    order: order as StorefrontAccountDocumentOrderRow,
    itemRows: (itemsResult.data || []) as StorefrontAccountDocumentItemRow[],
    transactions: transactionRows,
    paymentAccount: selectPreferredOrderPaymentAccount(
      paymentAccountsResult.data.map(
        toOrderPaymentAccount
      ) as StorefrontAccountDocumentPaymentAccountRow[],
      new Date(),
      {
        allowExpiredPaystackAccount: paymentReceived,
        expiryBufferMs: paymentReceived ? undefined : 15 * 60 * 1000,
        preferredPaystackAccountNumber: paymentReceived
          ? getPaystackDvaAccountNumberFromTransactions(transactionRows)
          : null,
      }
    ),
    taxRows: (taxResult.data ||
      []) as StorefrontAccountDocumentTaxSubtotalRow[],
    deriveRevisedTax: Boolean(
      amendment &&
        (view || (version && version !== 'original')) &&
        !document.data?.inputs.revisedTaxPinned
    ),
    paymentStatus,
    shippingStatus,
    currentDocumentKind,
    canCancel,
  });
  if (documentNumber) {
    bundle.invoiceData.invoice_number += `-R${documentNumber}`;
    bundle.receiptOrder.order_number += `-R${documentNumber}`;
    bundle.invoiceData.notes = `Revised invoice R${documentNumber} for order ${order.order_number}`;
  } else if (amendment) {
    bundle.invoiceData.notes = 'Archived copy of the original order';
  }
  const receiptPolicyLinks =
    includeReceiptPolicyLinks && bundle.order.receipt_eligible
      ? await resolveReceiptPolicyLinks(
          merchantSlug,
          merchant.trust_profile
        ).catch(() => undefined)
      : undefined;
  return {
    ...bundle,
    ...(receiptPolicyLinks ? { receiptPolicyLinks } : {}),
    order: { ...bundle.order, ...(amendment ? { amendment } : {}) },
  };
}
