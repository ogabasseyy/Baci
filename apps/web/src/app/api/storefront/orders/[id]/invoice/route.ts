import {
  type ReceiptOrder,
  selectPreferredOrderPaymentAccount,
} from '@baci/shared';
import { type NextRequest, NextResponse } from 'next/server';
import {
  buildImmediateInvoiceMerchant,
  type ImmediateInvoiceMerchantRow,
} from '@/lib/build-immediate-invoice-merchant';
import { buildPdfContentDisposition } from '@/lib/download-filename';
import {
  buildImmediateInvoiceShippingAddress,
  getImmediateInvoiceDueDate,
} from '@/lib/immediate-order/order-item-primitives';
import {
  buildAssuranceReceiptItem,
  sumAssuranceFees,
} from '@/lib/insurance-assurance-line';
import { resolveInvoiceStoreUrl } from '@/lib/invoice-store-url';
import { logger } from '@/lib/logger';
import { createRateLimitResponse } from '@/lib/rate-limit';
import { receiptPdfUnavailableResponse } from '@/lib/receipt-html-to-pdf';
import {
  generateReceiptBlob,
  resolveReceiptLogoDataUri,
} from '@/lib/receipt-pdf-generator';
import { createAnonClient } from '@/lib/supabase/anon';
import {
  storefrontGuestInvoiceParamsSchema,
  storefrontGuestInvoiceQuerySchema,
} from '@/schemas/storefront-guest-invoice';
import { mapTrackingPaymentAccounts } from '../map-tracking-payment-accounts';
import { checkGuestInvoiceRateLimit } from './guest-invoice-rate-limit';

const PUBLIC_MERCHANT_INVOICE_COLUMNS =
  'id, slug, business_name, business_type, logo_url, phone, support_email, support_phone, business_address, registered_address, cac_rc_number, tax_identification_number, legal_entity_name, brand_colors, vat_registration_status, vat_rate, bank_code, bank_account_number, bank_name, bank_account_name, social_media, pages';

const PROFORMA_ALLOWED_PAYMENT_STATUSES = new Set(['unpaid', 'pending']);

interface TrackingOrderItemRow {
  product_name?: string | null;
  name?: string | null;
  variant_name?: string | null;
  condition?: string | null;
  quantity?: number | null;
  price?: number | null;
  assurance_fee?: number | null;
  line_extension_amount?: number | null;
}

interface TrackingOrderRow {
  id: string;
  order_number: string;
  merchant_id: string;
  created_at: string;
  currency?: string | null;
  subtotal?: number | null;
  shipping_cost?: number | null;
  gift_wrapping_fee?: number | null;
  discount_amount?: number | null;
  tax_amount?: number | null;
  total?: number | null;
  amount_paid?: number | null;
  wallet_ledger_used?: number | null;
  savings_ledger_used?: number | null;
  payment_status?: string | null;
  shipping_status?: string | null;
  payment_method?: string | null;
  customer_name?: string | null;
  billing_company_name?: string | null;
  customer_email?: string | null;
  customer_phone?: string | null;
  shipping_address?: ReceiptOrder['shipping_address'];
  items?: unknown;
  payment_accounts?: unknown;
}

function toNumber(value: unknown, fallback = 0): number {
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : fallback;
}

function isCancelledStatus(value: string | null | undefined): boolean {
  const normalized = (value ?? '').trim().toLowerCase();
  return normalized === 'cancelled' || normalized === 'canceled';
}

