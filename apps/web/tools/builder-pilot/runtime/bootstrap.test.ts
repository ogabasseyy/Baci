// @vitest-environment node
import { createClient } from '@supabase/supabase-js';
import { expect, it, vi } from 'vitest';
import type { OwnerRequestContext } from '@/lib/experience/authorization';
import { parseExperienceManifest } from '@/schemas/experience-manifest';
import { loadOwnerPreviewBootstrap } from './bootstrap';

const merchantId = '9ae81659-c1a1-4caa-af43-da4eca14900a';
const actorUserId = '54001031-2679-4e94-a346-2ab8610682cf';
const connectionId = 'a633364a-037b-4269-ab9a-203835d8348c';
const product = {
  id: 'c87e5ff5-d17a-4678-918d-ea34c83450fd',
  merchant_id: merchantId,
  slug: 'sample-mug',
  name: 'Sample Mug',
  price: 2500,
  status: 'active',
  manage_stock: true,
  stock: 5,
};
const manifest = parseExperienceManifest({
  format: 'baci.experience/v2',
  runtime: 'react-browser-sandbox/v1',
  sdkVersion: 'commerce-bridge/v1',
  entry: 'app.tsx',
  files: [{ path: 'app.tsx', content: 'export default () => null' }],
  packages: [],
  assets: [],
  routes: [
    { path: '/', view: 'home' },
    { path: '/products/[handle]', view: 'product' },
  ],
  capabilities: [],
});

function fixture(readAllowed = true, payoutCurrency: string | null = 'USD') {
  const fetcher = vi.fn<typeof fetch>(async (input, init) => {
    const url = new URL(String(input));
    switch (url.pathname) {
      case '/rest/v1/rpc/experience_authorize_read':
        expect(JSON.parse(String(init?.body))).toEqual({
          p_merchant: merchantId,
          p_connection: connectionId,
          p_version: 3,
        });
        return Response.json(readAllowed);
      case '/rest/v1/merchants':
        expect(url.searchParams.get('id')).toBe(`eq.${merchantId}`);
        if (url.searchParams.get('select') !== 'id,slug,payout_currency') {
          return Response.json({ code: 'PGRST204' }, { status: 400 });
        }
        return Response.json([
          {
            id: merchantId,
            slug: 'synthetic',
            payout_currency: payoutCurrency,
          },
        ]);
      case '/rest/v1/experience_catalog_generations':
        expect(url.searchParams.get('merchant_id')).toBe(`eq.${merchantId}`);
        return Response.json([{ generation: 4 }]);
      case '/rest/v1/products':
        expect(url.searchParams.get('merchant_id')).toBe(`eq.${merchantId}`);
        if (url.searchParams.has('status')) {
          expect(url.searchParams.get('status')).toBe('eq.active');
          return Response.json([
            product,
            { ...product, id: 'foreign', merchant_id: 'different-merchant' },
            { ...product, id: 'draft', status: 'draft' },
          ]);
        }
        return Response.json([product]);
      case '/rest/v1/product_variants':
      case '/rest/v1/rpc/get_storefront_product_variants':
        return Response.json([]);
      default:
        throw Error(`Unexpected synthetic request: ${url.pathname}`);
    }
  });
  const supabase = createClient('https://synthetic.invalid', 'fixture-public', {
    global: { fetch: fetcher },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const getUser = vi.spyOn(supabase.auth, 'getUser').mockResolvedValue({
    data: {
      user: {
        id: actorUserId,
        aud: 'authenticated',
        app_metadata: {},
        user_metadata: {},
        created_at: '2026-12-01T00:00:00.000Z',
      },
    },
    error: null,
  });
  const ctx: OwnerRequestContext = {
    merchantId,
    supabase,
    identity: {
      actorUserId,
      connectionId,
      grantVersion: 3,
      scopes: new Set(['storefront.read']),
      allowedMerchantIds: [merchantId],
      allowCreateStore: false,
    },
  };
  return { ctx, fetcher, getUser };
}

it('builds a product preview from the authorized owner catalog', async () => {
  const { ctx, fetcher, getUser } = fixture();
  const bootstrap = await loadOwnerPreviewBootstrap(ctx, manifest, 'product');

  expect(bootstrap).toMatchObject({
    merchantSlug: 'synthetic',
    currency: 'USD',
    route: {
      routeId: 'product',
      canonicalPath: '/products/sample-mug',
      params: { handle: 'sample-mug' },
    },
    catalog: {
      products: [
        {
          id: product.id,
          name: product.name,
          price: product.price,
          currency: 'USD',
        },
      ],
    },
  });
  expect(bootstrap.catalog.products).toHaveLength(1);
  expect(bootstrap.route.publicDataRevision).toBe(bootstrap.catalog.revision);
  expect(getUser).toHaveBeenCalledTimes(2);
  expect(fetcher.mock.calls[0]?.[0]).toContain(
    '/rpc/experience_authorize_read'
  );
  expect(fetcher.mock.calls.at(-1)?.[0]).toContain(
    '/rpc/experience_authorize_read'
  );
});

it('rejects a denied owner grant before reading the catalog', async () => {
  const { ctx, fetcher } = fixture(false);
  await expect(loadOwnerPreviewBootstrap(ctx, manifest, '/')).rejects.toThrow(
    'NOT_FOUND'
  );
  expect(fetcher).toHaveBeenCalledTimes(1);
  expect(fetcher.mock.calls[0]?.[0]).toContain(
    '/rpc/experience_authorize_read'
  );
});

it('rejects an unknown route before requesting owner or catalog data', async () => {
  const { ctx, fetcher, getUser } = fixture();
  await expect(
    loadOwnerPreviewBootstrap(ctx, manifest, '/checkout')
  ).rejects.toThrow('NOT_FOUND');
  expect(getUser).not.toHaveBeenCalled();
  expect(fetcher).not.toHaveBeenCalled();
});

it('uses the same NGN fallback as the storefront when payout currency is unset', async () => {
  const { ctx } = fixture(true, null);
  const bootstrap = await loadOwnerPreviewBootstrap(ctx, manifest, 'home');
  expect(bootstrap.currency).toBe('NGN');
  expect(bootstrap.catalog.products[0]?.currency).toBe('NGN');
});
