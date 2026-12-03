import 'server-only';
import { z } from 'zod';
import {
  JumiaOrderItemsResponseSchema,
  JumiaOrdersResponseSchema,
} from '@/schemas/jumia';
import {
  buildJumiaCanonicalFields,
  buildJumiaImportItemFields,
} from './order-sync-import-fields';
import {
  buildJumiaProviderCacheFrame,
  formatJumiaOrderTimestamp,
} from './order-sync-mappers';
import type { runJumiaWebOrderSync } from './web-order-sync';
import {
  isBoundedJumiaStorageKey,
  isJumiaOrderUuid,
} from './web-order-sync-selection';
import {
  getJumiaOrderListingFingerprint,
  getJumiaOrderWindowOverflowReason,
  MAX_ITEMS_PER_ORDER,
  MAX_ORDER_LEASE_MEMBERS,
  pinJumiaOrderWindow,
  readJumiaOrderWindowReadyReceipt,
} from './web-order-sync-window';

type Ports = Pick<
  Parameters<typeof runJumiaWebOrderSync>[1],
  | 'attestOrderWindow'
  | 'verifyCompletedOrderItems'
  | 'persistCanonicalOrderAndItems'
  | 'finish_jumia_order_scheduler_cursor'
>;
type WindowRequest = Parameters<Ports['attestOrderWindow']>[0];
type FinishArgs = Readonly<{ p_lease: string; p_upper: string }>;
type ImportLine = ReturnType<typeof buildJumiaImportItemFields>[number];
type ImportArgs = Readonly<{
  p_lease: string;
  p_order: string;
  p_listing: string;
  p_projection: Readonly<ReturnType<typeof buildJumiaCanonicalFields>>;
  p_items: readonly Readonly<ImportLine>[];
  p_cache_frame: Readonly<ReturnType<typeof buildJumiaProviderCacheFrame>>;
}>;
/** Trusted injected transport for these exact jumia_order_private operations.
 * Return the decoded scalar result only after commit. Busy, canceled, rolled
 * back, lost commit/response, or uncertain session state must reject; never
 * retry, attach to an existing transaction, or return a pre-commit result. */
export type ExecuteJumiaOrderSql = (
  ...call:
    | [
        'attest_work_window',
        Readonly<{ p_request: WindowRequest }>,
        AbortSignal,
      ]
    | [
        'import_work_member_with_cache' | 'verify_completed_work_member_sample',
        ImportArgs,
        AbortSignal,
      ]
    | ['finish_work_window', FinishArgs, AbortSignal]
) => Promise<unknown>;
const uuid = z.custom<string>(isJumiaOrderUuid);
const storageKey = z.custom<string>(isBoundedJumiaStorageKey);
const namedScope = storageKey.refine(
  (value) => !['default', 'oauth'].includes(value.toLowerCase())
);
const offsetTimestamp = z.iso
  .datetime({ offset: true })
  .refine(isBoundedJumiaStorageKey);
const utcSecond = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/)
  .refine((value) => {
    const ms = Date.parse(value);
    return Number.isFinite(ms) && formatJumiaOrderTimestamp(ms) === value;
  });
const windowRequest = z.strictObject({
  leaseId: uuid,
  credentialVersion: z
    .string()
    .regex(/^[1-9][0-9]{0,18}$/)
    .refine((value) => BigInt(value) <= 9223372036854775807n),
  scope: z.strictObject({
    environment: z.enum(['staging', 'production']),
    merchantId: uuid,
    integrationId: uuid,
    shopId: namedScope,
    countryCode: z.literal('NG'),
    marketplaceKey: namedScope,
    authorizationId: uuid,
  }),
  priorCursor: offsetTimestamp,
  updatedAfter: utcSecond,
  updatedBefore: utcSecond,
  members: z
    .array(
      z.strictObject({
        orderId: storageKey,
        updatedAt: offsetTimestamp,
        listingFingerprint: z
          .string()
          .length(74)
          .regex(/^v1:sha256:[0-9a-f]{64}$/),
        totalItems: z.int().nonnegative(),
      })
    )
    .max(MAX_ORDER_LEASE_MEMBERS + 1),
});
const heldReceipt = z.strictObject({
  status: z.literal('held'),
  reason: z.enum(['manifest_limit', 'item_budget', 'member_item_limit']),
});
const importReceipt = z.strictObject({
  canonicalId: uuid,
  jumiaOrderId: storageKey,
});
const finishRequest = z.strictObject({
  p_lease_id: uuid,
  p_last_sync_at: utcSecond,
});
const vendorOrder = JumiaOrdersResponseSchema.shape.orders.element;
const vendorItems =
  JumiaOrderItemsResponseSchema.shape.items.max(MAX_ITEMS_PER_ORDER);