function normalizeItems(rawItems: unknown): ReceiptOrder['items'] {
  if (!Array.isArray(rawItems)) return [];
  // Guest tracking exposes a reduced item projection. SKU and fulfillment
  // identifiers stay on the authenticated order-document path.
  const items = rawItems.map((entry) => {
    const item = (entry ?? {}) as TrackingOrderItemRow;
    const quantity = Math.max(1, toNumber(item.quantity, 1));
    const price = toNumber(item.price, 0);
    const assuranceFee = Math.max(0, toNumber(item.assurance_fee, 0));
    const explicitExtension =
      item.line_extension_amount != null &&
      Number.isFinite(Number(item.line_extension_amount))
        ? Number(item.line_extension_amount)
        : undefined;
    const productAmount = Math.round(price * quantity * 100);
    const hasBundledPremium =
      assuranceFee > 0 &&
      explicitExtension !== undefined &&
      Math.round(explicitExtension * 100) ===
        productAmount + Math.round(assuranceFee * 100);
    const lineExtensionAmount = hasBundledPremium
      ? productAmount / 100
      : explicitExtension;
    return {
      product_name: item.product_name || item.name || 'Item',
      variant_name: item.variant_name ?? null,
      condition: item.condition ?? null,
      quantity,
      price,
      assurance_fee: assuranceFee,
      ...(lineExtensionAmount !== undefined
        ? { line_extension_amount: lineExtensionAmount }
        : {}),
    };
  });
  const assuranceTotal = sumAssuranceFees(items);
  return assuranceTotal > 0
    ? [...items, buildAssuranceReceiptItem(assuranceTotal)]
    : items;
}

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const parsedParams = storefrontGuestInvoiceParamsSchema.safeParse(
    await params
  );
  const { searchParams } = new URL(request.url);
  const parsedQuery = storefrontGuestInvoiceQuerySchema.safeParse({
    merchant_slug: searchParams.get('merchant_slug') ?? '',
    token: searchParams.get('token') ?? '',
  });

  if (!parsedParams.success || !parsedQuery.success) {
    return NextResponse.json({ error: 'Invalid request' }, { status: 400 });
  }

  const { id } = parsedParams.data;
  const { merchant_slug: merchantSlug, token } = parsedQuery.data;

  const rateLimit = await checkGuestInvoiceRateLimit(request, id);
  if (!rateLimit.allowed) {
    return createRateLimitResponse(
      rateLimit.limit,
      rateLimit.remaining,
      rateLimit.resetTime
    );
  }

  try {
    const anon = createAnonClient();
    const { data: orders, error: trackingError } = await anon.rpc(
      'get_order_tracking',
      {
        p_merchant_slug: merchantSlug,
        p_order_id: null,
        p_order_number: null,
        p_email: null,
        p_tracking_token: token,
      }
    );

    const order = (
      Array.isArray(orders) ? orders[0] : null
    ) as TrackingOrderRow | null;

    if (trackingError || !order || order.id !== id) {
      return NextResponse.json({ error: 'Order not found' }, { status: 404 });
    }

    const paymentStatus = (order.payment_status ?? 'unpaid')
      .trim()
      .toLowerCase();
    const paymentMethod = (order.payment_method ?? '').trim().toLowerCase();
    const total = toNumber(order.total, 0);
    const amountPaid = Math.max(0, toNumber(order.amount_paid, 0));
    const ledgerCredits =
      Math.max(0, toNumber(order.wallet_ledger_used, 0)) +
      Math.max(0, toNumber(order.savings_ledger_used, 0));
    const creditedAmount = Math.max(amountPaid, ledgerCredits);
    const balance = Math.max(0, total - creditedAmount);

    if (
      paymentMethod !== 'invoice' ||
      !PROFORMA_ALLOWED_PAYMENT_STATUSES.has(paymentStatus) ||
      isCancelledStatus(order.payment_status) ||
      isCancelledStatus(order.shipping_status) ||
      creditedAmount > 0 ||
      balance <= 0
    ) {
      return NextResponse.json(
        {
          error: 'Proforma invoice is not available for this order',
          code: 'INVOICE_NOT_AVAILABLE',
        },
        { status: 409 }
      );
    }

    const { data: merchantRow, error: merchantError } = await anon
      .from('merchants')
      .select(PUBLIC_MERCHANT_INVOICE_COLUMNS)
      .eq('id', order.merchant_id)
      .maybeSingle();

    if (
      merchantError ||
      !merchantRow ||
      (merchantRow.slug ?? '').trim().toLowerCase() !==
        merchantSlug.trim().toLowerCase()
    ) {
      return NextResponse.json({ error: 'Store not found' }, { status: 404 });
    }

    const currency = order.currency || 'NGN';
    const receiptMerchant = buildImmediateInvoiceMerchant(
      merchantRow as ImmediateInvoiceMerchantRow,
      currency
    );

    let logoDataUri: string | null = null;
    try {
      logoDataUri = await resolveReceiptLogoDataUri(receiptMerchant);
    } catch (logoError) {
      logger.warn({
        message:
          'Failed to resolve guest proforma invoice logo; using fallback PDF branding',
        orderId: id,
        error: logoError,
      });
    }

    const virtualAccount =
      selectPreferredOrderPaymentAccount(
        mapTrackingPaymentAccounts(order.payment_accounts),
        new Date()
      ) || null;
    const dueDate =
      virtualAccount?.expires_at ||
      getImmediateInvoiceDueDate({
        created_at: order.created_at,
      }).toISOString();

    const receiptOrder: ReceiptOrder = {
      order_number: order.order_number,
      created_at: order.created_at,
      currency,
      subtotal: toNumber(order.subtotal, total),
      shipping_fee: toNumber(order.shipping_cost, 0),
      gift_wrapping_fee: Math.max(0, toNumber(order.gift_wrapping_fee, 0)),
      tax_amount: toNumber(order.tax_amount, 0),
      discount_amount: toNumber(order.discount_amount, 0),
      total,
      amount_paid: creditedAmount,
      balance,
      payment_status: order.payment_status || 'unpaid',
      payment_method: order.payment_method || 'invoice',
      billing_company_name: order.billing_company_name ?? null,
      customer_name: order.customer_name || 'Customer',
      customer_email: order.customer_email || '',
      customer_phone: order.customer_phone ?? null,
      shipping_address: buildImmediateInvoiceShippingAddress(
        order.shipping_address as Parameters<
          typeof buildImmediateInvoiceShippingAddress
        >[0]
      ),
      items: normalizeItems(order.items),
      virtual_account: virtualAccount
        ? {
            account_name:
              virtualAccount.account_name || order.customer_name || 'Customer',
            account_number: virtualAccount.account_number,
            bank_name: virtualAccount.bank_name || 'Bank Transfer',
          }
        : null,
    };

    const blob = await generateReceiptBlob(receiptOrder, receiptMerchant, {
      storeUrl: await resolveInvoiceStoreUrl(merchantSlug),
      documentKind: 'proforma_invoice',
      dueDate,
      logoDataUri,
    });

    return new NextResponse(blob, {
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': buildPdfContentDisposition(
          'proforma',
          order.order_number
        ),
        'Cache-Control': 'private, no-store',
        'Referrer-Policy': 'no-referrer',
      },
    });
  } catch (error) {
    const unavailable = receiptPdfUnavailableResponse(error);
    if (unavailable) return unavailable;
    logger.error({
      message: 'Unexpected guest proforma invoice download error',
      orderId: id,
      error,
    });
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}
