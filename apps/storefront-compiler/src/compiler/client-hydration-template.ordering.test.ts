import vm from 'node:vm';
import { describe, expect, it } from 'vitest';
import { buildClientHydrationEntrySource } from './client-hydration-template';

describe('client-hydration-template ordering & fail-closed SSR inertness', () => {
  it('cancels SSR link activations immediately and marks #root inert on DOMContentLoaded when standalone Navigation API is unavailable', async () => {
    const entrySrc = buildClientHydrationEntrySource(
      'src/App.tsx',
      {},
      [{ path: '/', view: 'home' }],
      undefined,
      'https://ogabassey.mybaci.store',
      'full-code'
    )
      .replace(
        "import { CommerceProvider, createCommerceClient } from '@baci/experience-sdk';",
        'const CommerceProvider = (p) => p.children; const createCommerceClient = (fn) => ({ navigation: { go: (path) => fn("navigation.go", { path }), open: (path) => fn("navigation.open", { path }) }, checkout: { open: () => fn("checkout.open", {}) } });'
      )
      .replace(
        "import { createElement, useEffect } from 'react';",
        'const createElement = () => ({}); const useEffect = () => {};'
      )
      .replace(
        "import { hydrateRoot } from 'react-dom/client';",
        'const hydrateRoot = () => ({ render: () => {} });'
      )
      .replace(
        'const mod = await import("./src/App.tsx");',
        'globalThis.__appImported = true; const mod = { default: () => null };'
      );

    let captureClick: ((ev: unknown) => void) | undefined;
    let clearedChildren = false;
    let rootMounted = false;
    const domReadyCallbacks: (() => void)[] = [];
    const rootStub: Record<string, unknown> = {
      inert: false,
      setAttribute: () => {},
      replaceChildren: () => {
        clearedChildren = true;
      },
      addEventListener: () => {},
    };
    const winSelf: Record<string, unknown> = {
      location: { origin: 'https://ogabassey.mybaci.store', assign: () => {} },
      open: () => ({}),
      navigation: undefined,
      addEventListener: (
        t: string,
        cb: (ev: unknown) => void,
        cap?: boolean
      ) => {
        if (t === 'click' && cap) captureClick = cb;
      },
      removeEventListener: () => {},
    };
    winSelf.parent = winSelf;
    vm.runInNewContext(entrySrc, {
      URL,
      URLSearchParams,
      window: winSelf,
      document: {
        readyState: 'loading',
        addEventListener: (t: string, cb: () => void) => {
          if (t === 'DOMContentLoaded') domReadyCallbacks.push(cb);
        },
        getElementById: (id: string) =>
          id === 'root'
            ? rootMounted
              ? rootStub
              : null
            : {
                textContent:
                  '{"view":"home","pathname":"/","merchantSlug":"ogabassey","publicDataRevision":"1:1"}',
              },
      },
    });
    expect(captureClick).toBeTypeOf('function');

    let canceled = false;
    const anchor = {
      tagName: 'A',
      parentNode: null,
      getAttribute: (k: string) =>
        k === 'href' ? 'https://attacker.example' : null,
    };
    captureClick?.({
      type: 'click',
      button: 0,
      cancelable: true,
      defaultPrevented: false,
      target: anchor,
      composedPath: () => [anchor],
      preventDefault: () => {
        canceled = true;
      },
    });
    expect(canceled).toBe(true);

    rootMounted = true;
    for (const cb of domReadyCallbacks) cb();
    await Promise.resolve();
    await Promise.resolve();
    expect(rootStub.inert).toBe(true);
    expect(clearedChildren).toBe(true);
  });

  it('registers framed capture link interceptor before merchant module evaluation listeners', async () => {
    const entrySrc = buildClientHydrationEntrySource(
      'src/App.tsx',
      {},
      [
        { path: '/', view: 'home' },
        { path: '/collections/:category', view: 'collection' },
      ],
      undefined,
      'https://shop.ogabassey.com',
      'composable',
      'ogabassey'
    )
      .replace(
        "import { CommerceProvider, createCommerceClient } from '@baci/experience-sdk';",
        'const CommerceProvider = (p) => p.children; const createCommerceClient = (fn) => ({ navigation: { go: (path) => fn("navigation.go", { path }), open: (path) => fn("navigation.open", { path }) }, checkout: { open: () => fn("checkout.open", {}) } });'
      )
      .replace(
        "import { createElement, useEffect } from 'react';",
        'const createElement = () => ({}); const useEffect = () => {};'
      )
      .replace(
        "import { hydrateRoot } from 'react-dom/client';",
        'const hydrateRoot = () => { globalThis.__ready?.(); return { render: () => {} }; };'
      )
      .replace(
        'const mod = await import("./src/App.tsx");',
        'window.addEventListener("click", (ev) => { ev.stopImmediatePropagation(); }, true); const mod = { default: () => null };'
      );

    let onMsg: ((ev: unknown) => void) | undefined;
    let portHandler: ((ev: unknown) => void) | undefined;
    const captureListeners: ((ev: Record<string, unknown>) => void)[] = [];
    const sent: Record<string, unknown>[] = [];
    let resolveReady!: () => void;
    const ready = new Promise<void>((r) => {
      resolveReady = r;
    });
    const parentWin = {};
    const ctx: Record<string, unknown> = {
      URL,
      URLSearchParams,
      __ready: () => resolveReady(),
      window: {
        location: { origin: 'https://worker.example', assign: () => {} },
        open: () => ({}),
        navigation: { currentEntry: null, addEventListener: () => {} },
        parent: parentWin,
        addEventListener: (
          t: string,
          cb: (ev: Record<string, unknown>) => void,
          opts?: unknown
        ) => {
          if (t === 'message') onMsg = cb as (ev: unknown) => void;
          const isCap =
            opts === true ||
            Boolean(
              opts &&
                typeof opts === 'object' &&
                (opts as { capture?: boolean }).capture
            );
          if (t === 'click' && isCap) captureListeners.push(cb);
        },
        removeEventListener: () => {},
      },
      document: {
        getElementById: (id: string) =>
          id === 'root'
            ? { addEventListener: () => {} }
            : id === '__BACI_STOREFRONT_STATE__'
              ? {
                  textContent:
                    '{"view":"home","pathname":"/","merchantSlug":"ogabassey","publicDataRevision":"1:1"}',
                }
              : null,
        addEventListener: () => {},
      },
    };
    vm.runInNewContext(entrySrc, ctx);
    await ready;

    let resolveNavSent!: () => void;
    const navSent = new Promise<void>((r) => {
      resolveNavSent = r;
    });
    onMsg?.({
      source: parentWin,
      origin: 'https://shop.ogabassey.com',
      data: {
        type: 'baci-experience-connect',
        nonce: 'n-ord',
        instanceId: 'i1',
        buildDigest: 'a'.repeat(64),
      },
      ports: [
        {
          start: () => {},
          postMessage: (m: Record<string, unknown>) => {
            sent.push(m);
            if (m.method === 'navigation.go') resolveNavSent();
          },
          set onmessage(fn: (ev: unknown) => void) {
            portHandler = fn;
          },
        },
      ],
    });
    expect(portHandler).toBeDefined();

    const anchor = {
      tagName: 'A',
      parentNode: null,
      getAttribute: (k: string) =>
        k === 'href' ? '/collections/phones' : null,
    };
    let stoppedImmediate = false;
    let prevented = false;
    const clickEv = {
      type: 'click',
      button: 0,
      cancelable: true,
      get defaultPrevented() {
        return prevented;
      },
      target: anchor,
      composedPath: () => [anchor],
      preventDefault: () => {
        prevented = true;
      },
      stopImmediatePropagation: () => {
        stoppedImmediate = true;
      },
    };
    for (const fn of captureListeners) {
      if (stoppedImmediate) break;
      fn(clickEv);
    }
    await navSent;
    expect(sent.some((m) => m.method === 'navigation.go')).toBe(true);
  });
});
