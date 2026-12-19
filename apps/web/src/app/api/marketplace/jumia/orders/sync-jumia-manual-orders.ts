import type { SupabaseClient } from '@supabase/supabase-js';
import type { JumiaClient } from '@/lib/jumia/client';
import { getJumiaManualOrderCacheKey } from '@/lib/jumia/get-jumia-manual-order-cache-key';
import { getJumiaOrderQueryFilters } from '@/lib/jumia/order-query-filters';
import { getAllOrders, getOrderItems } from '@/lib/jumia/orders';
import { logger } from '@/lib/logger';
import { sanitizeText } from '@/lib/sanitize-core';
import { getJumiaShopNonDefaultMarketplaceKeys } from './get-jumia-order-scope';

export interface JumiaManualOrderSyncResult {
  synced: number;
  newOrders: number;
}

/**
 * Runs a manual Jumia order sync for one integration: resolves whether the
 * shop scope is ambiguous, fetches the last 7 days of provider orders, and
 * upserts them into the order cache without claiming scheduler work.
 */
export async function syncJumiaManualOrders(args: {
  supabase: SupabaseClient;
  merchantId: string;
  integrationId: string;
  jumiaClient: JumiaClient;
}): Promise<JumiaManualOrderSyncResult> {
  const { supabase, merchantId, jumiaClient } = args;

  // A shop shared by several business clients returns one unattributable
  // order set. Stamp the selected key only when the scope is unambiguous;
  // otherwise keep the neutral scope so sibling syncs cannot churn rows
  // between marketplaces.
  const shopMarketplaceKeys = await getJumiaShopNonDefaultMarketplaceKeys(
    supabase,
    merchantId,
    jumiaClient.shopId,
    {
      // OAuth order queries are shop-wide (the collapsed country_code is
      // not a request filter), so only country-scope the count when the
      // provider fetch itself is country-scoped.
      countryCode:
        jumiaClient.marketplaceKey === 'oauth'
          ? undefined
          : jumiaClient.countryCode,
    }
  );
  if (!(shopMarketplaceKeys instanceof Set)) {
    // A scope lookup failure must abort the sync: continuing would stamp
    // orders with the neutral key and report success
    // while multi-marketplace rows stay hidden from scoped reads.
    logger.error({
      message: 'Failed to resolve Jumia shop marketplace scope',
      error: shopMarketplaceKeys.message,
    });
    throw new Error(
      `Failed to resolve Jumia shop marketplace scope: ${shopMarketplaceKeys.message}`
    );
  }
  const ambiguousOrderScope = shopMarketplaceKeys.size > 1;

  // Fetch all orders from Jumia (auto-paginating) — last 7 days
  const sevenDaysAgo = new Date();
  sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 7);

  const jumiaOrders = await getAllOrders(jumiaClient, {
    createdAfter: sevenDaysAgo.toISOString().split('T')[0],
    ...getJumiaOrderQueryFilters({
      shopId: jumiaClient.shopId,
      countryCode: jumiaClient.countryCode,
      marketplaceKey: jumiaClient.marketplaceKey,
    }),
  });

  // Sync to our database
  let newOrdersCount = 0;

  for (const order of jumiaOrders) {
    const customerName = order.shippingAddress
      ? `${order.shippingAddress.firstName || ''} ${order.shippingAddress.lastName || ''}`.trim() ||
        'Unknown Customer'
      : 'Unknown Customer';

    const itemsResponse = await getOrderItems(jumiaClient, order.id);
    const orderItems = itemsResponse.items.map((item) => ({
      id: item.id,
      product: item.product,
      status: item.status,
      itemPrice: item.itemPrice,
      paidPrice: item.paidPrice,
    }));
    const shippingAddr = order.shippingAddress as
      | (Record<string, unknown> & { phone?: string })
      | undefined;
    const customerPhone =
      typeof shippingAddr?.phone === 'string' ? shippingAddr.phone : '';

    const sanitizedCustomerName = sanitizeText(customerName, 200);
    const sanitizedShippingAddress = order.shippingAddress
      ? Object.fromEntries(
          Object.entries(order.shippingAddress as Record<string, unknown>).map(
            ([k, v]) => [k, typeof v === 'string' ? sanitizeText(v, 500) : v]
          )
        )
      : {};
    const upsertPayload: Record<string, unknown> = {
      merchant_id: merchantId,
      jumia_order_id: order.id,
      jumia_order_number: String(order.number),
      jumia_shop_id: jumiaClient.shopId,
      marketplace_key: getJumiaManualOrderCacheKey(jumiaClient.marketplaceKey, {
        ambiguousScope: ambiguousOrderScope,
      }),
      status: order.status,
      customer_name: sanitizedCustomerName,
      customer_phone: sanitizeText(customerPhone, 50),
      shipping_address: sanitizedShippingAddress,
      total_amount: order.totalAmount?.value ?? 0,
      currency: order.totalAmount?.currency ?? 'NGN',
      created_at_jumia: order.createdAt,
    };

    const sanitizedItems = orderItems.map((item) => ({
      ...item,
      product: {
        ...item.product,
        name: sanitizeText(item.product.name, 300),
      },
    }));
    upsertPayload.items = sanitizedItems;

    // Only a winning insert can establish manual origin. A concurrent
    // scheduler insert must retain both its origin and its delivery state.
    const inserted = await supabase
      .from('jumia_orders')
      .upsert(
        { ...upsertPayload, manual_origin: true },
        { onConflict: 'jumia_order_id', ignoreDuplicates: true }
      )
      .select('id')
      .maybeSingle();
    if (inserted.error) throw new Error('Failed to cache Jumia order');
    if (inserted.data?.id) {
      newOrdersCount++;
      continue;
    }
    const refreshed = await supabase
      .from('jumia_orders')
      .update(upsertPayload)
      .eq('merchant_id', merchantId)
      .eq('jumia_order_id', order.id)
      .eq('jumia_shop_id', jumiaClient.shopId)
      .select('id')
      .maybeSingle();
    if (refreshed.error || !refreshed.data?.id)
      throw new Error('Failed to refresh Jumia order');
  }
  return { synced: jumiaOrders.length, newOrders: newOrdersCount };
}
