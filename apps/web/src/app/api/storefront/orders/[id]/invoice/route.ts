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
import { logger } from '@/lib/logger';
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

const PUBLIC_MERCHANT_INVOICE_COLUMNS =
  'id, slug, business_name, business_type, logo_url, phone, support_email, support_phone, business_address, registered_address, cac_rc_number, tax_identification_number, legal_entity_name, brand_colors, vat_registration_status, vat_rate, bank_code, bank_account_number, bank_name, bank_account_name, social_media, pages';

interface TrackingOrderItemRow {
  product_name?: string | null;
  name?: string | null;
  variant_name?: string | null;
  condition?: string | null;
  quantity?: number | null;
  price?: number | null;
  assurance_fee?: number | null;
}

interface TrackingOrderRow {
  id: string;
  order_number: string;
  merchant_id: string;
  created_at: string;
  currency?: string | null;
  subtotal?: number | null;
  shipping_cost?: number | null;
  discount_amount?: number | null;
  tax_amount?: number | null;
  total?: number | null;
  amount_paid?: number | null;
  payment_status?: string | null;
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

function normalizeItems(rawItems: unknown): ReceiptOrder['items'] {
  if (!Array.isArray(rawItems)) return [];
  return rawItems.map((entry) => {
    const item = (entry ?? {}) as TrackingOrderItemRow;
    return {
      product_name: item.product_name || item.name || 'Item',
      variant_name: item.variant_name ?? null,
      condition: item.condition ?? null,
      quantity: Math.max(1, toNumber(item.quantity, 1)),
      price: toNumber(item.price, 0),
      assurance_fee: toNumber(item.assurance_fee, 0),
    };
  });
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
    merchant_slug:
      searchParams.get('merchant_slug') ?? searchParams.get('slug') ?? '',
    token:
      searchParams.get('token') ?? searchParams.get('tracking_token') ?? '',
  });

  if (!parsedParams.success || !parsedQuery.success) {
    return NextResponse.json({ error: 'Invalid request' }, { status: 400 });
  }

  const { id } = parsedParams.data;
  const { merchant_slug: merchantSlug, token } = parsedQuery.data;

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
    if (
      paymentMethod !== 'invoice' ||
      paymentStatus === 'paid' ||
      paymentStatus === 'cancelled'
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

    if (merchantError || !merchantRow) {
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

    const total = toNumber(order.total, 0);
    const amountPaid = toNumber(order.amount_paid, 0);
    const virtualAccount =
      selectPreferredOrderPaymentAccount(
        mapTrackingPaymentAccounts(order.payment_accounts),
        new Date()
      ) || null;

    const receiptOrder: ReceiptOrder = {
      order_number: order.order_number,
      created_at: order.created_at,
      currency,
      subtotal: toNumber(order.subtotal, total),
      shipping_fee: toNumber(order.shipping_cost, 0),
      tax_amount: toNumber(order.tax_amount, 0),
      discount_amount: toNumber(order.discount_amount, 0),
      total,
      amount_paid: amountPaid,
      balance: Math.max(0, total - amountPaid),
      payment_status: order.payment_status || 'unpaid',
      payment_method: order.payment_method || 'invoice',
      customer_name: order.customer_name || 'Customer',
      billing_company_name: order.billing_company_name ?? null,
      customer_email: order.customer_email || '',
      customer_phone: order.customer_phone ?? null,
      shipping_address: order.shipping_address ?? null,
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
      documentKind: 'proforma_invoice',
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
