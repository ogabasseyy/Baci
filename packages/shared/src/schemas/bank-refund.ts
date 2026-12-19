import { z } from 'zod';
export const bankRefundPath = '/api/storefront/customer/wallet/bank-refund';
export const bankRefundStatus = z.object({
  state: z.enum([
    'available',
    'review',
    'approved',
    'processing',
    'paid',
    'failed',
    'declined',
    'blocked',
  ]),
});
export const bankRefundItems = z.object({
  items: z.array(
    bankRefundStatus.extend({
      id: z.string().min(1),
      amount: z.int().positive(),
      date: z.iso.date(),
    })
  ),
});
export type BankRefundItem = z.infer<typeof bankRefundItems>['items'][number];
export const bankRefundInfo =
  'Only unused bank deposits qualify. For savings, return the principal to your main wallet first. Each request is reviewed.';
export function bankRefundView(
  { state, id, amount, date }: BankRefundItem,
  account: string,
  pin: string
) {
  const title =
    '₦' +
    (amount / 100).toLocaleString('en-NG', { minimumFractionDigits: 2 }) +
    ' · ' +
    date;
  const message = {
    available: '',
    review: 'Under review',
    approved: 'Approved for your verified account',
    processing: 'Processing. Check again later.',
    paid: 'Refund paid',
    failed: 'Refund failed. Contact support.',
    declined: 'Request declined. Contact support.',
    blocked: 'Check your account and PIN, then try again.',
  }[state];
  const label =
    state === 'available'
      ? 'Request refund'
      : state === 'approved'
        ? 'Confirm refund'
        : state === 'processing' || state === 'review'
          ? 'Check status'
          : null;
  const body =
    state === 'approved'
      ? { action: 'confirm', id, account, pin }
      : { action: state === 'available' ? 'request' : 'check', id };
  const ready =
    state !== 'approved' || (/^\d{10}$/.test(account) && /^\d{4,6}$/.test(pin));
  return { title, message, label, body, ready };
}