const MAX_CANONICAL_MONEY = 99_999_999.99;
function parseWindow(input: WindowRequest): WindowRequest | null {
  if (
    !Array.isArray(input?.members) ||
    input.members.length > MAX_ORDER_LEASE_MEMBERS + 1
  )
    return null;
  const parsed = windowRequest.safeParse(input);
  if (
    !parsed.success ||
    Buffer.byteLength(JSON.stringify(parsed.data), 'utf8') > 1_048_576
  )
    return null;
  return pinJumiaOrderWindow(parsed.data);
}
function isCanonicalMoney(value: number) {
  return Number.isFinite(value) && value >= 0 && value <= MAX_CANONICAL_MONEY;
}
function buildImportArgs(
  leaseId: Parameters<Ports['persistCanonicalOrderAndItems']>[0],
  orderInput: Parameters<Ports['persistCanonicalOrderAndItems']>[1],
  itemInput: Parameters<Ports['persistCanonicalOrderAndItems']>[2]
): ImportArgs | null {
  if (
    !isJumiaOrderUuid(leaseId) ||
    !Array.isArray(itemInput) ||
    !itemInput.length ||
    itemInput.length > MAX_ITEMS_PER_ORDER ||
    orderInput?.shopIds?.length !== 1
  )
    return null;
  const parsedOrder = vendorOrder.safeParse(orderInput);
  const parsedItems = vendorItems.safeParse(itemInput);
  if (!parsedOrder.success || !parsedItems.success) return null;
  const order = parsedOrder.data;
  const items = parsedItems.data;
  const shopId = order.shopIds[0];
  if (
    !isBoundedJumiaStorageKey(order.id) ||
    !isBoundedJumiaStorageKey(order.updatedAt) ||
    !namedScope.safeParse(shopId).success ||
    order.country.code !== 'NG' ||
    items.length !== order.totalItems ||
    new Set(items.map((item) => item.id)).size !== items.length ||
    items.some(
      (item) =>
        !isBoundedJumiaStorageKey(item.id) ||
        item.shopId !== shopId ||
        item.country.code !== order.country.code
    )
  )
    return null;
  const projection = buildJumiaCanonicalFields(order, items);
  const lines = buildJumiaImportItemFields(items);
  const cache = buildJumiaProviderCacheFrame(order, items);
  if (
    ![
      projection.total,
      projection.subtotal,
      projection.shipping_fee,
      projection.tax_amount,
      projection.discount_amount,
      projection.original_total,
    ].every(isCanonicalMoney) ||
    lines.some((item) => !item.name.trim() || !isCanonicalMoney(item.price)) ||
    Buffer.byteLength(JSON.stringify(projection), 'utf8') > 32_768 ||
    Buffer.byteLength(JSON.stringify(lines), 'utf8') > 524_288 ||
    Buffer.byteLength(JSON.stringify(cache), 'utf8') > 524_288
  )
    return null;
  return Object.freeze({
    p_lease: leaseId,
    p_order: order.id,
    p_listing: getJumiaOrderListingFingerprint(order),
    p_cache_frame: Object.freeze(cache),
    p_projection: Object.freeze({
      ...projection,
      shipping_address: Object.freeze(projection.shipping_address),
    }),
    p_items: Object.freeze(
      lines.map((line) =>
        Object.freeze({
          ...line,
          fulfillment_data: Object.freeze(line.fulfillment_data),
        })
      )
    ),
  });
}

async function committed(
  execute: ExecuteJumiaOrderSql,
  ...call: Parameters<ExecuteJumiaOrderSql>
) {
  const signal = call[2];
  if (signal.aborted) return null;
  const aborted = Promise.withResolvers<null>();
  const onAbort = () => aborted.resolve(null);
  signal.addEventListener('abort', onAbort, { once: true });
  try {
    if (signal.aborted) return null;
    const raw = await Promise.race([execute(...call), aborted.promise]);
    return signal.aborted ? null : raw;
  } finally {
    signal.removeEventListener('abort', onAbort);
  }
}
/** Exact private storage ports. SQL proves live ownership and finish, and
 * compares fresh completed-member samples without reopening delivery. */
export function createJumiaWebOrderDurablePorts(
  execute: ExecuteJumiaOrderSql
): Ports {
  return {
    async attestOrderWindow(input, signal) {
      if (signal.aborted) return null;
      try {
        const window = parseWindow(input);
        if (!window) return null;
        const raw = await committed(
          execute,
          'attest_work_window',
          Object.freeze({ p_request: window }),
          signal
        );
        const reason = getJumiaOrderWindowOverflowReason(window);
        if (reason) {
          const hold = heldReceipt.safeParse(raw);
          return hold.success && hold.data.reason === reason ? hold.data : null;
        }
        return readJumiaOrderWindowReadyReceipt(window, raw);
      } catch {
        return null;
      }
    },
    async persistCanonicalOrderAndItems(leaseId, order, items, signal) {
      if (signal.aborted) return null;
      try {
        const args = buildImportArgs(leaseId, order, items);
        if (!args) return null;
        const raw = await committed(
          execute,
          'import_work_member_with_cache',
          args,
          signal
        );
        const receipt = importReceipt.safeParse(raw);
        return receipt.success && receipt.data.jumiaOrderId === args.p_order
          ? receipt.data
          : null;
      } catch {
        return null;
      }
    },
    async verifyCompletedOrderItems(leaseId, order, items, signal) {
      if (signal.aborted) return false;
      try {
        const args = buildImportArgs(leaseId, order, items);
        return args
          ? (await committed(
              execute,
              'verify_completed_work_member_sample',
              args,
              signal
            )) === true
          : false;
      } catch {
        return false;
      }
    },
    async finish_jumia_order_scheduler_cursor(input, signal) {
      if (signal.aborted) return false;
      try {
        const parsed = finishRequest.safeParse(input);
        if (
          !parsed.success ||
          Date.parse(parsed.data.p_last_sync_at) > Date.now()
        )
          return false;
        const raw = await committed(
          execute,
          'finish_work_window',
          Object.freeze({
            p_lease: parsed.data.p_lease_id,
            p_upper: parsed.data.p_last_sync_at,
          }),
          signal
        );
        return raw === true;
      } catch {
        return false;
      }
    },
  };
}
