import { getCronSecret } from '@/env';
import { hasValidCronSecret } from '@/lib/cron-secret-auth';
import { reconcileGiftCardPilotOrder } from '@/lib/gift-cards/petrock-reconciliation';
import { giftCardOrderIdSchema } from '@/schemas/gift-card-order';

export const maxDuration = 60;

export async function GET(request: Request) {
  if (!hasValidCronSecret(request.headers, getCronSecret())) {
    return Response.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const orderId = process.env.GIFT_CARD_PILOT_ORDER_ID;
  if (!orderId) return Response.json({ status: 'idle' });
  if (!giftCardOrderIdSchema.safeParse(orderId).success) {
    return Response.json(
      { status: 'configuration_unavailable' },
      { status: 503 }
    );
  }

  try {
    const result = await reconcileGiftCardPilotOrder(orderId);
    const failed =
      result.status === 'configuration_unavailable' ||
      result.status === 'review' ||
      result.status === 'submission_unknown';
    return Response.json(
      { status: result.status },
      { status: failed ? 503 : 200 }
    );
  } catch {
    console.error('[gift-card-pilot] Scheduled reconciliation failed');
    return Response.json({ status: 'unavailable' }, { status: 503 });
  }
}
