import type {
  PetrockClientFailure,
  PetrockOrderStatus,
} from '../imei-providers/petrock/petrock.types';
import { reconcileGiftCardOrder } from './reconcile-gift-card-order';

export interface GiftCardWorkerOrder {
  id: string;
  productId: string;
  amountKobo: number;
  supplierUsdCents?: number;
  status: string;
  providerOrderId?: string;
}

type ProviderReply<T> =
  | { ok: true; data: T }
  | { ok: false; kind?: PetrockClientFailure['kind'] };
type Terminal = 'success' | 'reject';

export interface GiftCardWorkerDependencies {
  read(id: string): Promise<GiftCardWorkerOrder | null>;
  claim(order: GiftCardWorkerOrder): Promise<GiftCardWorkerOrder | null>;
  recordSubmission(id: string, providerOrderId: string | null): Promise<void>;
  recordResult(
    id: string,
    providerOrderId: string,
    status: Terminal,
    sealedReplay: string
  ): Promise<void>;
  verifySupplierPrice(order: GiftCardWorkerOrder): Promise<boolean>;
  submit(
    order: GiftCardWorkerOrder
  ): Promise<ProviderReply<{ orderUuid: string }>>;
  poll(id: string): Promise<
    ProviderReply<{
      orderUuid: string;
      referenceId?: string;
      legacyPlayStationSuccess?: true;
      status: PetrockOrderStatus;
      replay: string;
    }>
  >;
  seal(replay: string, orderId: string): string;
}

export type GiftCardCallback = {
  orderId: string;
  providerOrderId: string;
  status: Terminal;
};

export async function runGiftCardWorker(
  input: { mode: 'submit' | 'poll'; orderId: string },
  deps: GiftCardWorkerDependencies
) {
  if (input.mode === 'poll') return reconcileGiftCardOrder(input.orderId, deps);

  const order = await deps.read(input.orderId);
  if (!order) return { status: 'not_found' };

  if (order.status !== 'paid') return { status: 'not_claimed' };
  if (!(await deps.verifySupplierPrice(order)))
    return { status: 'price_unverified' };
  const claimed = await deps.claim(order);
  if (!claimed) return { status: 'not_claimed' };
  let providerOrderId: string | null = null;
  try {
    const reply = await deps.submit(claimed);
    if (reply.ok) providerOrderId = reply.data.orderUuid.trim() || null;
  } catch {
    // The database claim fences repeats even if a provider request times out.
  }
  await deps.recordSubmission(claimed.id, providerOrderId);
  return providerOrderId
    ? { status: 'submitted', providerOrderId }
    : { status: 'submission_unknown' };
}
