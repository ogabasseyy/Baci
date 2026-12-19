'use client';

import { useEffect, useRef, useState } from 'react';
import { fetchWithCsrf } from '@/lib/api-client';
import {
  type JumiaDiscoveredShop,
  jumiaDiscoveredShopSchema,
  jumiaSelfAuthorizationDiscoveryResponseSchema,
} from '@/schemas/jumia/self-authorization';
import { buildJumiaFeedStatusToastMessage } from './jumia-feed-status-toast';

export interface JumiaIntegration {
  id: string;
  shop_id: string;
  shop_name: string;
  country_code: string;
  marketplace_key?: string;
  is_active: boolean;
  last_sync_at: string | null;
  sync_error: string | null;
}

export type { JumiaDiscoveredShop };

async function fetchJumiaIntegrations(merchantId: string): Promise<{
  integrations: JumiaIntegration[];
  error: string | null;
}> {
  try {
    const response = await fetch(
      `/api/marketplace/jumia/connect?merchantId=${encodeURIComponent(merchantId)}`
    );
    if (!response.ok) {
      return {
        integrations: [],
        error: `Failed to load integrations (${response.status})`,
      };
    }
    const data = await response.json();
    return { integrations: data.integrations || [], error: null };
  } catch {
    return {
      integrations: [],
      error: 'Failed to load integrations — please try again',
    };
  }
}

export function useJumiaIntegrations(merchantId: string | undefined) {
  const [integrations, setIntegrations] = useState<JumiaIntegration[]>([]);
  const [loading, setLoading] = useState(Boolean(merchantId));
  const [error, setError] = useState<string | null>(null);
  const [previousMerchant, setPreviousMerchant] = useState(merchantId);
  const activeScope = useRef<{ merchantId: string } | null>(null);

  if (previousMerchant !== merchantId) {
    setPreviousMerchant(merchantId);
    setIntegrations([]);
    setError(null);
    setLoading(Boolean(merchantId));
  }

  useEffect(() => {
    if (!merchantId) return;
    const scope = { merchantId };
    activeScope.current = scope;
    fetchJumiaIntegrations(merchantId).then((result) => {
      if (activeScope.current !== scope) return;
      setIntegrations(result.integrations);
      setError(result.error);
      setLoading(false);
    });

    return () => {
      activeScope.current = null;
    };
  }, [merchantId]);

  const refetch = async (): Promise<JumiaIntegration[]> => {
    if (!merchantId || activeScope.current?.merchantId !== merchantId)
      return [];
    const scope = { merchantId };
    activeScope.current = scope;
    setLoading(true);
    setError(null);
    const result = await fetchJumiaIntegrations(merchantId);
    if (activeScope.current !== scope) return [];
    setIntegrations(result.integrations);
    setError(result.error);
    setLoading(false);
    return result.integrations;
  };

  return { integrations, setIntegrations, loading, error, refetch };
}

export async function discoverJumiaShops(
  clientId: string,
  refreshToken: string,
  discoveryId?: string
): Promise<{
  ok: boolean;
  shops?: JumiaDiscoveredShop[];
  discoveryId?: string;
  retryable?: boolean;
  error?: string;
}> {
  try {
    const response = await fetchWithCsrf('/api/marketplace/jumia/connect', {
      method: 'POST',
      body: JSON.stringify({
        connectionType: 'self_authorization',
        operation: 'discover',
        clientId: clientId.trim(),
        refreshToken: refreshToken.trim() || undefined,
        discoveryId,
      }),
    });

    const data: unknown = await response.json();
    if (!response.ok) {
      const errorBody =
        typeof data === 'object' &&
        data !== null &&
        'error' in data &&
        typeof data.error === 'string'
          ? data.error
          : 'Shop discovery failed';
      const discoveryId =
        typeof data === 'object' &&
        data !== null &&
        'discoveryId' in data &&
        typeof data.discoveryId === 'string'
          ? data.discoveryId
          : undefined;
      return {
        ok: false,
        error: errorBody,
        ...(discoveryId ? { discoveryId } : {}),
        ...(typeof data === 'object' &&
        data !== null &&
        'retryable' in data &&
        data.retryable === true
          ? { retryable: true }
          : {}),
      };
    }

    const parsed =
      jumiaSelfAuthorizationDiscoveryResponseSchema.safeParse(data);
    if (!parsed.success) {
      return { ok: false, error: 'Shop discovery failed' };
    }

    return {
      ok: true,
      shops: parsed.data.shops,
      discoveryId: parsed.data.discoveryId,
    };
  } catch {
    return {
      ok: false,
      error: 'Shop discovery failed — please try again',
    };
  }
}

