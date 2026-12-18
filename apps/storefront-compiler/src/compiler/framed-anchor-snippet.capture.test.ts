import vm from 'node:vm';
import { describe, expect, it } from 'vitest';
import { buildFramedAnchorInterceptorSnippet } from './framed-anchor-snippet';
import { buildDeclaredRouteMatcherSnippet } from './route-matcher-snippet';

describe('framed-anchor-snippet capture activation', () => {
  it('activates framed links from capture boundary when a descendant stops propagation without preventDefault', () => {
    const winCap = new Map<string, ((ev: unknown) => void)[]>();
    const queued: (() => void)[] = [];
    const goCalls: string[] = [];
    class DeterministicChannel {
      port1: { onmessage: (() => void) | null; close: () => void } = {
        onmessage: null,
        close: () => {},
      };
      port2 = {
        postMessage: () => queued.push(() => this.port1.onmessage?.()),
        close: () => {},
      };
    }
    const rootEl = { addEventListener: () => {} };
    const ctx: {
      attach?: (
        c: unknown,
        com: unknown,
        init: unknown,
        getP: () => string
      ) => void;
      [key: string]: unknown;
    } = {
      DECLARED_ROUTES: [{ path: '/collections/:handle', view: 'collection' }],
      TRUSTED_HOST_ORIGIN: 'https://shop.ogabassey.com',
      MessageChannel: DeterministicChannel,
      WeakSet,
      Promise,
      URL,
      Object,
      Array,
      Math,
      decodeURIComponent,
      window: {
        parent: {},
        open: () => ({}),
        location: { origin: 'https://shop.ogabassey.com', assign: () => {} },
        addEventListener: (
          t: string,
          cb: (ev: unknown) => void,
          cap?: unknown
        ) => {
          if (cap === true) {
            const l = winCap.get(t) ?? [];
            l.push(cb);
            winCap.set(t, l);
          }
        },
      },
      document: rootEl,
    };
    vm.runInNewContext(
      `${buildDeclaredRouteMatcherSnippet()}\n${buildFramedAnchorInterceptorSnippet('ogabassey')}\nglobalThis.attach = attachFramedNavigationInterceptors;`,
      ctx
    );
    ctx.attach?.(
      rootEl,
      {
        navigation: {
          go: (p: string) => {
            goCalls.push(p);
            return { status: 'ok' };
          },
          open: () => ({ status: 'ok', value: { presented: true } }),
        },
        checkout: { open: () => {} },
      },
      { merchantSlug: 'ogabassey', pathname: '/' },
      () => '/'
    );

    const anchor = {
      tagName: 'A',
      hasAttribute: (k: string) => k === 'href',
      getAttribute: (k: string) =>
        k === 'href' ? '/collections/phones?brand=Apple#specs' : null,
      parentElement: rootEl,
    };
    const childSpan = { tagName: 'SPAN', parentElement: anchor };

    const stopOnlyEv = {
      type: 'click',
      button: 0,
      cancelable: true,
      defaultPrevented: false,
      target: childSpan,
      stopPropagation() {},
      preventDefault() {
        this.defaultPrevented = true;
      },
    };
    for (const fn of winCap.get('click') ?? []) fn(stopOnlyEv);
    stopOnlyEv.stopPropagation();
    while (queued.length > 0) queued.shift()?.();
    expect(goCalls).toEqual(['/collections/phones?brand=Apple#specs']);

    const preventedEv = {
      type: 'click',
      button: 0,
      cancelable: true,
      defaultPrevented: false,
      target: childSpan,
      stopPropagation() {},
      preventDefault() {
        this.defaultPrevented = true;
      },
    };
    for (const fn of winCap.get('click') ?? []) fn(preventedEv);
    preventedEv.stopPropagation();
    preventedEv.preventDefault();
    while (queued.length > 0) queued.shift()?.();
    expect(goCalls).toEqual(['/collections/phones?brand=Apple#specs']);
  });
});
