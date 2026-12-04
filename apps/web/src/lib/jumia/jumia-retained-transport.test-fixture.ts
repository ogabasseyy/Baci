import type { SupabaseClient } from '@supabase/supabase-js';
import { vi } from 'vitest';
import { z } from 'zod';
import type { getProducts as readProducts } from './catalog';
import type { JumiaClient as RetainedJumiaClient } from './client';

export function createRetainedTransportTestFixture(
  JumiaClient: typeof RetainedJumiaClient,
  getProducts: typeof readProducts
) {
  const connection = {
    integrationId: 'integration-1',
    merchantId: 'merchant-1',
    shopId: 'shop-1',
    countryCode: 'NG',
    marketplaceKey: 'BC-NG',
    authorizationId: 'grant-1',
    environment: 'production' as const,
  };

  const shopPage = z.object({ shops: z.array(z.object({ id: z.string() })) });
  const validShops = () => Response.json({ shops: [{ id: 'shop-1' }] });
  const allow = async () => ({ consume: () => true });

  function oauthIntegration() {
    const query = {
      eq: vi.fn().mockReturnThis(),
      single: async () => ({
        data: {
          id: connection.integrationId,
          merchant_id: connection.merchantId,
          shop_id: connection.shopId,
          country_code: connection.countryCode,
          marketplace_key: connection.marketplaceKey,
          access_token: 'synthetic-access-token',
          refresh_token: 'synthetic-refresh-token',
          token_expires_at: new Date(Date.now() + 3_600_000).toISOString(),
          connection_method: 'oauth',
          jumia_authorization_id: null,
        },
        error: null,
      }),
    };
    return {
      from: vi.fn(() => ({ select: () => query })),
    } as unknown as SupabaseClient;
  }

  function client(
    ports: NonNullable<
      ConstructorParameters<typeof JumiaClient>[0]['retainedTransport']
    >,
    config: Partial<ConstructorParameters<typeof JumiaClient>[0]> = {}
  ) {
    return new JumiaClient({
      ...connection,
      accessToken: 'synthetic-access-token',
      refreshToken: 'synthetic-refresh-token',
      clientId: 'synthetic-client',
      tokenExpiresAt: new Date(Date.now() + 3_600_000),
      retainedTransport: ports,
      ...config,
    });
  }

  return {
    JumiaClient,
    getProducts,
    connection,
    shopPage,
    validShops,
    allow,
    oauthIntegration,
    client,
  };
}

export type RetainedTransportTestFixture = ReturnType<
  typeof createRetainedTransportTestFixture
>;
