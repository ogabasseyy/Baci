import 'server-only';
import { z } from 'zod';
import { createJumiaDeadlineClock } from './jumia-deadline-clock';
import type { createJumiaWebOrderExpoSettlement } from './web-order-expo-settlement';
import type { runJumiaWebOrderSync } from './web-order-sync';
import {
  isBoundedJumiaStorageKey,
  isJumiaOrderUuid,
} from './web-order-sync-selection';

type ClaimOrderNotification = Parameters<
  typeof runJumiaWebOrderSync
>[1]['claimOrderNotification'];

export async function settleJumiaClaimOnce(
  claim: Awaited<ReturnType<ClaimOrderNotification>>,
  signal: AbortSignal
) {
  if (signal.aborted) return false;
  if (claim?.status === 'delivered' || claim?.status === 'no-reachable-devices')
    return true;
  if (claim?.status !== 'claimed') return false;
  const outcome = await claim.sendAndRecordOnce(signal);
  return (
    !signal.aborted && (outcome === true || outcome === 'no-reachable-devices')
  );
}

type Binding = Readonly<{
  p_lease_id: string;
  p_order_id: string;
  p_baci_order_id: string;
}>;
type ReceiptRequest<Attempt extends string | null> = Binding &
  Readonly<{ p_attempt_id: Attempt }>;
type ReceiptOperation =
  | [operation: 'notification_claim', args: ReceiptRequest<null>]
  | [operation: 'notification_confirm', args: ReceiptRequest<string>];

type Ports = Readonly<{
  expoTerminal?: ReturnType<typeof createJumiaWebOrderExpoSettlement>;
  /** Bind the signed operation, lease, external order and canonical order to
   * these exact RPC args. Return only the decoded response to this one call. */
  write_jumia_order_scheduler_notification: (
    ...call: [...ReceiptOperation, signal: AbortSignal]
  ) => Promise<unknown>;
  /** Synthetic sender only. Literal true is an affirmative send receipt. */
  sendNotification: (
    scope: Readonly<{
      leaseId: string;
      jumiaOrderId: string;
      canonicalId: string;
    }>,
    signal: AbortSignal
  ) => Promise<unknown>;
}>;

const deliveryReceipt = z.strictObject({ status: z.literal('delivered') });
const MAX_TIMER_MS = 2_147_483_647;
const claimReceipt = z.discriminatedUnion('status', [
  deliveryReceipt,
  z.strictObject({
    status: z.literal('claimed'),
    attemptId: z.custom<string>(isJumiaOrderUuid),
    expiresAt: z.int(),
  }),
]);

async function waitForReceipt(
  signal: AbortSignal,
  start: () => Promise<unknown>
): Promise<unknown> {
  const interrupted = Promise.withResolvers<null>();
  const onAbort = () => interrupted.resolve(null);
  signal.addEventListener('abort', onAbort, { once: true });
  try {
    if (signal.aborted) return null;
    // Releasing the caller does not undo a send or a committed RPC. The
    // persistent claim (and its consumed closure) still prevents replay.
    return await Promise.race([start(), interrupted.promise]);
  } finally {
    signal.removeEventListener('abort', onAbort);
  }
}

/** No in-process decision may replay a durable RPC reservation. */
export function createJumiaWebOrderNotificationDelivery({
  write_jumia_order_scheduler_notification: writeReceipt,
  sendNotification,
  expoTerminal,
}: Ports): ClaimOrderNotification {
  return async (leaseId, jumiaOrderId, canonicalId, claimSignal) => {
    if (
      claimSignal.aborted ||
      !isJumiaOrderUuid(leaseId) ||
      !isBoundedJumiaStorageKey(jumiaOrderId) ||
      !isJumiaOrderUuid(canonicalId)
    )
      return null;

    const binding = {
      p_lease_id: leaseId,
      p_order_id: jumiaOrderId,
      p_baci_order_id: canonicalId,
    };

    try {
      const now = createJumiaDeadlineClock();
      const raw = await waitForReceipt(claimSignal, () =>
        writeReceipt(
          'notification_claim',
          Object.freeze({ ...binding, p_attempt_id: null }),
          claimSignal
        )
      );
      if (claimSignal.aborted) return null;
      if (raw === null && expoTerminal) {
        const recorded = await waitForReceipt(claimSignal, () =>
          expoTerminal.read({ leaseId, jumiaOrderId, canonicalId }, claimSignal)
        );
        if (claimSignal.aborted) return null;
        if (recorded === true) return { status: 'delivered' };
        return recorded === 'no-reachable-devices'
          ? { status: 'no-reachable-devices' }
          : null;
      }
      const receipt = claimReceipt.safeParse(raw);
      if (!receipt.success) return null;
      if (receipt.data.status === 'delivered') return receipt.data;

      const { attemptId, expiresAt } = receipt.data;
      if (now() >= expiresAt) return null;
      let consumed = false;

      return {
        status: 'claimed',
        async sendAndRecordOnce(sendSignal) {
          if (consumed) return false;
          consumed = true;
          const remaining = Math.floor(expiresAt - now());
          if (claimSignal.aborted || sendSignal.aborted || remaining < 1)
            return false;
          const deadline = new AbortController();
          const signal = AbortSignal.any([
            claimSignal,
            sendSignal,
            deadline.signal,
          ]);
          const timer = setTimeout(
            () => deadline.abort(),
            Math.min(remaining, MAX_TIMER_MS)
          );
          const isLive = () => !signal.aborted && now() < expiresAt;

          try {
            if (!isLive()) return false;
            if (expoTerminal) {
              const outcome = await waitForReceipt(signal, () =>
                expoTerminal.sendClaimed(
                  Object.freeze({
                    leaseId,
                    jumiaOrderId,
                    canonicalId,
                    attemptId,
                    expiresAt,
                  }),
                  signal
                )
              );
              return (outcome === true || outcome === 'no-reachable-devices') &&
                isLive()
                ? outcome
                : false;
            }
            const acknowledged = await waitForReceipt(signal, () =>
              sendNotification(
                Object.freeze({ leaseId, jumiaOrderId, canonicalId }),
                signal
              )
            );
            if (acknowledged !== true || !isLive()) return false;

            const confirmed = await waitForReceipt(signal, () =>
              writeReceipt(
                'notification_confirm',
                Object.freeze({ ...binding, p_attempt_id: attemptId }),
                signal
              )
            );
            return isLive() && deliveryReceipt.safeParse(confirmed).success;
          } catch {
            // A missing send or confirmation acknowledgment permits no retry.
            return false;
          } finally {
            clearTimeout(timer);
            deadline.abort();
          }
        },
      };
    } catch {
      // The storage write may have committed before its acknowledgment was lost.
      return null;
    }
  };
}
