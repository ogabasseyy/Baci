import type { SupabaseClient } from 'jsr:@supabase/supabase-js@2';
import { formatJumiaOrderTimestamp } from '../_shared/jumia-order-timestamp.ts';
import { enqueueNotifications, settleNotifications } from './delivery.ts';
import { fetchAllJumiaOrders, type JumiaOrdersConfig } from './orders.ts';
import {
  getValidJumiaToken,
  type JumiaTokenConfig,
  refreshJumiaToken,
} from './token.ts';
import type { MarketplaceIntegration } from './types.ts';

interface ExistingOrderRow {
  jumia_order_id: string;
  id: string;
  notification_sent: boolean;
  manual_origin: boolean;
}

export interface JumiaIntegrationProcessResult {
  synced: number;
  newOrders: number;
  errors: string[];
}

export async function processJumiaIntegration(args: {
  supabase: SupabaseClient;
  integration: MarketplaceIntegration;
  tokenConfig: JumiaTokenConfig;
  ordersConfig: JumiaOrdersConfig;
}): Promise<JumiaIntegrationProcessResult> {
  const { supabase, integration, tokenConfig, ordersConfig } = args;
  let cursor = integration.last_sync_at;
  let committing = false;
  async function persist(patch: {
    last_sync_at?: string;
    sync_error?: string | null;
  }) {
    committing = true;
    const write = supabase
      .from('marketplace_integrations')
      .update(patch)
      .eq('id', integration.id)
      .eq('merchant_id', integration.merchant_id)
      .eq('shop_id', integration.shop_id)
      .eq('platform', 'jumia')
      .eq('connection_method', 'oauth')
      .is('jumia_authorization_id', null)
      .eq('is_active', true)
      .eq('sync_config', JSON.stringify(integration.sync_config));
    const { data, error } = await (cursor === null
      ? write.is('last_sync_at', null)
      : write.eq('last_sync_at', cursor)
    )
      .select('id')
      .maybeSingle();
    if (error || data?.id !== integration.id)
      throw new Error('Jumia cursor write not confirmed');
    committing = false;
  }
  try {
    const syncStartedAt = formatJumiaOrderTimestamp(new Date());
    if (cursor === null) {
      const seed = formatJumiaOrderTimestamp(Date.now() - 24 * 60 * 60 * 1000);
      await persist({ last_sync_at: seed });
      cursor = seed;
    }
    if (!(Date.parse(cursor) <= Date.parse(syncStartedAt)))
      throw new Error('Invalid or future Jumia sync cursor');
    const updatedAfter = formatJumiaOrderTimestamp(cursor);
    const accessToken = await getValidJumiaToken(
      supabase,
      integration,
      tokenConfig
    );
    const orders = await fetchAllJumiaOrders(
      supabase,
      integration,
      accessToken,
      updatedAfter,
      syncStartedAt,
      ordersConfig,
      () => refreshJumiaToken(supabase, integration, tokenConfig)
    );

    console.log(
      `[Jumia Sync] Merchant ${integration.merchant_id}: ${orders.length} orders`
    );
    if (orders.length === 0) {
      await settleNotifications(supabase, integration);
      await persist({ last_sync_at: syncStartedAt, sync_error: null });
      return { synced: 0, newOrders: 0, errors: [] };
    }

    const CHUNK_SIZE = 500;
    const orderIds = orders.map((order) => order.id);
    const existingOrdersData: ExistingOrderRow[] = [];
    let existingOrdersError: { message: string } | null = null;
    for (let i = 0; i < orderIds.length; i += CHUNK_SIZE) {
      const chunk = orderIds.slice(i, i + CHUNK_SIZE);
      const { data, error } = await supabase
        .from('jumia_orders')
        .select('jumia_order_id, id, notification_sent, manual_origin')
        .eq('merchant_id', integration.merchant_id)
        .in('jumia_order_id', chunk);
      if (error) {
        existingOrdersError = error;
        break;
      }
      if (!Array.isArray(data)) throw new Error('Missing Jumia order lookup');
      existingOrdersData.push(...data);
    }

    if (existingOrdersError) {
      console.error(
        `[Jumia Sync] Failed to fetch existing orders for merchant ${integration.merchant_id}:`,
        existingOrdersError
      );
      return {
        synced: 0,
        newOrders: 0,
        errors: [
          `${integration.merchant_id}: existing orders query failed — ${existingOrdersError.message}`,
        ],
      };
    }

    const existingOrderMap = new Map(
      existingOrdersData.map((row) => [row.jumia_order_id, row])
    );
    const upsertRows: Record<string, unknown>[] = [];
    const obligations = new Set<string>();
    const newOrderIds = new Set<string>();
    for (const order of orders) {
      const customerName = order.shippingAddress
        ? `${order.shippingAddress.firstName || ''} ${order.shippingAddress.lastName || ''}`.trim()
        : 'Unknown Customer';
      const isNewOrder = !existingOrderMap.has(order.id);
      const baseRow = {
        merchant_id: integration.merchant_id,
        jumia_order_id: order.id,
        jumia_order_number: String(order.number),
        jumia_shop_id: integration.shop_id,
        status: order.status,
        customer_name: customerName,
        shipping_address: order.shippingAddress || {},
        total_amount: order.totalAmount.value,
        currency: order.totalAmount.currency,
        created_at_jumia: order.createdAt,
      };
      upsertRows.push(baseRow);
      const existing = existingOrderMap.get(order.id);
      if (!existing || (existing.manual_origin && !existing.notification_sent))
        obligations.add(order.id);
      if (isNewOrder) newOrderIds.add(order.id);
    }

    await enqueueNotifications(supabase, integration, obligations);
    const { error: upsertError } = await supabase
      .from('jumia_orders')
      .upsert(upsertRows, { onConflict: 'jumia_order_id' });
    let totalNewOrders = 0;
    if (upsertError) {
      console.error(
        `[Jumia Sync] Batch upsert error for merchant ${integration.merchant_id}:`,
        upsertError
      );
    } else {
      totalNewOrders = newOrderIds.size;
    }

    if (!upsertError) {
      await settleNotifications(supabase, integration);
      await persist({ last_sync_at: syncStartedAt, sync_error: null });
    }

    return {
      synced: upsertError ? 0 : orders.length,
      newOrders: totalNewOrders,
      errors: upsertError
        ? [
            `${integration.merchant_id}: upsert failed for orders [${upsertRows.map((row) => row.jumia_order_id as string).join(', ')}] — ${upsertError.message}`,
          ]
        : [],
    };
  } catch (error) {
    const errorMessage =
      error instanceof Error ? error.message : 'Unknown error';
    console.error(
      `[Jumia Sync] Error for merchant ${integration.merchant_id}:`,
      errorMessage
    );
    const errors = [`${integration.merchant_id}: ${errorMessage}`];
    if (!committing) {
      try {
        await persist({ sync_error: errorMessage });
      } catch {
        errors.push('Jumia error stamp not confirmed');
      }
    }
    return {
      synced: 0,
      newOrders: 0,
      errors,
    };
  }
}
