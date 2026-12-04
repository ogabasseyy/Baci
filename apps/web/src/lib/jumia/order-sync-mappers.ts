import { randomBytes } from 'node:crypto';
import { sanitizeText } from '@/lib/sanitize-core';
import type { JumiaOrder, JumiaOrderItem } from '@/schemas/jumia';
import {
  buildJumiaCanonicalFields,
  buildJumiaImportItemFields,
  getCustomerName,
  JUMIA_EXTERNAL_SOURCE,
  sanitizeHttpsUrl,
  sanitizeShippingAddress,
} from './order-sync-import-fields';

export {
  buildJumiaOrderNumber,
  type CanonicalShippingStatus,
  getCustomerName,
  JUMIA_EXTERNAL_SOURCE,
  mapJumiaShippingStatus,
} from './order-sync-import-fields';

const JUMIA_DEFAULT_SHOP_ID = 'oauth';

const DEFAULT_LOOKBACK_MS = 7 * 24 * 60 * 60 * 1000;
const SYNC_OVERLAP_MS = 10 * 60 * 1000;

/** Jumia order filters accept UTC timestamps at second precision only. */
export function formatJumiaOrderTimestamp(value: Date | number): string {
  const date = typeof value === 'number' ? new Date(value) : value;
  if (!Number.isFinite(date.getTime())) {
    throw new Error('Cannot format an invalid Jumia order timestamp');
  }
  return date.toISOString().replace(/\.\d{3}Z$/, 'Z');
}

export interface MarketplaceIntegrationRow {
  id: string;
  merchant_id: string;
  shop_id: string | null;
  last_sync_at: string | null;
  sync_config: unknown;
  country_code?: string | null;
  marketplace_key?: string | null;
  connection_method?: string | null;
  jumia_authorization_id?: string | null;
  /** The selected row is the cursor owner for a shared provider scope. */
  orderSyncScope?: 'shared';
}

export interface ExistingJumiaOrderRow {
  jumia_order_id: string;
  notification_sent: boolean | null;
  baci_order_id: string | null;
}

export interface ExistingOrderRow {
  id: string;
  external_id: string | null;
  tracking_token: string | null;
}

/**
 * Generates an opaque, URL-safe tracking token from 24 random bytes.
 *
 * The returned base64url string carries 192 bits of entropy and is intended
 * for non-guessable order tracking identifiers. It does not encode sensitive
 * data and should not be parsed for business meaning.
 */
export function buildTrackingToken(): string {
  return randomBytes(24).toString('base64url');
}

export function readOrderSyncEnabled(syncConfig: unknown): boolean {
  if (!syncConfig || typeof syncConfig !== 'object') return true;
  const orders = (syncConfig as { orders?: unknown }).orders;
  return orders !== false;
}

export function readStockSyncEnabled(syncConfig: unknown): boolean {
  if (!syncConfig || typeof syncConfig !== 'object') return false;
  return (syncConfig as { stock?: unknown }).stock === true;
}

export function getJumiaSyncLowerBound(
  lastSyncAt: string | null,
  nowMs = Date.now()
): string {
  if (!lastSyncAt) {
    return formatJumiaOrderTimestamp(nowMs - DEFAULT_LOOKBACK_MS);
  }

  const parsed = new Date(lastSyncAt).getTime();
  if (!Number.isFinite(parsed)) {
    return formatJumiaOrderTimestamp(nowMs - DEFAULT_LOOKBACK_MS);
  }

  return formatJumiaOrderTimestamp(Math.max(0, parsed - SYNC_OVERLAP_MS));
}

export function resolveJumiaOrderMarketplaceKey(
  integration: MarketplaceIntegrationRow
): string {
  return integration.orderSyncScope === 'shared'
    ? 'default'
    : integration.marketplace_key?.trim() || 'default';
}

/** Provider data only. The protected import binds tenant/order IDs and
 * notification state independently, never from this projection. */
export function buildJumiaProviderCacheFrame(
  order: JumiaOrder,
  items: readonly JumiaOrderItem[] | null
) {
  return {
    jumia_order_number: sanitizeText(order.number, 120),
    status: sanitizeText(order.status, 80),
    customer_name: getCustomerName(order),
    customer_phone: '',
    shipping_address: sanitizeShippingAddress(order.shippingAddress),
    items: items
      ? items.map((item) => ({
          id: item.id,
          product: {
            name: sanitizeText(item.product.name, 300),
            sellerSku: sanitizeText(item.product.sellerSku, 120),
            imageUrl: sanitizeHttpsUrl(item.product.imageUrl),
          },
          status: sanitizeText(item.status, 80),
          itemPrice: item.itemPrice,
          paidPrice: item.paidPrice,
        }))
      : undefined,
    total_amount: order.totalAmount.value,
    currency: order.totalAmount.currency,
    created_at_jumia: order.createdAt,
  };
}

export function buildJumiaCacheRow(
  integration: MarketplaceIntegrationRow,
  order: JumiaOrder,
  items: JumiaOrderItem[] | null,
  existing: ExistingJumiaOrderRow | undefined,
  baciOrderId: string
) {
  const { jumia_order_number, ...provider } = buildJumiaProviderCacheFrame(
    order,
    items
  );
  return {
    merchant_id: integration.merchant_id,
    jumia_order_id: order.id,
    jumia_order_number,
    jumia_shop_id: integration.shop_id || JUMIA_DEFAULT_SHOP_ID,
    marketplace_key: resolveJumiaOrderMarketplaceKey(integration),
    ...provider,
    baci_order_id: baciOrderId,
    notification_sent: existing?.notification_sent ?? false,
  };
}

export function buildCanonicalJumiaOrderPayload(
  integration: MarketplaceIntegrationRow,
  order: JumiaOrder,
  trackingToken: string,
  items: JumiaOrderItem[],
  importedAt = new Date().toISOString()
) {
  const {
    notes,
    shipping_address,
    created_at,
    updated_at,
    jumia_order_number,
    jumia_status,
    expected_item_count: _expectedItemCount,
    ...fields
  } = buildJumiaCanonicalFields(order, items);

  return {
    merchant_id: integration.merchant_id,
    ...fields,
    source: JUMIA_EXTERNAL_SOURCE,
    payment_method: JUMIA_EXTERNAL_SOURCE,
    notes,
    shipping_address,
    tracking_token: trackingToken,
    created_at,
    updated_at,
    external_source: JUMIA_EXTERNAL_SOURCE,
    external_id: order.id,
    imported_at: importedAt,
    import_metadata: {
      platform: JUMIA_EXTERNAL_SOURCE,
      shopId: integration.shop_id || JUMIA_DEFAULT_SHOP_ID,
      marketplaceKey: resolveJumiaOrderMarketplaceKey(integration),
      jumiaOrderId: order.id,
      jumiaOrderNumber: jumia_order_number,
      jumiaStatus: jumia_status,
      jumiaUpdatedAt: order.updatedAt,
    },
  };
}

export type JumiaCacheRow = ReturnType<typeof buildJumiaCacheRow>;

export function buildOrderItems(
  orderId: string,
  items: JumiaOrderItem[],
  importedAt = new Date().toISOString()
) {
  return buildJumiaImportItemFields(items).map((fields) => ({
    order_id: orderId,
    ...fields,
    created_at: importedAt,
  }));
}
