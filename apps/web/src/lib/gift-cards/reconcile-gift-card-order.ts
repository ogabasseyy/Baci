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

  // A terminal callback can arrive before placement persists its receipt.
  if (callback && order.status === 'submitting') {
    return { status: 'pending' };
  }

  if (
    callback &&
    order.providerOrderId === callback.providerOrderId &&
    ((order.status === 'fulfilled' && callback.status === 'success') ||
      (order.status === 'refunded' && callback.status === 'reject'))
  ) {
    return { status: 'already_settled' };
  }
  if (order.status !== 'submitted' || !order.providerOrderId) {
    return { status: 'not_pollable' };
  }
  if (callback && callback.providerOrderId !== order.providerOrderId) {
    return { status: 'review', reason: 'order_mismatch' };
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
  if (referenceId === undefined && status === 'success') {
    return { status: 'review', reason: 'missing_reference' };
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
