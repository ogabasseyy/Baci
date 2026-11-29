import vm from 'node:vm';
import { describe, expect, it } from 'vitest';
import { buildFramedAnchorInterceptorSnippet } from './framed-anchor-snippet';
import { buildDeclaredRouteMatcherSnippet } from './route-matcher-snippet';

describe('framed-anchor-snippet', () => {
  it('routes same-tab clicks to navigation.go, _blank/auxclick to navigation.open, and /checkout to checkout.open', () => {
    const rootHandlers = new Map<string, (ev: unknown) => void>();
    const goCalls: string[] = [];
    const openCalls: string[] = [];
    const scrolledIds: string[] = [];
    let checkoutOpened = 0;
    let currentPath = '/';
    const rootEl = {
      baseURI:
        'https://preview-edge.usebaci.com/published/ogabassey/abc123/index.html',
      addEventListener: (t: string, cb: (ev: unknown) => void) => {
        rootHandlers.set(t, cb);
      },
      getElementById: (id: string) => ({
        scrollIntoView: () => {
          scrolledIds.push(id);
        },
      }),
    };
    const ctx: {
      attach?: (
        c: unknown,
        com: unknown,
        init: unknown,
        getP: () => string
      ) => void;
      [key: string]: unknown;
    } = {
      DECLARED_ROUTES: [
        { path: '/', view: 'home' },
        { path: '/collections/:handle', view: 'collection' },
        { path: '/search', view: 'search' },
      ],
      TRUSTED_HOST_ORIGIN: 'https://shop.ogabassey.com',
      window: {
        parent: {},
        open: () => ({}),
        location: { origin: 'https://shop.ogabassey.com', assign: () => {} },
        addEventListener: () => {},
      },
      document: rootEl,
      URL,
      Object,
      Array,
      Math,
      decodeURIComponent,
      WeakSet,
      Promise,
    };
    vm.runInNewContext(
      `${buildDeclaredRouteMatcherSnippet()}\n${buildFramedAnchorInterceptorSnippet()}\nglobalThis.attach = attachFramedNavigationInterceptors;`,
      ctx
    );
    if (typeof ctx.attach !== 'function') {
      throw new Error('Expected attachFramedNavigationInterceptors');
    }
    ctx.attach(
      rootEl,
      {
        navigation: {
          go: (p: string) => {
            goCalls.push(p);
            return { status: 'ok' };
          },
          open: (p: string) => {
            openCalls.push(p);
            return { status: 'ok', value: { presented: true } };
          },
        },
        checkout: {
          open: () => {
            checkoutOpened += 1;
          },
        },
      },
      { merchantSlug: 'ogabassey', pathname: '/' },
      () => currentPath
    );

    const makeAnchor = (href: string, target = '') => ({
      tagName: 'A',
      hasAttribute: (k: string) =>
        k === 'target' ? target !== '' : k === 'href',
      getAttribute: (k: string) => (k === 'target' ? target : href),
      parentElement: rootEl,
    });

    rootHandlers.get('click')?.({
      type: 'click',
      button: 0,
      target: makeAnchor('/collections/phones?brand=Apple'),
      preventDefault: () => {},
    });
    rootHandlers.get('auxclick')?.({
      type: 'auxclick',
      button: 1,
      target: makeAnchor('/products/iphone-16?variant=blue#specs'),
      preventDefault: () => {},
    });
    rootHandlers.get('click')?.({
      type: 'click',
      button: 0,
      target: makeAnchor('/checkout'),
      preventDefault: () => {},
    });
    rootHandlers.get('click')?.({
      type: 'click',
      button: 0,
      target: makeAnchor('#details'),
      preventDefault: () => {},
    });

    // Shadow-DOM retargeted click (event.target is custom-element host, composedPath holds inner <a>)
    const shadowHost = {
      tagName: 'MY-CARD',
      parentElement: rootEl,
    };
    const shadowAnchor = makeAnchor('/collections/laptops');
    rootHandlers.get('click')?.({
      type: 'click',
      button: 0,
      target: shadowHost,
      composedPath: () => [shadowAnchor, {}, shadowHost, rootEl],
      preventDefault: () => {},
    });

    rootHandlers.get('click')?.({
      type: 'click',
      button: 0,
      target: makeAnchor(
        '/search?q=Open%20Box&brand=Apple%2BPro#camera%20details'
      ),
      preventDefault: () => {},
    });
    rootHandlers.get('auxclick')?.({
      type: 'auxclick',
      button: 1,
      target: makeAnchor('/search?q=Open%20Box#camera%20details'),
      preventDefault: () => {},
    });
    rootHandlers.get('click')?.({
      type: 'click',
      button: 0,
      target: makeAnchor('/search?bad=%zz'),
      preventDefault: () => {},
    });
    rootHandlers.get('click')?.({
      type: 'click',
      button: 0,
      target: makeAnchor('/collections/%2e%2e/checkout'),
      preventDefault: () => {},
    });

    currentPath = '/collections/phones';
    rootHandlers.get('click')?.({
      type: 'click',
      button: 0,
      target: makeAnchor('?brand=Samsung'),
      preventDefault: () => {},
    });

    expect(goCalls).toEqual([
      '/collections/phones?brand=Apple',
      '/#details',
      '/collections/laptops',
      '/search?q=Open%20Box&brand=Apple%2BPro#camera%20details',
      '/collections/phones?brand=Samsung',
    ]);
    expect(openCalls).toEqual([
      '/products/iphone-16?variant=blue#specs',
      '/search?q=Open%20Box#camera%20details',
    ]);
    expect(checkoutOpened).toBe(1);
    expect(scrolledIds).toEqual(['details']);
  });

  it('enforces standalone same-origin declared-route navigation boundary while allowing authorized SDK navigation', () => {
    let navListener: ((ev: unknown) => void) | undefined;
    const assigned: string[] = [];
    const winSelf: Record<string, unknown> = {
      location: {
        origin: 'https://shop.ogabassey.com',
        assign: (p: string) => {
          assigned.push(p);
          let blocked = false;
          navListener?.({
            cancelable: true,
            hashChange: false,
            destination: {
              url: new URL(p, 'https://shop.ogabassey.com').href,
            },
            preventDefault: () => {
              blocked = true;
            },
          });
          if (blocked) assigned.pop();
        },
      },
      open: () => ({}),
      navigation: {
        currentEntry: { url: 'https://shop.ogabassey.com/' },
        addEventListener: (_t: string, cb: (ev: unknown) => void) => {
          navListener = cb;
        },
      },
    };
    winSelf.parent = winSelf;
    const ctx: {
      install?: () => boolean;
      goAuth?: (p: string) => void;
      [key: string]: unknown;
    } = {
      DECLARED_ROUTES: [
        { path: '/', view: 'home' },
        { path: '/collections/:handle', view: 'collection' },
        { path: '/search', view: 'search' },
      ],
      window: winSelf,
      URL,
      Object,
      Array,
      Math,
      decodeURIComponent,
    };
    vm.runInNewContext(
      `${buildDeclaredRouteMatcherSnippet()}\n${buildFramedAnchorInterceptorSnippet()}\nglobalThis.install = installRuntimeNavigationBoundary; globalThis.goAuth = dispatchAuthorizedStandaloneLocationAssign;`,
      ctx
    );
    if (typeof ctx.install !== 'function' || typeof ctx.goAuth !== 'function') {
      throw new Error('Expected runtime navigation boundary entry points');
    }
    expect(ctx.install()).toBe(true);

    // Direct cross-origin and undeclared navigations are prevented
    let externalBlocked = false;
    navListener?.({
      cancelable: true,
      hashChange: false,
      destination: { url: 'https://evil.example/steal' },
      preventDefault: () => {
        externalBlocked = true;
      },
    });
    expect(externalBlocked).toBe(true);

    let undeclaredBlocked = false;
    navListener?.({
      cancelable: true,
      hashChange: false,
      destination: { url: 'https://shop.ogabassey.com/secret-admin' },
      preventDefault: () => {
        undeclaredBlocked = true;
      },
    });
    expect(undeclaredBlocked).toBe(true);

    // Authorized SDK navigation to declared route succeeds
    ctx.goAuth('/collections/phones?brand=Apple');
    expect(assigned).toEqual(['/collections/phones?brand=Apple']);
  });
});
