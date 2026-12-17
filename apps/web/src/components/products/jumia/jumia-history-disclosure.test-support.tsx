import { screen } from '@testing-library/react';
import { afterEach, vi } from 'vitest';
import ChannelsClientPage from '@/app/dashboard/channels/client-page';
import { MerchantContext } from '@/hooks/merchant/merchant-context';
import type { MerchantContextType } from '@/hooks/merchant/types';
import { permissionGrantsAccess } from '@/lib/permission-grant';
import { batch } from './jumia-cached-history-panel.test-support';

vi.mock('next/navigation', () => {
  const search = new URLSearchParams();
  const router = { replace: vi.fn() };
  return { useSearchParams: () => search, useRouter: () => router };
});

export const disclosureName = 'Saved Jumia submissions';
export const regionName = 'Saved Jumia export history';
export const historyPath = '/api/marketplace/jumia/products/export-batches';
export const connectPath = '/api/marketplace/jumia/connect';
export const firstMerchant = '10000000-0000-4000-8000-000000000111';

export function channels(
  merchantId: string | null,
  manage = true,
  loading = false
) {
  const permissions = { integrations: { view: true, manage } };
  const context: MerchantContextType = {
    merchant: merchantId
      ? {
          id: merchantId,
          user_id: 'synthetic-user',
          business_name: 'Fixture',
          business_type: 'retail',
        }
      : null,
    loading,
    updateMerchant: async () => undefined,
    reloadMerchant: () => undefined,
    staffAccess: { isOwner: false, isStaff: true, role: null, permissions },
    hasPermission: (resource, action) =>
      permissionGrantsAccess(permissions, resource, action),
    routingMode: 'path',
    basePath: '',
    navigationCategories: [],
  };
  return (
    <MerchantContext.Provider value={context}>
      <ChannelsClientPage />
    </MerchantContext.Provider>
  );
}

export function saved(batches = [batch]) {
  return Response.json({ batches, nextCursor: null });
}

type HistoryTransport = (
  url: URL,
  init?: RequestInit
) => Response | Promise<Response>;

export function syntheticFetch(
  respond: HistoryTransport = () => saved(),
  connect: () => Response | Promise<Response> = () =>
    Response.json({ integrations: [] })
) {
  const history = vi.fn(respond);
  const fetcher = vi.fn<typeof fetch>((input, init) => {
    const url = new URL(String(input), 'https://synthetic.example');
    if (String(input) === connectPath && (init?.method ?? 'GET') === 'GET') {
      return Promise.resolve(connect());
    }
    if (
      !String(input).startsWith('/') ||
      !url.pathname.startsWith(historyPath)
    ) {
      return Promise.reject(
        new Error('Unexpected request in synthetic Channels test')
      );
    }
    return Promise.resolve(history(url, init));
  });
  vi.stubGlobal('fetch', fetcher);
  return { fetcher, history };
}

export const trigger = () =>
  screen.getByRole('button', { name: disclosureName });
export const findTrigger = () =>
  screen.findByRole('button', { name: disclosureName });

afterEach(() => vi.unstubAllGlobals());
