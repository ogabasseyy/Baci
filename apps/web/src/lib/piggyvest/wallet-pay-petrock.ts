import 'server-only';
import { readWalletPayRecoveryRuntime } from './wallet-pay-runtime';
import { refundWalletPayment, walletPayDelivery } from './wallet-pay-service';

export type PetrockWalletRefundAnswer =
  | 'refund_owed'
  | 'duplicate'
  | 'none'
  | 'not_found'
  | 'conflict';

/**
 * Petrock definitely failed a check paid from the PiggyVest wallet: open its
 * refund in the wallet pay ledger (exactly once; only the poller holding the
 * lookup's lease, or none when no poller holds it), then send it. Sending is
 * best effort: an owed refund is retried by the wallet pay drain. Uses the
 * recovery runtime, so a refund is still owed and sent while new wallet
 * payments are switched off.
 */
export async function openPetrockImeiWalletRefund(input: {
  lookupId: string;
  leaseToken?: string | null;
}): Promise<PetrockWalletRefundAnswer> {
  const runtime = readWalletPayRecoveryRuntime();
  const answer = await walletPayDelivery(runtime).failPetrockImei(
    input.lookupId,
    input.leaseToken ?? null
  );
  if (answer.status === 'refund_owed' || answer.status === 'duplicate')
    await refundWalletPayment({
      runtime,
      paymentId: answer.operationId,
    }).catch(() => 'pending');
  return answer.status;
}
