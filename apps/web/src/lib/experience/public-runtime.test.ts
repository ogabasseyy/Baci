// @vitest-environment node
import { expect, it, vi } from 'vitest';
import { createPublicExperienceRuntime } from './public-runtime';

it('declines cross-merchant public heads and refuses caller credentials in execution origins', async () => {
  const rpc = vi.fn(async () => ({
    error: null,
    data: {
      merchantId: '22222222-2222-4222-8222-222222222222',
      buildDigest: 'a'.repeat(64),
      version: 1,
      policyRevision: 'p',
      assetsDigest: 'b'.repeat(64),
      routes: [],
      capabilities: [],
    },
  }));
  const options = {
    client: { rpc } as never,
    runtimeBase: 'http://127.0.0.1:43175',
    canonicalBase: (slug: string) => `http://localhost/${slug}`,
  };
  const r = createPublicExperienceRuntime(options);
  expect(
    await r.loadPublishedManifest({
      id: '11111111-1111-4111-8111-111111111111',
      slug: 'qa1',
    })
  ).toBeNull();
  expect(() =>
    createPublicExperienceRuntime({
      ...options,
      runtimeBase: 'https://user:secret@execution.test/',
    })
  ).toThrow('INVALID_RUNTIME_ORIGIN');
});

it('starts independent public merchant and head reads without a head-to-merchant waterfall', async () => {
  let release: (value: { data: null; error: null }) => void = () => {};
  const head = new Promise<{ data: null; error: null }>((r) => {
    release = r;
  });
  const from = vi.fn(() => ({
    select: () => ({
      eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }),
    }),
  }));
  const runtime = createPublicExperienceRuntime({
    client: { rpc: () => head, from } as never,
    runtimeBase: 'http://127.0.0.1:43179',
    canonicalBase: () => 'http://localhost/qa1',
  });
  const result = runtime.resolveBoundary(
    { id: '11111111-1111-4111-8111-111111111111', slug: 'qa1' },
    '/'
  );
  try {
    await vi.waitFor(() => expect(from).toHaveBeenCalledWith('merchants'), {
      timeout: 1000,
    });
  } finally {
    release({ data: null, error: null });
    await result;
  }
  expect(await result).toBeNull();
});

it('admits edge_anonymous_cart merchants in resolveBoundary and state for cart-capable experiences', async () => {
  const merchantId = '11111111-1111-4111-8111-111111111111';
  const buildDigest = 'a'.repeat(64);
  const headData = {
    merchantId,
    buildDigest,
    version: 1,
    policyRevision: 'p1',
    assetsDigest: 'b'.repeat(64),
    hostOrigin: 'http://localhost',
    routes: [{ path: '/', view: 'home' }],
    capabilities: ['cart.mutate', 'checkout.open'],
  };
  const rpc = vi.fn(async (fn: string) => {
    if (fn === 'experience_public_manifest') {
      return { error: null, data: headData };
    }
    return { error: null, data: [] };
  });
  let premiumFeatures = ['edge_anonymous_cart'];
  const from = vi.fn((table: string) => {
    if (table === 'merchants') {
      return {
        select: () => ({
          eq: () => ({
            maybeSingle: async () => ({
              error: null,
              data: {
                id: merchantId,
                slug: 'qa1',
                business_name: 'Edge Store',
                is_published: true,
                payout_currency: 'NGN',
                country: 'NG',
                premium_features: premiumFeatures,
                plan_tier: 'free',
                plan_expires_at: null,
              },
            }),
          }),
        }),
      };
    }
    if (table === 'experience_catalog_generations') {
      return {
        select: () => ({
          eq: () => ({
            maybeSingle: async () => ({
              error: null,
              data: { generation: 1 },
            }),
          }),
        }),
      };
    }
    const query = {
      eq: () => query,
      or: () => query,
      order: () => query,
      range: async () => ({ error: null, data: [] }),
      maybeSingle: async () => ({ error: null, data: null }),
    };
    return { select: () => query };
  });
  const runtime = createPublicExperienceRuntime({
    client: { rpc, from } as never,
    runtimeBase: 'http://127.0.0.1:43180',
    canonicalBase: (slug) => `http://localhost/${slug}`,
  });
  const boundary = await runtime.resolveBoundary(
    { id: merchantId, slug: 'qa1' },
    '/'
  );
  expect(boundary?.manifest.buildDigest).toBe(buildDigest);
  const publishedState = await runtime.state(
    { id: merchantId, slug: 'qa1' },
    buildDigest,
    '/'
  );
  expect(publishedState.active).toBe(true);

  premiumFeatures = [];
  expect(
    await runtime.resolveBoundary({ id: merchantId, slug: 'qa1' }, '/')
  ).toBeNull();
  expect(
    (await runtime.state({ id: merchantId, slug: 'qa1' }, buildDigest, '/'))
      .active
  ).toBe(false);
});
