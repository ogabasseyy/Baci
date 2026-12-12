import 'server-only';

import { isValidEmail } from '@/lib/zeptomail-email-address';
import {
  ZEPTOMAIL_REQUEST_NOT_SENT_CODE,
  zeptoMailRequest,
} from '@/lib/zeptomail-transport';
import { getGiftCardEmailConfig } from './email-config';
import type { createGiftCardWorkerStore } from './petrock-worker-store';
import { readGiftCardVoucher } from './voucher-evidence';

type VoucherEmailStore = Pick<
  ReturnType<typeof createGiftCardWorkerStore>,
  'claimVoucherEmail' | 'finishVoucherEmail'
>;

export async function sendGiftCardVoucherEmail(
  id: string,
  store: VoucherEmailStore,
  evidenceKey: string
) {
  const config = getGiftCardEmailConfig(id);
  if (!config) throw new Error('Voucher email configuration is unavailable');

  const order = await store.claimVoucherEmail(id);
  if (!order) return;

  const voucher = readGiftCardVoucher(order.sealed_replay, id, evidenceKey);
  if (!voucher || !isValidEmail(order.recipient)) {
    await store.finishVoucherEmail(id, 'needs_review');
    return;
  }

  try {
    await zeptoMailRequest(
      'email',
      {
        from: config.from,
        to: [{ email_address: { address: order.recipient } }],
        subject: 'Your Ogabassey gift card is ready',
        textbody: `Your gift card code is ${voucher}. View your order: ${config.orderUrl}`,
        client_reference: `gift-card-voucher:${id}`,
      },
      config.token
    );
  } catch (error) {
    const notSent =
      error instanceof Error &&
      'code' in error &&
      error.code === ZEPTOMAIL_REQUEST_NOT_SENT_CODE;
    await store.finishVoucherEmail(id, notSent ? 'pending' : 'needs_review');
    throw new Error('Voucher email dispatch could not be confirmed');
  }
  await store.finishVoucherEmail(id, 'sent');
}
