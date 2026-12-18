/**
 * Jumia Order Sync Edge Function
 * Cron job that polls Jumia for new orders and sends push notifications.
 *
 * No automatic enrollment. Requires a dedicated scheduler secret and owner row.
 */

import { timingSafeEqual } from 'node:crypto';
import 'jsr:@supabase/functions-js/edge-runtime.d.ts';
import { createClient } from 'jsr:@supabase/supabase-js@2';
import { loadJumiaOrderSyncIntegrations } from './load-jumia-order-sync-integrations.ts';
import { processJumiaIntegration } from './process-integration.ts';

function requiredEnvironmentVariable(name: string): string {
  const value = Deno.env.get(name);
  if (!value) throw new Error(`${name} environment variable is required`);
  return value;
}

// biome-ignore lint/suspicious/noUndeclaredEnvVars: Edge runtime only; never forward this credential to Turbo builds.
const schedulerSecret = Deno.env.get('JUMIA_ORDER_SCHEDULER_SECRET');
const SUPABASE_URL = requiredEnvironmentVariable('SUPABASE_URL');
const SUPABASE_SERVICE_ROLE_KEY = requiredEnvironmentVariable(
  'SUPABASE_SERVICE_ROLE_KEY'
);
const rawEnvironment = Deno.env.get('JUMIA_ENVIRONMENT') ?? 'production';
if (rawEnvironment !== 'staging' && rawEnvironment !== 'production') {
  throw new Error(
    `Invalid JUMIA_ENVIRONMENT: "${rawEnvironment}". Must be "staging" or "production".`
  );
}

const JUMIA_API_BASE =
  rawEnvironment === 'staging'
    ? 'https://vendor-api-staging.jumia.com'
    : 'https://vendor-api.jumia.com';
const JUMIA_CLIENT_ID = requiredEnvironmentVariable('JUMIA_CLIENT_ID');

const TOKEN_REFRESH_BUFFER_MS = 5 * 60 * 1000;
const MAX_PAGES = 100;
const tokenConfig = {
  apiBase: JUMIA_API_BASE,
  clientId: JUMIA_CLIENT_ID,
  refreshBufferMs: TOKEN_REFRESH_BUFFER_MS,
};
const ordersConfig = { apiBase: JUMIA_API_BASE, maxPages: MAX_PAGES };

function jsonResponse(
  body: Record<string, unknown>,
  status?: number
): Response {
  return new Response(JSON.stringify(body), {
    ...(status === undefined ? {} : { status }),
    headers: { 'Content-Type': 'application/json' },
  });
}

Deno.serve(async (request) => {
  if (request.method !== 'POST')
    return jsonResponse({ error: 'Method not allowed' }, 405);
  if (!schedulerSecret?.trim())
    return jsonResponse({ error: 'Scheduler unavailable' }, 503);
  const encoder = new TextEncoder();
  const expected = encoder.encode(schedulerSecret);
  const actual = encoder.encode(request.headers.get('x-jumia-scheduler') ?? '');
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
    return jsonResponse({ error: 'Unauthorized' }, 401);
  }

  console.log('[Jumia Sync] Starting order sync job');
  const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);

  try {
    const integrations = await loadJumiaOrderSyncIntegrations(supabase);
    if (integrations.length === 0) {
      console.log('[Jumia Sync] No active integrations found');
      return jsonResponse({ message: 'No active integrations', synced: 0 });
    }

    console.log(`[Jumia Sync] Processing ${integrations.length} integrations`);
    let totalSynced = 0;
    let totalNewOrders = 0;
    const errors: string[] = [];

    for (const integration of integrations) {
      const reserveSlot = async () => {
        // Only a timely, explicit denial may wait out the short bucket.
        for (let attempt = 0; attempt < 2; attempt++) {
          const started = performance.now();
          const signal = AbortSignal.timeout(250);
          const { data, error } = await supabase
            .rpc('reserve_jumia_legacy_order_slot', {
              p_integration_id: integration.id,
              p_merchant_id: integration.merchant_id,
              p_shop_id: integration.shop_id,
              p_worker: 'edge',
            })
            .retry(false)
            .abortSignal(signal);
          const elapsed = performance.now() - started;
          if (
            signal.aborted ||
            error !== null ||
            !(elapsed >= 0 && elapsed < 250)
          )
            return false;
          if (data !== false) return data === true;
          if (attempt === 0)
            await new Promise((resolve) => setTimeout(resolve, 1250));
        }
        return false;
      };
      const result = await processJumiaIntegration({
        supabase,
        integration,
        tokenConfig: { ...tokenConfig, reserveSlot },
        ordersConfig: { ...ordersConfig, reserveSlot },
      });
      totalSynced += result.synced;
      totalNewOrders += result.newOrders;
      errors.push(...result.errors);
    }

    console.log(
      `[Jumia Sync] Completed: ${totalSynced} orders synced, ${totalNewOrders} new`
    );
    return jsonResponse({
      success: errors.length === 0,
      synced: totalSynced,
      newOrders: totalNewOrders,
      integrations: integrations.length,
      errors: errors.length > 0 ? errors : undefined,
    });
  } catch {
    return jsonResponse({ error: 'Order sync unavailable' }, 500);
  }
});
