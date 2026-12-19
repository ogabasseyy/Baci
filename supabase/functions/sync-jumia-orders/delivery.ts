import type { SupabaseClient } from 'jsr:@supabase/supabase-js@2';
import {
  readJumiaReceipts,
  sendJumiaPushNotification,
} from './notifications.ts';
import type { MarketplaceIntegration } from './types.ts';

const TABLE = 'jumia_edge_expo_delivery';
interface Entry {
  state: 'ready' | 'sending' | 'accepted' | 'done';
  jumia_order_id: string;
  shop_id: string;
  attempt_id: string | null;
  tickets: string[] | null;
}
function hold(): never {
  throw new Error('Order notification pending reconciliation');
}

// Register before cache upsert: if either acknowledgement is lost the
// existing obligation survives and duplicate inserts cannot re-arm it.
export async function enqueueNotifications(
  db: SupabaseClient,
  integration: MarketplaceIntegration,
  ids: Set<string>
) {
  if (!ids.size) return;
  const { error } = await db.from(TABLE).upsert(
    [...ids].map((jumia_order_id) => ({
      merchant_id: integration.merchant_id,
      integration_id: integration.id,
      shop_id: integration.shop_id,
      jumia_order_id,
    })),
    { onConflict: 'merchant_id,jumia_order_id', ignoreDuplicates: true }
  );
  if (error) hold();
  const orders = [...ids];
  for (let i = 0; i < orders.length; i += 100) {
    const chunk = orders.slice(i, i + 100);
    const { data, error: lookupError } = await db
      .from(TABLE)
      .select('jumia_order_id,integration_id,shop_id,state')
      .eq('merchant_id', integration.merchant_id)
      .in('jumia_order_id', chunk)
      .limit(chunk.length);
    if (lookupError || !Array.isArray(data) || data.length !== chunk.length)
      hold();
    if (
      data.some(
        (entry) =>
          entry.state !== 'done' &&
          (entry.integration_id !== integration.id ||
            entry.shop_id !== integration.shop_id)
      )
    )
      hold();
  }
}

async function settle(
  db: SupabaseClient,
  integration: MarketplaceIntegration,
  entry: Entry
) {
  const { merchant_id: merchant, shop_id: shop, id } = integration;
  const order = entry.jumia_order_id;
  if (entry.shop_id !== shop || entry.state === 'sending') hold();
  const change = async (
    next: Entry['state'],
    tickets: string[] | null = null
  ) => {
    const attempt =
      next === 'sending'
        ? crypto.randomUUID()
        : next === 'ready'
          ? null
          : entry.attempt_id;
    let query = db
      .from(TABLE)
      .update({ state: next, sender: 'edge', tickets, attempt_id: attempt })
      .eq('merchant_id', merchant)
      .eq('integration_id', id)
      .eq('shop_id', shop)
      .eq('jumia_order_id', order)
      .eq('state', entry.state);
    if (entry.attempt_id) query = query.eq('attempt_id', entry.attempt_id);
    const { data, error } = await query
      .select('state,attempt_id,sender')
      .maybeSingle();
    if (
      error ||
      data?.state !== next ||
      data.attempt_id !== attempt ||
      data.sender !== 'edge'
    )
      hold();
    entry.state = next;
    entry.tickets = tickets;
    entry.attempt_id = attempt;
  };
  const { data: cached, error } = await db
    .from('jumia_orders')
    .select(
      'jumia_order_number,customer_name,total_amount,currency,notification_sent'
    )
    .eq('merchant_id', merchant)
    .eq('jumia_shop_id', shop)
    .eq('jumia_order_id', order)
    .maybeSingle();
  if (error || !cached) hold();
  if (cached.notification_sent === true) return change('done');
  if (entry.state === 'ready') {
    const { data, error: tokenError } = await db
      .from('push_tokens')
      .select('token')
      .eq('merchant_id', merchant)
      .eq('app_type', 'admin')
      .eq('is_active', true)
      .limit(101);
    if (tokenError || !Array.isArray(data) || data.length > 100) hold();
    if (!data.length) return change('done');
    const tokens = [...new Set<string>(data.map((row) => row.token))];
    if (tokens.some((token) => typeof token !== 'string' || !token.trim()))
      hold();
    await change('sending');
    const tickets = await sendJumiaPushNotification(tokens, cached);
    if (!tickets.length) {
      await change('ready');
      hold();
    }
    await change('accepted', tickets);
  }
  if (!entry.tickets) hold();
  if (!(await readJumiaReceipts(entry.tickets))) {
    await change('ready');
    hold();
  }
  const marker = await db
    .from('jumia_orders')
    .update({ notification_sent: true })
    .eq('merchant_id', merchant)
    .eq('jumia_shop_id', shop)
    .in('jumia_order_id', [order])
    .select('jumia_order_id')
    .maybeSingle();
  if (marker.error || marker.data?.jumia_order_id !== order) hold();
  await change('done');
}

// Drain even on empty listings. Never infer a safe retry from an expired
// claim, missing provider acknowledgement or failed database write.
export async function settleNotifications(
  db: SupabaseClient,
  integration: MarketplaceIntegration
) {
  const detached = await db
    .from(TABLE)
    .select('jumia_order_id')
    .eq('merchant_id', integration.merchant_id)
    .eq('shop_id', integration.shop_id)
    .neq('integration_id', integration.id)
    .neq('state', 'done')
    .limit(1);
  if (detached.error || !Array.isArray(detached.data)) hold();
  const { data, error } = await db
    .from(TABLE)
    .select('jumia_order_id,integration_id,shop_id,state,attempt_id,tickets')
    .eq('merchant_id', integration.merchant_id)
    .eq('shop_id', integration.shop_id)
    .eq('integration_id', integration.id)
    .neq('state', 'done')
    .limit(101);
  if (error || !Array.isArray(data)) hold();
  let pending = detached.data.length > 0 || data.length > 100;
  for (const entry of data.slice(0, 100)) {
    try {
      await settle(db, integration, entry);
    } catch {
      pending = true;
    }
  }
  if (pending) hold();
}
