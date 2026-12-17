import { z } from 'zod';
export const commissionPath = '/api/wallet/commissions';
export const commissionQueue = z.object({
  enabled: z.boolean(),
  items: z.array(
    z.object({
      id: z.uuid(),
      handle: z.string(),
      name: z.string(),
      requestedAt: z.string(),
      amount: z.int().nonnegative(),
      state: z.enum([
        'requested',
        'processing',
        'held',
        'paid',
        'failed',
        'rejected',
      ]),
      bank: z.string().nullable(),
      tail: z
        .string()
        .regex(/^\d{3}$/)
        .nullable(),
      orders: z.array(
        z.object({
          number: z.string().nullable(),
          amount: z.int().nonnegative(),
        })
      ),
    })
  ),
});
export type CommissionRow = z.infer<typeof commissionQueue>['items'][number];
export type CommissionAction = 'approve' | 'reject' | 'check';
export function commissionText(item: CommissionRow) {
  const money = (kobo: number) =>
    new Intl.NumberFormat('en-NG', {
      style: 'currency',
      currency: 'NGN',
    }).format(kobo / 100);
  return {
    approval:
      'Send the full commission from the business wallet to the verified account? Keep the Expense Profile funded for transfer fees.',
    title: `${item.name} @${item.handle} · ${money(item.amount)}`,
    destination: item.tail
      ? `${item.bank} •••${item.tail}`
      : 'Payout account required',
    orders: item.orders
      .map((o) => `${o.number ?? 'Order'} (${money(o.amount)})`)
      .join(', '),
    date: new Date(item.requestedAt).toLocaleDateString('en-NG'),
    reference: ['processing', 'paid', 'failed'].includes(item.state)
      ? `commission-${item.id}`
      : '',
  };
}
export function commissionCommand(
  item: CommissionRow,
  action: CommissionAction
) {
  return action === 'approve'
    ? { action, id: item.id, amount: item.amount }
    : { action, id: item.id };
}
export type CommissionQueue = z.infer<typeof commissionQueue>;
export async function loadCommissions(
  call: (body?: object) => Promise<unknown>,
  decision?: { item: CommissionRow; action: CommissionAction }
) {
  let notice = '';
  if (decision) {
    try {
      const { state } = z
        .object({
          state: z.enum([
            'processing',
            'paid',
            'failed',
            'rejected',
            'expense_unavailable',
            'source_unavailable',
          ]),
        })
        .parse(await call(commissionCommand(decision.item, decision.action)));
      notice = {
        expense_unavailable:
          'No transfer was sent. Check the PiggyVest Expense Profile and its balance for transfer fees, then approve again.',
        source_unavailable:
          'No transfer was sent. Check the PiggyVest business wallet and its balance, then approve again.',
        processing:
          'Awaiting PiggyVest confirmation. Use Check status. Do not send another payout.',
        paid: 'PiggyVest confirmed payment.',
        failed: 'Payment failed. Reconcile with PiggyVest before retrying.',
        rejected: 'Request rejected. Eligible commissions are available again.',
      }[state];
    } catch {
      notice =
        'Action unconfirmed. Check the latest status before trying again.';
    }
  }
  try {
    return { notice, queue: commissionQueue.parse(await call()) };
  } catch {
    return {
      notice: `${notice} Unable to load payouts. Refresh to retry.`,
      queue: null,
    };
  }
}
