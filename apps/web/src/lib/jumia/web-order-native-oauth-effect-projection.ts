import 'server-only';
import { Buffer } from 'node:buffer';
import { z } from 'zod';
import {
  JumiaOrderItemsResponseSchema,
  JumiaOrdersResponseSchema,
} from '@/schemas/jumia';
import {
  buildJumiaCanonicalFieldsWithoutDiagnostics,
  buildJumiaImportItemFields,
} from './order-sync-import-fields';
import { buildJumiaProviderCacheFrame } from './order-sync-mappers';
import { getJumiaOrderListingFingerprint } from './web-order-listing-fingerprint';
import {
  isBoundedJumiaStorageKey,
  isJumiaOrderUuid,
} from './web-order-native-oauth-selection';
import {
  getJumiaScopedOAuthOrderCountry,
  parseJumiaOAuthOrderScope,
} from './web-order-oauth-scope';
import type { JumiaWebOrderCredentialScope } from './web-order-sync-credential';

// Match the existing storage boundary (current manifest and SA projection).
const MAX_ITEMS = 128;
const MAX_ORDER_BYTES = 32_768;
const MAX_COLLECTION_BYTES = 524_288;
const MAX_MONEY = 99_999_999.99;
const realUuid = z.custom<string>(
  (value) =>
    isJumiaOrderUuid(value) &&
    value !== '00000000-0000-0000-0000-000000000000' &&
    value !== 'ffffffff-ffff-ffff-ffff-ffffffffffff'
);
const storageKey = z.custom<string>(isBoundedJumiaStorageKey);
const timestamp = z.iso
  .datetime({ offset: true })
  .refine(
    (value) =>
      isBoundedJumiaStorageKey(value) && Number.isFinite(Date.parse(value))
  );
const scopeShape = z.strictObject({
  environment: z.enum(['staging', 'production']),
  merchantId: realUuid,
  integrationId: realUuid,
  shopId: realUuid,
  authorizationId: z.null(),
  countryCode: z.null(),
  marketplaceKey: z.literal('oauth'),
  oauthAuthority: z.unknown(),
});
const memberShape = z.strictObject({
  orderId: storageKey,
  countryCode: z.string().regex(/^[A-Z]{2}$/u),
  listingFingerprint: z
    .string()
    .length(74)
    .regex(/^v1:sha256:[0-9a-f]{64}$/u),
  updatedAt: timestamp,
  totalItems: z.int().min(1).max(MAX_ITEMS),
  status: z.enum(['pending', 'completed']).optional(),
});
const vendorOrder = JumiaOrdersResponseSchema.shape.orders.element.extend({
  shopIds: z.tuple([realUuid]),
  number: storageKey,
  createdAt: timestamp,
  updatedAt: timestamp,
  pendingSince: timestamp.optional(),
});
const itemSampleShape = JumiaOrderItemsResponseSchema.extend({
  items: JumiaOrderItemsResponseSchema.shape.items.min(1).max(MAX_ITEMS),
});

type Input = Readonly<{
  scope: JumiaWebOrderCredentialScope;
  leaseId: string;
  member: Readonly<z.infer<typeof memberShape>>;
  order: unknown;
  itemsSample: unknown;
}>;

function snapshotRecord(value: unknown): Record<string, unknown> | null {
  if (value === null || typeof value !== 'object') return null;
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) return null;
  const entries: [string, unknown][] = [];
  for (const key of Reflect.ownKeys(value)) {
    if (typeof key !== 'string') return null;
    const field = Object.getOwnPropertyDescriptor(value, key);
    if (!field?.enumerable || !Object.hasOwn(field, 'value')) return null;
    entries.push([key, field.value]);
  }
  return Object.fromEntries(entries);
}

function withinBytes(value: object, limit: number) {
  return Buffer.byteLength(JSON.stringify(value), 'utf8') <= limit;
}

function isMoney(value: number) {
  return Number.isFinite(value) && value >= 0 && value <= MAX_MONEY;
}