export async function connectJumiaShops(
  clientId: string,
  discoveryId: string,
  selectedShopIds: string[]
): Promise<{
  ok: boolean;
  error?: string;
  discoveryComplete?: boolean;
  discoveryId?: string;
  retryable?: boolean;
}> {
  try {
    const response = await fetchWithCsrf('/api/marketplace/jumia/connect', {
      method: 'POST',
      body: JSON.stringify({
        connectionType: 'self_authorization',
        clientId: clientId.trim(),
        discoveryId,
        selectedShopIds,
      }),
    });

    const data: unknown = await response.json();
    if (!response.ok) {
      const errorBody =
        typeof data === 'object' &&
        data !== null &&
        'error' in data &&
        typeof data.error === 'string'
          ? data.error
          : 'Connection failed';
      const recoveryDiscoveryId =
        response.headers.get('x-jumia-discovery-id') ?? undefined;
      return {
        ok: false,
        error: errorBody,
        ...(recoveryDiscoveryId && {
          discoveryId: recoveryDiscoveryId,
          retryable: true,
        }),
      };
    }
    const recoveryDiscoveryId =
      response.headers.get('x-jumia-discovery-id') ?? undefined;
    return {
      ok: true,
      discoveryComplete:
        response.headers.get('x-jumia-discovery-complete') !== 'false',
      ...(recoveryDiscoveryId && { discoveryId: recoveryDiscoveryId }),
    };
  } catch {
    return { ok: false, error: 'Connection failed — please try again' };
  }
}

export async function disconnectIntegration(
  integrationId: string
): Promise<{ ok: boolean; error?: string }> {
  try {
    const response = await fetchWithCsrf(
      `/api/marketplace/jumia/connect?id=${encodeURIComponent(integrationId)}`,
      { method: 'DELETE' }
    );
    if (!response.ok) {
      return { ok: false, error: 'Failed to disconnect' };
    }
    return { ok: true };
  } catch {
    return { ok: false, error: 'Failed to disconnect' };
  }
}

export async function syncOrders(
  integrationId: string
): Promise<{ ok: boolean; message?: string; error?: string }> {
  try {
    const response = await fetchWithCsrf(
      `/api/marketplace/jumia/orders?integrationId=${encodeURIComponent(integrationId)}`,
      { method: 'POST' }
    );
    const data = await response.json();
    if (!response.ok) {
      const detail = data.details
        ? `${data.error || 'Sync failed'}\nDetails: ${data.details}`
        : data.error || 'Sync failed';
      return { ok: false, error: detail };
    }
    return {
      ok: true,
      message: `Synced ${data.synced} orders (${data.newOrders} new)`,
    };
  } catch {
    return { ok: false, error: 'Sync failed — please try again' };
  }
}

export async function checkProductFeedStatus(
  integrationId: string
): Promise<{ ok: boolean; message?: string; error?: string }> {
  try {
    const response = await fetchWithCsrf(
      `/api/marketplace/jumia/products/feed-status?integrationId=${encodeURIComponent(integrationId)}`,
      { method: 'POST' }
    );
    if (response.ok) {
      return {
        ok: true,
        message: buildJumiaFeedStatusToastMessage(await response.json()),
      };
    }
  } catch {
    // Keep network and malformed responses on the same safe error path.
  }
  return {
    ok: false,
    error: 'Could not check Jumia feed status — please try again',
  };
}

// Re-export for tests that assert shop shape validation.
export { jumiaDiscoveredShopSchema };
