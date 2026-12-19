import type { SupabaseClient } from '@supabase/supabase-js';
import type { JumiaOrder } from '@/schemas/jumia';
import type { ExistingJumiaOrderRow } from './order-sync-mappers';
import { JUMIA_NOTIFICATION_MARKER_RETRY_CODES } from './order-sync-notification-retry-codes';
import type {
  buildExistingJumiaCacheEntry,
  JumiaOrderNotifier,
} from './order-sync-operations';

const NOTIFICATION_SENT_UPDATE_ATTEMPTS = 3;
const NOTIFICATION_SENT_UPDATE_RETRY_DELAY_MS = 25;

interface SyncErrorLike {
  message: string;
  code?: string;
}

interface MarkNotificationOptions {
  shopId?: string;
  attempts?: number;
  retryDelayMs?: number;
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isRetryableNotificationMarkerError(error: SyncErrorLike) {
  const code = error.code;
  if (!code) return true;

  return (
    JUMIA_NOTIFICATION_MARKER_RETRY_CODES.postgresPrefixes.some((prefix) =>
      code.startsWith(prefix)
    ) || JUMIA_NOTIFICATION_MARKER_RETRY_CODES.postgrestCodes.includes(code)
  );
}

export function getJumiaNotificationAttemptKey(
  merchantId: string,
  jumiaOrderId: string
) {
  return `${encodeURIComponent(merchantId)}:${encodeURIComponent(jumiaOrderId)}`;
}

const TABLE = 'jumia_edge_expo_delivery';
function hold(): never {
  throw new Error('Jumia notification pending reconciliation');
}

// Never create an obligation from an unmarked historical cache row.
// The caller registers new orders BEFORE the cache upsert.
export async function enqueueJumiaNotification(
  db: SupabaseClient,
  merchantId: string,
  integrationId: string,
  shopId: string,
  orderId: string
) {
  const { error } = await db.from(TABLE).upsert(
    {
      merchant_id: merchantId,
      integration_id: integrationId,
      shop_id: shopId,
      jumia_order_id: orderId,
    },
    { onConflict: 'merchant_id,jumia_order_id', ignoreDuplicates: true }
  );
  if (error) hold();
}

export interface SendJumiaOrderNotificationArgs {
  merchantId: string;
  integrationId: string;
  shopId: string;
  historical?: boolean;
  order: JumiaOrder;
  canonicalOrderId: string;
  notificationKey: string;
  attemptedNotificationKeys: Set<string>;
  existingJumiaOrders: Map<string, ExistingJumiaOrderRow>;
  notifySyncedJumiaOrder: JumiaOrderNotifier;
  signal?: AbortSignal;
  buildExistingJumiaCacheEntry: typeof buildExistingJumiaCacheEntry;
  onNotified: () => void;
}

// The generic attempt log cannot distinguish an unknown transport outcome.
// Only an acknowledged shared ledger claim permits a send. Edge tickets
// remain receipt-only work for Edge; VPS must never replay them.
export async function sendJumiaOrderNotification(
  db: SupabaseClient,
  args: SendJumiaOrderNotificationArgs
): Promise<void> {
  if (args.signal?.aborted) return;
  const { merchantId, integrationId, shopId, order } = args;
  const scope = {
    merchant_id: merchantId,
    integration_id: integrationId,
    shop_id: shopId,
    jumia_order_id: order.id,
  };
  const mark = async () => {
    const failure = await markJumiaNotificationSent(db, merchantId, order.id, {
      shopId,
    });
    if (failure)
      throw new Error(
        `Failed to mark Jumia notification as sent: ${failure.message}`
      );
  };
  const { data, error } = await db
    .from(TABLE)
    .select('state,vps_delivered')
    .match(scope)
    .maybeSingle();
  // A historical cache row predating the ledger is not an obligation.
  // A predecessor may already have finished this order without recipients.
  // Never re-arm its attempt or infer a sent marker from terminal state alone.
  if (error === null && data === null) {
    const prior = await db
      .from(TABLE)
      .select('state,shop_id,vps_delivered')
      .match({ merchant_id: merchantId, jumia_order_id: order.id })
      .maybeSingle();
    if (prior.error !== null) hold();
    if (args.historical && prior.data === null) return;
    if (prior.data?.state === 'done' && prior.data.shop_id === shopId) {
      if (prior.data.vps_delivered === true) await mark();
      return;
    }
    hold();
  }
  if (error || !data) hold();
  if (data.state === 'done') {
    if (data.vps_delivered === true) await mark();
    return;
  }
  if (data.state !== 'ready') hold();
  if (args.signal?.aborted) return;
  args.attemptedNotificationKeys.add(args.notificationKey);
  const attempt = crypto.randomUUID();
  const claim = await db
    .from(TABLE)
    .update({ state: 'sending', sender: 'vps', attempt_id: attempt })
    .match(scope)
    .eq('state', 'ready')
    .select('state,attempt_id,sender')
    .maybeSingle();
  if (
    claim.error ||
    claim.data?.attempt_id !== attempt ||
    claim.data.state !== 'sending' ||
    claim.data.sender !== 'vps'
  )
    hold();

  const settle = async (reopen: boolean, delivered: boolean) => {
    const next = reopen ? 'ready' : 'done';
    const attemptId = reopen ? null : attempt;
    const settled = await db
      .from(TABLE)
      .update({
        state: next,
        attempt_id: attemptId,
        sender: reopen ? 'edge' : 'vps',
        vps_delivered: delivered,
      })
      .match(scope)
      .eq('state', 'sending')
      .eq('sender', 'vps')
      .eq('attempt_id', attempt)
      .select('state,attempt_id,vps_delivered')
      .maybeSingle();
    if (
      settled.error ||
      settled.data?.state !== next ||
      settled.data.attempt_id !== attemptId ||
      settled.data.vps_delivered !== delivered
    )
      hold();
  };
  if (args.signal?.aborted) {
    await settle(true, false);
    return;
  }

  let rejected = false;
  const result = await args.notifySyncedJumiaOrder(
    merchantId,
    order,
    args.canonicalOrderId,
    {
      onDeliveryRejected: () => {
        rejected = true;
      },
    }
  );
  if (
    !result ||
    result.deliveryOutcome !== undefined ||
    !Number.isSafeInteger(result.sent) ||
    result.sent < 0 ||
    !Array.isArray(result.errors)
  )
    hold();
  if (result.deliveryNotStarted === true) {
    if (
      rejected ||
      result.sent !== 0 ||
      result.failed !== 0 ||
      !result.errors.length
    )
      hold();
    await settle(true, false);
    throw new Error('Jumia notification failed before dispatch');
  }
  // Only the transport's complete explicit rejection callback establishes
  // that no message could have reached a device. Counts alone cannot.
  if (rejected) {
    if (
      result.sent !== 0 ||
      !Number.isSafeInteger(result.failed) ||
      result.failed <= 0
    )
      hold();
  } else if (result.failed !== 0 || result.errors.length !== 0) hold();
  const delivered = result.sent > 0;
  await settle(rejected, delivered);
  if (rejected) throw new Error('Jumia notification rejected');
  if (!delivered) return;
  args.onNotified();
  args.existingJumiaOrders.set(
    order.id,
    args.buildExistingJumiaCacheEntry(order.id, true, args.canonicalOrderId)
  );
  await mark();
}

export async function markJumiaNotificationSent(
  supabase: SupabaseClient,
  merchantId: string,
  jumiaOrderId: string,
  options: MarkNotificationOptions = {}
): Promise<SyncErrorLike | null> {
  const attempts = options.attempts ?? NOTIFICATION_SENT_UPDATE_ATTEMPTS;
  const retryDelayMs =
    options.retryDelayMs ?? NOTIFICATION_SENT_UPDATE_RETRY_DELAY_MS;
  let lastError: SyncErrorLike | null = null;

  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    const query = supabase
      .from('jumia_orders')
      .update({ notification_sent: true })
      .eq('merchant_id', merchantId)
      .eq('jumia_order_id', jumiaOrderId);
    if (options.shopId) query.eq('jumia_shop_id', options.shopId);
    const { data, error } = await query
      .select('jumia_order_id')
      .maybeSingle<{ jumia_order_id: string }>();
    if (!error) {
      if (data?.jumia_order_id === jumiaOrderId) return null;
      return {
        message: `No Jumia order notification marker updated for ${jumiaOrderId}`,
      };
    }
    lastError = error;

    if (!isRetryableNotificationMarkerError(error)) break;

    if (attempt < attempts && retryDelayMs > 0) {
      await sleep(retryDelayMs);
    }
  }

  return lastError;
}
