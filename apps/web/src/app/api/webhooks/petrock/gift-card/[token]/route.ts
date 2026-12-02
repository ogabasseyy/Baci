import { createHash, timingSafeEqual } from 'node:crypto';
import { readBoundedJsonBody } from '@/lib/events/read-bounded-json-body';
import { reconcileGiftCardCallback } from '@/lib/gift-cards/petrock-reconciliation';

import { petrockGiftCardCallbackContract } from '@/schemas/petrock-gift-card-callback';

export async function POST(
  request: Request,
  { params }: { params: Promise<{ token: string }> }
) {
  const { token } = await params;
  const expected = process.env.GIFT_CARD_PETROCK_CALLBACK_TOKEN;
  if (
    !petrockGiftCardCallbackContract.token.safeParse(expected).success ||
    !petrockGiftCardCallbackContract.token.safeParse(token).success
  ) {
    return new Response(null, { status: 404 });
  }
  const digest = (value: string) => createHash('sha256').update(value).digest();
  if (!expected || !timingSafeEqual(digest(expected), digest(token))) {
    return new Response(null, { status: 404 });
  }

  const body = await readBoundedJsonBody(request, 96 * 1024);
  if (!body.ok) {
    if (body.reason === 'read_failed') {
      return new Response(null, { status: 503 });
    }
    return new Response(null, {
      status: body.reason === 'too_large' ? 413 : 400,
    });
  }
  const feedback = petrockGiftCardCallbackContract.payload.safeParse(body.body);
  if (!feedback.success) return new Response(null, { status: 400 });

  const { reference_id, order_id, status } = feedback.data;
  try {
    const outcome = await reconcileGiftCardCallback({
      orderId: reference_id,
      providerOrderId: order_id,
      status,
    });
    if (outcome.status === 'configuration_unavailable') {
      console.error('[gift-card-petrock-callback] Invalid configuration');
      return new Response(null, { status: 424 });
    }
    if (outcome.status === 'not_found' || outcome.status === 'not_pollable') {
      console.warn(
        '[gift-card-petrock-callback] Unmatched pilot callback',
        outcome.status
      );
    }
    if (outcome.status === 'submission_unknown') {
      console.warn(
        '[gift-card-petrock-callback] Submission needs reconciliation'
      );
      return new Response(null, { status: 503 });
    }
    if (
      outcome.status === 'pending' ||
      (outcome.status === 'review' && outcome.reason === 'poll_unverified')
    ) {
      return new Response(null, { status: 503 });
    }
    if (outcome.status === 'review') {
      console.warn(
        '[gift-card-petrock-callback] Settlement requires review',
        outcome.reason
      );
    }
    return new Response(null, { status: 200 });
  } catch {
    console.warn('[gift-card-petrock-callback] Reconciliation failed');
    return new Response(null, { status: 503 });
  }
}
