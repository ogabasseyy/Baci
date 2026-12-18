import { isVerifiedSettlementPaymentStatus } from '@baci/shared/contracts';
import { type NextRequest, NextResponse } from 'next/server';
import { logger } from '@/lib/logger';
import { getOrderNumberLookupCandidates } from '@/lib/order-number-lookup';
import { loadTrackingAmendment } from '@/lib/orders/paid-order-amendment-document';
import { createAnonClient } from '@/lib/supabase/anon';
import {
  trackOrderEmailSchema,
  trackOrderTokenSchema,
} from '@/schemas/track-order';
import { fetchOrderInventoryProof } from '../[id]/fetch-inventory-proof';
import {
  buildTrackedOrderResponse,
  type TrackedOrder,
} from './tracked-order-response';

// Unauthenticated order tracking endpoint.
// The get_order_tracking RPC is SECURITY DEFINER (bypasses table-level RLS).
// Access control is enforced by the function's internal WHERE clauses:
// - Token-based lookup: requires only possession of a valid tracking token
// - Email-based lookup: requires matching email + order_id/order_number
// PII (email, phone) is masked by the API route before returning to the client.

// GET - Track order by tracking token, or by order number/ID + email
export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const trackingToken = searchParams.get('token');
    const orderNumber = searchParams.get('order_number');
    const orderId = searchParams.get('order_id');
    const email = searchParams.get('email');
    const merchantSlug =
      searchParams.get('merchant_slug') || searchParams.get('slug');

    // Validate input based on mode
    let validatedMerchantSlug: string;
    let validatedToken: string | null = null;
    let validatedOrderId: string | null = null;
    let validatedOrderNumber: string | null = null;
    let validatedEmail: string | null = null;

    if (trackingToken) {
      const parsed = trackOrderTokenSchema.safeParse({
        token: trackingToken ?? undefined,
        merchant_slug: merchantSlug ?? undefined,
      });
      if (!parsed.success) {
        return NextResponse.json(
          {
            error: 'Invalid input',
            details: parsed.error.flatten().fieldErrors,
          },
          { status: 400 }
        );
      }
      validatedMerchantSlug = parsed.data.merchant_slug;
      validatedToken = parsed.data.token;
    } else {
      const parsed = trackOrderEmailSchema.safeParse({
        order_number: orderNumber ?? undefined,
        order_id: orderId ?? undefined,
        email: email ?? undefined,
        merchant_slug: merchantSlug ?? undefined,
      });
      if (!parsed.success) {
        return NextResponse.json(
          {
            error: 'Invalid input',
            details: parsed.error.flatten().fieldErrors,
          },
          { status: 400 }
        );
      }
      validatedMerchantSlug = parsed.data.merchant_slug;
      validatedOrderId = parsed.data.order_id ?? null;
      validatedOrderNumber = parsed.data.order_number ?? null;
      validatedEmail = parsed.data.email;
    }

    const supabase = createAnonClient();

    const orderNumberCandidates =
      validatedToken || validatedOrderId || !validatedOrderNumber
        ? [validatedOrderNumber]
        : getOrderNumberLookupCandidates(validatedOrderNumber);

    let error: { code?: string } | null = null;
    let order: TrackedOrder | null = null;

    for (const candidateOrderNumber of orderNumberCandidates) {
      const result = await supabase.rpc('get_order_tracking', {
        p_merchant_slug: validatedMerchantSlug,
        p_order_id: validatedOrderId,
        p_order_number: candidateOrderNumber || null,
        p_email: validatedEmail,
        p_tracking_token: validatedToken,
      });

      if (result.error) {
        error = result.error;
        break;
      }

      const matchedOrder = Array.isArray(result.data)
        ? (result.data[0] as TrackedOrder | undefined)
        : null;

      if (matchedOrder) {
        order = matchedOrder;
        break;
      }
    }

    if (error || !order) {
      logger.error({
        message: 'Track order error',
        code: error?.code ?? 'NOT_FOUND',
      });
      return NextResponse.json(
        { error: 'Order not found. Please check your order number and email.' },
        { status: 404 }
      );
    }

    const trackedAmendment = await loadTrackingAmendment(
      supabase,
      order.id,
      validatedMerchantSlug,
      validatedToken,
      validatedEmail
    );

    if (trackedAmendment?.projection) {
      Object.assign(order, trackedAmendment.projection.order, {
        items: trackedAmendment.projection.items,
      });
    }

    const inventoryConfirmed = isVerifiedSettlementPaymentStatus(
      order.payment_status
    )
      ? await fetchOrderInventoryProof(
          supabase,
          order.id,
          validatedToken,
          validatedEmail
        ).catch(() => false)
      : false;

    // Token-based lookups may return PII; email lookups return masked data.
    return NextResponse.json(
      buildTrackedOrderResponse(
        order,
        trackedAmendment?.amendment,
        !validatedToken,
        inventoryConfirmed
      )
    );
  } catch (error) {
    logger.error({ message: 'Error tracking order', error });
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}
