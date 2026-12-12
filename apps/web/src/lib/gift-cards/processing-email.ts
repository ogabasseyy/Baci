import 'server-only';

import { getZeptoMailFromDomain, getZeptoMailToken } from '@/env';
import { isValidEmail } from '@/lib/zeptomail-email-address';
import { zeptoMailRequest } from '@/lib/zeptomail-transport';
import type { createGiftCardWorkerStore } from './petrock-worker-store';

export async function sendGiftCardProcessingEmail(
  id: string,
  store: Pick<
    ReturnType<typeof createGiftCardWorkerStore>,
    'claimProcessingEmail'
  >
) {
  const token = getZeptoMailToken();
  const fromDomain = getZeptoMailFromDomain();
  if (!token || !fromDomain)
    throw new Error('Processing email configuration is unavailable');

  const order = await store.claimProcessingEmail(id);
  if (!order || !isValidEmail(order.recipient)) return;
  if (order.needs_attention) {
    console.warn('[gift-card-pilot] Order still processing after five hours', {
      orderId: id,
    });
  }

  try {
    await zeptoMailRequest(
      'email',
      {
        from: { address: `orders@${fromDomain}`, name: 'Ogabassey Orders' },
        to: [{ email_address: { address: order.recipient } }],
        subject: 'Your Ogabassey gift card is still processing',
        textbody: `Your gift card order is taking longer than expected. We’ll email you when your code is ready or if we need to refund your order. Check your order: https://ogabassey.com/gift-cards/orders/${id}`,
        client_reference: `gift-card-processing:${id}:${new Date(order.reminder_at).getTime()}`,
      },
      token
    );
  } catch {
    throw new Error('Processing email dispatch could not be confirmed');
  }
}
