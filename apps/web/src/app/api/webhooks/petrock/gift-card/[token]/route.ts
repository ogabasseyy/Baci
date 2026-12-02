import { createHash, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { readBoundedJsonBody } from '@/lib/events/read-bounded-json-body';
import { reconcileGiftCardCallback } from '@/lib/gift-cards/petrock-reconciliation';

const feedbackSchema = z.object({
  reference_id: z.uuid(),
  // Mirrors the supplier ID accepted by record_gift_card_petrock_submission.
  order_id: z.string().regex(/^[A-Za-z0-9_-]{1,128}$/),
  status: z.enum(['success', 'rejected']),
});

export async function POST(
  request: Request,
  { params }: { params: Promise<{ token: string }> }
) {
  const { token } = await params;
  const expected = process.env.GIFT_CARD_PETROCK_CALLBACK_TOKEN;
  const tokenSchema = z.string().regex(/^[a-f0-9]{64}$/);
  if (
    !tokenSchema.safeParse(expected).success ||
    !tokenSchema.safeParse(token).success
  ) {
    return new Response(null, { status: 404 });
  }
  const digest = (value: string) => createHash('sha256').update(value).digest();
  if (!expected || !timingSafeEqual(digest(expected), digest(token))) {
    return new Response(null, { status: 404 });
  }

  const body = await readBoundedJsonBody(request, 96 * 1024);
  if (!body.ok) {
    return new Response(null, {
      status: body.reason === 'too_large' ? 413 : 400,
    });
  }
  const feedback = feedbackSchema.safeParse(body.body);
  if (!feedback.success) return new Response(null, { status: 400 });

  const { reference_id, order_id, status } = feedback.data;
  try {
    const outcome = await reconcileGiftCardCallback({
      orderId: reference_id,
      providerOrderId: order_id,
      status: status === 'success' ? 'success' : 'reject',
    });
    if (outcome.status === 'pending' || outcome.status === 'review') {
      return new Response(null, { status: 503 });
    }
    return new Response(null, { status: 200 });
  } catch {
    return new Response(null, { status: 503 });
  }
}
