import type { SupabaseClient } from 'jsr:@supabase/supabase-js@2';
import type { JumiaOrder, MarketplaceIntegration } from './types.ts';

export interface JumiaOrdersConfig {
  apiBase: string;
  reserveSlot: () => Promise<boolean>;
  maxPages: number;
}

export async function fetchAllJumiaOrders(
  _supabase: SupabaseClient,
  integration: MarketplaceIntegration,
  accessToken: string,
  updatedAfter: string,
  updatedBefore: string,
  config: JumiaOrdersConfig,
  refreshToken: () => Promise<string>
): Promise<JumiaOrder[]> {
  const allOrders: JumiaOrder[] = [];
  let nextToken: string | null = null;
  let pageCount = 0;
  let currentToken = accessToken;

  do {
    pageCount++;
    if (pageCount > config.maxPages) {
      throw new Error(
        `Reached max page limit (${config.maxPages}) — too many orders to sync in one run. ` +
          'Aborting without advancing last_sync_at so the next run retries.'
      );
    }

    if (pageCount > 1) {
      await new Promise((resolve) => setTimeout(resolve, 250));
    }

    const params = new URLSearchParams({
      shopId: integration.shop_id,
      updatedAfter,
      updatedBefore,
    });
    if (nextToken) params.set('nextToken', nextToken);

    if (!(await config.reserveSlot()))
      throw new Error('Order request not admitted');
    let response = await fetch(`${config.apiBase}/orders?${params}`, {
      redirect: 'error',
      headers: {
        Authorization: `Bearer ${currentToken}`,
        Accept: 'application/json',
      },
    });

    if (response.status === 401) {
      console.log(
        `[Jumia Sync] Token expired for integration ${integration.id}, refreshing and retrying`
      );
      currentToken = await refreshToken();
      if (!(await config.reserveSlot()))
        throw new Error('Order request not admitted');
      response = await fetch(`${config.apiBase}/orders?${params}`, {
        redirect: 'error',
        headers: {
          Authorization: `Bearer ${currentToken}`,
          Accept: 'application/json',
        },
      });

      if (!response.ok) {
        throw new Error(
          `Jumia API error after token refresh: ${response.status}`
        );
      }
    } else if (!response.ok) {
      throw new Error(`Jumia API error: ${response.status}`);
    }

    const data: unknown = await response.json();
    if (
      typeof data !== 'object' ||
      data === null ||
      !('orders' in data) ||
      !Array.isArray(data.orders) ||
      !('isLastPage' in data) ||
      typeof data.isLastPage !== 'boolean'
    ) {
      throw new Error('Jumia returned an invalid order listing envelope');
    }
    allOrders.push(...data.orders);

    if (data.isLastPage) break;
    const continuation = 'nextToken' in data ? data.nextToken : undefined;
    if (typeof continuation !== 'string' || !continuation.trim()) {
      throw new Error(
        'Jumia order listing did not end and has no usable continuation token'
      );
    }
    nextToken = continuation;
  } while (nextToken);

  return allOrders;
}