/** Build one detached evidence frame for future OAuth import or comparison.
 * Use the item's decoded provider response (including its own parent echo),
 * never a reconstructed envelope. SQL must still prove the current lease,
 * family, attested member and effect independently; shape is not authority. */
export function buildJumiaNativeOAuthOrderEffectProjection(input: Input) {
  try {
    const { scope, leaseId, member, order: rawOrder, itemsSample } = input;
    const scoped = scopeShape.safeParse(snapshotRecord(scope));
    const pinned = memberShape.safeParse(snapshotRecord(member));
    if (
      !realUuid.safeParse(leaseId).success ||
      !scoped.success ||
      !pinned.success
    )
      return null;
    const authority = parseJumiaOAuthOrderScope(scoped.data.oauthAuthority);
    const evidence = pinned.data;
    if (!authority || scoped.data.shopId !== authority.shopId) return null;

    const rawSample = snapshotRecord(itemsSample);
    const candidateOrder = snapshotRecord(rawOrder);
    if (
      rawSample?.orderId !== evidence.orderId ||
      !Array.isArray(rawSample.items) ||
      rawSample.items.length !== evidence.totalItems ||
      !Array.isArray(candidateOrder?.shopIds) ||
      candidateOrder.shopIds.length !== 1
    )
      return null;
    const listing = vendorOrder.safeParse(candidateOrder);
    if (!listing.success) return null;
    const order = listing.data;
    const countryCode = getJumiaScopedOAuthOrderCountry(authority, order);
    if (
      countryCode === undefined ||
      countryCode !== evidence.countryCode ||
      order.id !== evidence.orderId ||
      order.updatedAt !== evidence.updatedAt ||
      order.totalItems !== evidence.totalItems ||
      rawSample.orderNumber !== order.number ||
      !isMoney(order.totalAmount.value) ||
      !withinBytes(order, MAX_ORDER_BYTES) ||
      getJumiaOrderListingFingerprint(order) !== evidence.listingFingerprint
    )
      return null;

    const sampled = itemSampleShape.safeParse(rawSample);
    if (!sampled.success) return null;
    const { items } = sampled.data;
    const itemIds = new Set<string>();
    const itemAuthorities = [];
    for (const item of items) {
      if (
        !isBoundedJumiaStorageKey(item.id) ||
        itemIds.has(item.id) ||
        item.shopId !== authority.shopId ||
        item.country.code !== countryCode ||
        ![
          item.itemPrice,
          item.paidPrice,
          item.shippingAmount,
          item.taxAmount,
          item.voucherAmount,
        ].every(isMoney)
      )
        return null;
      itemIds.add(item.id);
      itemAuthorities.push(
        Object.freeze({
          orderItemId: item.id,
          shopId: item.shopId,
          countryCode: item.country.code,
        })
      );
    }

    const projection = buildJumiaCanonicalFieldsWithoutDiagnostics(
      order,
      items
    );
    const lines = buildJumiaImportItemFields(items);
    const cache = buildJumiaProviderCacheFrame(order, items);
    if (
      !cache.items ||
      ![
        projection.total,
        projection.subtotal,
        projection.shipping_fee,
        projection.tax_amount,
        projection.discount_amount,
        projection.original_total,
      ].every(isMoney) ||
      lines.some(({ name }) => !name.trim()) ||
      !withinBytes(projection, MAX_ORDER_BYTES) ||
      !withinBytes(lines, MAX_COLLECTION_BYTES) ||
      !withinBytes(cache, MAX_COLLECTION_BYTES)
    )
      return null;

    return Object.freeze({
      p_lease: leaseId,
      p_order: order.id,
      p_listing: evidence.listingFingerprint,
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
      p_cache_frame: Object.freeze({
        ...cache,
        shipping_address: Object.freeze(cache.shipping_address),
        items: Object.freeze(
          cache.items.map((row) =>
            Object.freeze({
              ...row,
              product: Object.freeze(row.product),
            })
          )
        ),
      }),
      p_effect_scope: Object.freeze({
        shopId: authority.shopId,
        countryCode,
        itemAuthorities: Object.freeze(itemAuthorities),
      }),
    });
  } catch {
    return null;
  }
}
