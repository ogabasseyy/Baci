import { expect, it } from 'vitest';
import {
  createNavigationPresentation,
  splitExperienceOpenPath,
} from './experience-navigation-open';

it('accepts percent-encoded and dot-delimited fragments while rejecting malformed percent escapes', () => {
  expect(
    splitExperienceOpenPath('/journal/story?q=Open%20Box#camera%20details')
  ).toEqual({
    pathname: '/journal/story',
    suffix: '?q=Open+Box#camera%20details',
  });
  expect(splitExperienceOpenPath('/collections/phones#specs.details')).toEqual({
    pathname: '/collections/phones',
    suffix: '#specs.details',
  });
  expect(() => splitExperienceOpenPath('/journal/story#bad%zz')).toThrow(
    'INVALID_REQUEST'
  );
});

it('presents one host canonical link, same replay converges; encoded/external/reserved paths denied', () => {
  let state = {
    epoch: 1,
    instanceId: 'i',
    shopperPartition: 'p',
    transition: false,
    active: true,
  };
  const nav = createNavigationPresentation({
    base: 'http://127.0.0.1:4100/qa1',
    routes: [
      '/',
      '/products/[slug]',
      '/collections/[handle]',
      '/journal/[slug]',
    ],
    state: () => state,
    now: () => 1000,
  });
  const a = nav.presentCanonicalLink({
    requestId: 'r',
    path: '/products/device',
  });
  expect(a.href).toBe('http://127.0.0.1:4100/qa1/products/device');
  expect(
    nav.presentCanonicalLink({ requestId: 'r', path: '/products/device' })
  ).toBe(a);
  for (const path of [
    'https://evil.test',
    '//evil.test',
    '/%2f/evil',
    '/checkout',
    '/../admin',
  ])
    expect(() =>
      nav.presentCanonicalLink({ requestId: 'evil', path })
    ).toThrow();
  expect(() =>
    nav.presentCanonicalLink({ requestId: 'r', path: '/journal/other' })
  ).toThrow('IDEMPOTENCY_CONFLICT');
  state = { ...state, transition: true };
  expect(nav.current()).toBeNull();
  expect(() =>
    nav.presentCanonicalLink({ requestId: 's', path: '/products/device' })
  ).toThrow('ROUTE_TRANSITION');
});

it('does not permanently exhaust link presentation after completed presentations', () => {
  let now = 1000;
  const nav = createNavigationPresentation({
    base: 'http://127.0.0.1:4100/qa1',
    routes: ['/'],
    state: () => ({
      epoch: 1,
      instanceId: 'i',
      shopperPartition: 'p',
      transition: false,
      active: true,
    }),
    now: () => now,
  });
  for (let n = 0; n < 300; n++) {
    expect(
      nav.presentCanonicalLink({ requestId: `link-${n}`, path: '/' }).href
    ).toBe('http://127.0.0.1:4100/qa1/');
    nav.cancel();
    now += 1000;
  }
});

it('allows declared /cart and :param routes only in privatePreview mode while keeping /cart denied on published hosts and /checkout always denied', () => {
  const baseState = () => ({
    epoch: 1,
    instanceId: 'i',
    shopperPartition: 'p',
    transition: false,
    active: true,
  });
  const publishedNav = createNavigationPresentation({
    base: 'https://shop.example',
    routes: ['/cart', '/products/:slug'],
    state: baseState,
    now: () => 1000,
  });
  expect(() =>
    publishedNav.presentCanonicalLink({ requestId: 'pub-cart', path: '/cart' })
  ).toThrow('INVALID_REQUEST');

  const previewNav = createNavigationPresentation({
    base: 'https://shop.example',
    routes: ['/', '/cart', '/products/:category/:productSlug'],
    privatePreview: true,
    state: baseState,
    now: () => 1000,
  });
  expect(
    previewNav.presentCanonicalLink({ requestId: 'prev-cart', path: '/cart' })
      .href
  ).toBe('https://shop.example/cart');
  previewNav.cancel();

  const previewNavLater = createNavigationPresentation({
    base: 'https://shop.example',
    routes: ['/', '/products/:category/:productSlug'],
    privatePreview: true,
    state: baseState,
    now: () => 2000,
  });
  expect(
    previewNavLater.presentCanonicalLink({
      requestId: 'prev-pdp',
      path: '/products/smartphones/iphone-16',
    }).href
  ).toBe('https://shop.example/products/smartphones/iphone-16');
  expect(() =>
    previewNavLater.presentCanonicalLink({
      requestId: 'undeclared-cart',
      path: '/cart',
    })
  ).toThrow('NOT_FOUND');
  expect(() =>
    previewNavLater.presentCanonicalLink({
      requestId: 'prev-checkout',
      path: '/checkout',
    })
  ).toThrow('INVALID_REQUEST');
});
