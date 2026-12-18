import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { sendJumiaSingleHttpsAttempt } from './jumia-single-https-attempt';
import type { MarketplaceIntegrationRow } from './order-sync-mappers';

// The CLI uses the existing worker database client, never the Web signer.
// Each page, item lookup, token refresh and retry requires a separate grant.
export function createVpsOrderSend(
  db: SupabaseClient,
  row: MarketplaceIntegrationRow
) {
  const scope = {
    p_integration_id: row.id,
    p_merchant_id: row.merchant_id,
    p_shop_id: row.shop_id || 'oauth',
    p_worker: 'vps',
  };
  return async (url: string, init: RequestInit): Promise<Response> => {
    const target = new URL(url);
    const isRead =
      init.method === 'GET' &&
      ['/orders', '/orders/items'].includes(target.pathname) &&
      init.body == null;
    const isRefresh =
      init.method === 'POST' &&
      target.pathname === '/token' &&
      !target.search &&
      init.body instanceof URLSearchParams;
    if (
      (!isRead && !isRefresh) ||
      ![
        'https://vendor-api.jumia.com',
        'https://vendor-api-staging.jumia.com',
      ].includes(target.origin) ||
      target.username ||
      target.password ||
      target.hash ||
      !init.signal ||
      init.signal.aborted
    )
      throw new Error('Invalid Jumia scheduler request');
    const request: RequestInit = {
      ...init,
      body: init.body?.toString(),
      redirect: 'error',
      signal: AbortSignal.any([init.signal, AbortSignal.timeout(30_000)]),
    };
    for (let attempt = 0; attempt < 2; attempt++) {
      if (request.signal?.aborted) break;
      const started = performance.now();
      const signal = AbortSignal.any([init.signal, AbortSignal.timeout(250)]);
      const { data, error } = await db
        .rpc('reserve_jumia_legacy_order_slot', scope)
        .retry(false)
        .abortSignal(signal);
      const elapsed = performance.now() - started;
      if (
        error !== null ||
        request.signal?.aborted ||
        signal.aborted ||
        !(elapsed >= 0 && elapsed < 250)
      )
        throw new Error('Jumia scheduler slot unavailable');
      if (data === true) return sendJumiaSingleHttpsAttempt(url, request);
      // No provider request was sent. Only retry an explicit denial once.
      if (data !== false || attempt !== 0) break;
      await new Promise((resolve) => setTimeout(resolve, 1250));
    }
    throw new Error('Jumia scheduler slot unavailable');
  };
}
