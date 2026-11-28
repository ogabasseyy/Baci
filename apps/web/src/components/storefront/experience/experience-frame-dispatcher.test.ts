import { expect, it, vi } from 'vitest';
import { createFrameDispatcher } from './experience-frame-dispatcher';
import { createRouteCoordinator } from './experience-route-coordinator';

it('delegates published commerce only to its trusted host and presents navigation outside source', async () => {
  const dispatch = vi.fn(async () => ({ status: 'ok', value: 'normal host' }));
  const presentCanonicalLink = vi.fn(() => ({
    href: 'https://store.test/product',
  }));
  const setLink = vi.fn();
  const run = createFrameDispatcher({
    host: {
      dispatch,
      resolveNavigation: vi.fn(async (path: string) => path),
    } as never,
    launch: {} as never,
    nav: { presentCanonicalLink } as never,
    setLink,
    routes: {} as never,
  });
  expect(await run({ method: 'cart.readPublic' } as never)).toMatchObject({
    status: 'ok',
    value: 'normal host',
  });
  await run({
    method: 'navigation.open',
    requestId: 'one',
    args: { path: '/product' },
  } as never);
  expect(dispatch).toHaveBeenCalledTimes(1);
  expect(setLink).toHaveBeenCalledWith({ href: 'https://store.test/product' });
});

it.each([
  'product',
  'collection',
] as const)('commits %s preview handles through the real coordinator', async (view) => {
  const path = view === 'product' ? '/products/device' : '/collections/devices';
  const routes = createRouteCoordinator({
    epoch: 1,
    routeId: 'home',
    canonicalPath: '/',
    params: {},
    publicDataRevision: 'r',
  });
  const run = createFrameDispatcher({
    launch: {
      canonicalBase: 'https://shop.example',
      routes: [
        {
          path:
            view === 'product' ? '/products/[handle]' : '/collections/[handle]',
          view,
        },
      ],
      bootstrap: {
        catalog: { revision: 'r', products: [] },
        capabilities: ['navigation'],
      },
    } as never,
    nav: { cancel: vi.fn() } as never,
    setLink: vi.fn(),
    routes,
  });
  expect(
    await run({
      method: 'navigation.go',
      requestId: 'nav',
      args: { path },
    } as never)
  ).toMatchObject({
    status: 'ok',
    value: {
      routeId: view,
      params: { handle: view === 'product' ? 'device' : 'devices' },
    },
  });
});

it('presents a fetched categorized product using trusted resolution without same-tab navigation', async () => {
  const { createNavigationPresentation } = await import(
    './experience-navigation-open'
  );
  const setLink = vi.fn();
  const navigate = vi.fn();
  const resolveNavigation = vi.fn(async () => '/phones/related');
  let currentNow = 1000;
  const nowStep = () => {
    currentNow += 1000;
  };
  const nav = createNavigationPresentation({
    base: 'https://shop.test/qa1',
    routes: ['/products/[handle]', '/phones/current'],
    state: () => ({
      epoch: 1,
      instanceId: 'one',
      shopperPartition: 'guest',
      transition: false,
      active: true,
    }),
    now: () => currentNow,
  });
  const run = createFrameDispatcher({
    host: { resolveNavigation, navigate } as never,
    launch: {} as never,
    nav,
    setLink,
    routes: {} as never,
  });
  await expect(
    run({
      method: 'navigation.open',
      requestId: 'related',
      args: { path: '/phones/related' },
    } as never)
  ).resolves.toMatchObject({ status: 'ok' });
  expect(resolveNavigation).toHaveBeenCalledWith('/phones/related');
  expect(setLink).toHaveBeenCalledWith(
    expect.objectContaining({ href: 'https://shop.test/qa1/phones/related' })
  );
  nav.cancel();
  nowStep();
  await expect(
    run({
      method: 'navigation.open',
      requestId: 'related-query',
      args: { path: '/phones/related?variant=blue#specs' },
    } as never)
  ).resolves.toMatchObject({ status: 'ok' });
  expect(resolveNavigation).toHaveBeenLastCalledWith('/phones/related');
  expect(setLink).toHaveBeenLastCalledWith(
    expect.objectContaining({
      href: 'https://shop.test/qa1/phones/related?variant=blue#specs',
    })
  );
  expect(navigate).not.toHaveBeenCalled();
});

it('supports declared /cart and :param full-code routes for navigation.go and navigation.open in private preview while blocking /checkout', async () => {
  const { createNavigationPresentation } = await import(
    './experience-navigation-open'
  );
  let now = 1000;
  const routes = createRouteCoordinator({
    epoch: 1,
    routeId: 'home',
    canonicalPath: '/',
    params: {},
    publicDataRevision: 'r',
  });
  const launchRoutes = [
    { path: '/', view: 'home' as const },
    { path: '/cart', view: 'cart' as const },
    { path: '/search', view: 'search' as const },
    { path: '/:category/foo', view: 'collection' as const },
    { path: '/bar/:productSlug', view: 'product' as const },
    {
      path: '/products/:category/:productSlug',
      view: 'product' as const,
    },
  ];
  const nav = createNavigationPresentation({
    base: 'https://shop.example',
    routes: launchRoutes.map((r) => r.path),
    privatePreview: true,
    state: () => ({
      epoch: routes.current().epoch,
      instanceId: 'preview-1',
      shopperPartition: 'preview-1',
      transition: routes.isTransitioning(),
      active: true,
    }),
    now: () => now,
  });
  const setLink = vi.fn();
  const run = createFrameDispatcher({
    launch: {
      canonicalBase: 'https://shop.example',
      routes: launchRoutes,
      bootstrap: {
        catalog: { revision: 'r', products: [] },
        capabilities: ['navigation'],
      },
    } as never,
    nav,
    setLink,
    routes,
  });

  await expect(
    run({
      method: 'navigation.open',
      requestId: 'open-cart',
      args: { path: '/cart' },
    } as never)
  ).resolves.toMatchObject({ status: 'ok', value: { presented: true } });
  expect(setLink).toHaveBeenLastCalledWith(
    expect.objectContaining({ href: 'https://shop.example/cart' })
  );

  now += 1000;
  await expect(
    run({
      method: 'navigation.go',
      requestId: 'go-cart',
      args: { path: '/cart' },
    } as never)
  ).resolves.toMatchObject({
    status: 'ok',
    value: {
      epoch: 2,
      routeId: 'cart',
      canonicalPath: '/cart',
      params: {},
    },
  });

  await expect(
    run({
      method: 'navigation.go',
      requestId: 'go-pdp',
      args: { path: '/products/smartphones/iphone-16' },
    } as never)
  ).resolves.toMatchObject({
    status: 'ok',
    value: {
      epoch: 3,
      routeId: 'product',
      canonicalPath: '/products/smartphones/iphone-16',
      params: { category: 'smartphones', productSlug: 'iphone-16' },
    },
  });

  await expect(
    run({
      method: 'navigation.go',
      requestId: 'go-positional-tiebreak',
      args: { path: '/bar/foo' },
    } as never)
  ).resolves.toMatchObject({
    status: 'ok',
    value: {
      epoch: 4,
      routeId: 'product',
      canonicalPath: '/bar/foo',
      params: { productSlug: 'foo' },
    },
  });

  expect(() =>
    run({
      method: 'navigation.go',
      requestId: 'go-checkout',
      args: { path: '/checkout' },
    } as never)
  ).toThrow('INVALID_REQUEST');
});
