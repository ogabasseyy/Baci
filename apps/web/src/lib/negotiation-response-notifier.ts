import { normalizeNegotiationCustomerEmail } from '@baci/shared/lib';
import {
  notifyGuestNegotiationResponseByEmail,
  notifyNegotiationResponse,
} from '@/lib/negotiation-notifications';

interface NotifyNegotiationResponseWithFallbackParams {
  acceptedPrice?: number | null;
  currency?: string;
  customerEmail?: string | null;
  customerId?: string | null;
  itemName?: string | null;
  merchantId: string;
  negotiationId: string;
  negotiationType: 'single' | 'total';
  productSlug?: string | null;
  status: 'accepted' | 'rejected' | 'countered';
}

export type NegotiationResponseNotificationResult =
  | { notified: true; channel?: 'email' }
  | {
      notified: false;
      reason:
        | 'no_customer_email'
        | 'no_delivery_channel'
        | 'delivery_uncertain';
    };

export async function notifyNegotiationResponseWithFallback({
  acceptedPrice,
  currency = 'NGN',
  customerEmail,
  customerId,
  itemName,
  merchantId,
  negotiationId,
  negotiationType,
  productSlug,
  status,
}: NotifyNegotiationResponseWithFallbackParams): Promise<NegotiationResponseNotificationResult> {
  const normalizedCustomerEmail =
    normalizeNegotiationCustomerEmail(customerEmail);

  async function notifyByEmail(
    email: string
  ): Promise<NegotiationResponseNotificationResult> {
    const outcome = await notifyGuestNegotiationResponseByEmail({
      acceptedPrice,
      ...(currency !== 'NGN' ? { currency } : {}),
      email,
      itemName,
      merchantId,
      negotiationId,
      negotiationType,
      productSlug,
      status,
    });
    return outcome === 'unknown'
      ? { notified: false, reason: 'delivery_uncertain' }
      : { notified: true, channel: 'email' };
  }

  if (!customerId) {
    if (!normalizedCustomerEmail) {
      return { notified: false, reason: 'no_customer_email' };
    }

    return notifyByEmail(normalizedCustomerEmail);
  }

  let deliveryUncertain = false;
  try {
    const pushResult = await notifyNegotiationResponse(
      customerId,
      merchantId,
      negotiationType,
      status,
      negotiationId,
      itemName,
      acceptedPrice,
      productSlug,
      currency
    );

    deliveryUncertain = pushResult.deliveryOutcome === 'unknown';
    if (pushResult.sent > 0) {
      return { notified: true };
    }
  } catch (error) {
    console.error(
      'Push negotiation notification failed; falling back to email',
      {
        customerId,
        error,
        merchantId,
        negotiationId,
        negotiationType,
        status,
      }
    );
  }

  if (normalizedCustomerEmail) {
    try {
      return await notifyByEmail(normalizedCustomerEmail);
    } catch (error) {
      if (!deliveryUncertain) throw error;
      console.error(
        'Negotiation email fallback failed after uncertain push delivery',
        {
          merchantId,
          negotiationId,
          error,
        }
      );
    }
  }

  return {
    notified: false,
    reason: deliveryUncertain ? 'delivery_uncertain' : 'no_delivery_channel',
  };
}
