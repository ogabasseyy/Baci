import { PILOT_PRODUCT_ID } from './get-pilot-gift-card-offer';
import type {
  GiftCardCallback,
  GiftCardWorkerDependencies,
} from './petrock-worker';

type GiftCardPollDependencies = Pick<
  GiftCardWorkerDependencies,
  'read' | 'poll' | 'recordResult' | 'seal'
>;

export async function reconcileGiftCardOrder(
  orderId: string,
  deps: GiftCardPollDependencies,
  callback?: GiftCardCallback
) {
  const order = await deps.read(orderId);
  if (!order) return { status: 'not_found' };

  // Claim and placement are separate from persisting the supplier receipt.
  if (callback && (order.status === 'paid' || order.status === 'submitting')) {
    return { status: 'pending' };
  }
  if (callback && order.status === 'submission_unknown') {
    return { status: 'submission_unknown' };
  }
  if (
    callback &&
    order.providerOrderId &&
    callback.providerOrderId !== order.providerOrderId
  ) {
    return { status: 'review', reason: 'order_mismatch' };
  }
  if (
    callback &&
    order.providerOrderId &&
    (order.status === 'fulfilled' || order.status === 'refunded')
  ) {
    const settledStatus = order.status === 'fulfilled' ? 'success' : 'reject';
    return settledStatus === callback.status
      ? { status: 'already_settled' }
      : { status: 'review', reason: 'status_mismatch' };
  }
  if (order.status !== 'submitted' || !order.providerOrderId) {
    return { status: 'not_pollable' };
  }
  const reply = await deps.poll(order.providerOrderId);
  if (!reply.ok) {
    return {
      status: 'review',
      reason:
        reply.kind === 'invalid_response'
          ? 'invalid_status_response'
          : 'poll_unverified',
    };
  }
  if (reply.data.orderUuid !== order.providerOrderId) {
    return { status: 'review', reason: 'order_mismatch' };
  }
  const { referenceId, status, replay } = reply.data;
  if (referenceId !== undefined && referenceId !== order.id) {
    return { status: 'review', reason: 'reference_mismatch' };
  }
  if (status !== 'success' && status !== 'reject') return { status: 'pending' };
  if (callback && callback.status !== status) {
    return { status: 'review', reason: 'status_mismatch' };
  }
  if (status === 'success') {
    if (
      reply.data.legacyPlayStationSuccess &&
      order.productId !== PILOT_PRODUCT_ID
    ) {
      return { status: 'review', reason: 'invalid_status_response' };
    }
    if (referenceId === undefined && !reply.data.legacyPlayStationSuccess) {
      return { status: 'review', reason: 'missing_reference' };
    }
  }
  if (
    typeof replay !== 'string' ||
    (status === 'success' && !replay.trim()) ||
    Buffer.byteLength(replay, 'utf8') > 65536
  ) {
    return { status: 'review', reason: 'invalid_replay' };
  }
  await deps.recordResult(
    order.id,
    order.providerOrderId,
    status,
    deps.seal(replay, order.id)
  );
  return { status: 'captured', providerStatus: status, replay: '[redacted]' };
}
