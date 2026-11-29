import vm from 'node:vm';
import { describe, expect, it } from 'vitest';
import { buildClientHydrationEntrySource } from './client-hydration-template';

function stubHydrationEntry(entrySrc: string): string {
  return entrySrc
    .replace(
      "import { CommerceProvider, createCommerceClient } from '@baci/experience-sdk';",
      'const CommerceProvider = (p) => p.children; const createCommerceClient = (fn) => fn;'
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
}

describe('client-hydration-template', () => {
  it('locks window.open and isolates full-code opaque preview frames from published storefront handshakes', () => {
    const entrySrc = buildClientHydrationEntrySource(
      'src/App.tsx',
      {},
      [{ path: '/', view: 'home' }],
      undefined,
      'https://ogabassey.mybaci.store',
      'full-code'
    );
    let onMsg: ((ev: unknown) => void) | undefined;
    const parentWin = {};
    const winObj: { open: () => unknown; [key: string]: unknown } = {
      location: { origin: 'null', assign: () => {} },
      open: () => ({}),
      navigation: { currentEntry: null, addEventListener: () => {} },
      parent: parentWin,
      addEventListener: (t: string, cb: (ev: unknown) => void) => {
        if (t === 'message') onMsg = cb;
      },
      removeEventListener: () => {},
    };
    const stateJson =
      '{"view":"home","pathname":"/","merchantSlug":"ogabassey","publicDataRevision":"1:1"}';
    vm.runInNewContext(stubHydrationEntry(entrySrc), {
      URL,
      URLSearchParams,
      Object,
      window: winObj,
      document: {
        getElementById: (id: string) =>
          id === 'root'
            ? { addEventListener: () => {} }
            : { textContent: stateJson },
      },
    });
    expect(onMsg).toBeDefined();
    expect(winObj.open()).toBeNull();

    const sent: unknown[] = [];
    const mkPort = () => [
      { start: () => {}, postMessage: (m: unknown) => sent.push(m) },
    ];
    const mkData = (nonce: string) => ({
      type: 'baci-experience-connect',
      nonce,
      instanceId: 'i1',
      buildDigest: 'a'.repeat(64),
    });
    onMsg?.({
      source: parentWin,
      origin: 'https://ogabassey.mybaci.store',
      data: mkData('n-fc'),
      ports: mkPort(),
    });
    expect(sent).toHaveLength(0);
    onMsg?.({
      source: parentWin,
      origin: 'https://usebaci.com',
      data: mkData('n-preview'),
      ports: mkPort(),
    });
    expect(sent[0]).toEqual({
      type: 'ready',
      nonce: 'n-preview',
      readiness: 'react-commit/v1',
    });
  });

  it('fails closed in standalone mode without importing merchant code when Navigation API events are disabled or missing', () => {
    const entrySrc = buildClientHydrationEntrySource(
      'src/App.tsx',
      {},
      [{ path: '/', view: 'home' }],
      undefined,
      'https://ogabassey.mybaci.store',
      'full-code'
    );
    for (const navStub of [
      undefined,
      { currentEntry: null, addEventListener: () => {} },
    ]) {
      const winSelf: Record<string, unknown> = {
        location: {
          origin: 'https://ogabassey.mybaci.store',
          assign: () => {},
        },
        open: () => ({}),
        navigation: navStub,
        addEventListener: () => {},
        removeEventListener: () => {},
      };
      winSelf.parent = winSelf;
      const ctx: Record<string, unknown> = {
        URL,
        URLSearchParams,
        Object,
        window: winSelf,
        document: {
          getElementById: (id: string) =>
            id === 'root'
              ? { addEventListener: () => {} }
              : {
                  textContent:
                    '{"view":"home","pathname":"/","merchantSlug":"ogabassey","publicDataRevision":"1:1"}',
                },
        },
      };
      vm.runInNewContext(stubHydrationEntry(entrySrc), ctx);
      expect(ctx.__appImported).toBeUndefined();
    }
  });

  it('forwards validated search and hash suffixes through framed navigation.go requests and remaps declared assets from trusted bootstrap', async () => {
    const entrySrc = buildClientHydrationEntrySource(
      'src/App.tsx',
      { hero: '/assets/hero' },
      [
        { path: '/', view: 'home' },
        { path: '/collections/:category', view: 'collection' },
      ],
      undefined,
      'https://shop.ogabassey.com',
      'composable',
      'ogabassey'
    );
    const stubbed = stubHydrationEntry(entrySrc)
      .replace(
        'const CommerceProvider = (p) => p.children;',
        'const CommerceProvider = (p) => { globalThis.__providerAssets = p.assets; return p.children; };'
      )
      .replace(
        'const createCommerceClient = (fn) => fn;',
        'const createCommerceClient = (fn) => { globalThis.__commerce = fn; return fn; };'
      )
      .replace(
        'const createElement = () => ({}); const useEffect = () => {};',
        'const createElement = (fn, p, ...c) => (typeof fn === "function" ? fn({ ...(p || {}), children: c }) : {}); const useEffect = (fn) => fn();'
      )
      .replace(
        'const hydrateRoot = () => ({ render: () => {} });',
        'const hydrateRoot = () => { globalThis.__onHydrateRoot?.(); return { render: () => {} }; };'
      );
    let onMsg: ((ev: unknown) => void) | undefined;
    let portHandler: ((ev: unknown) => void) | undefined;
    const sent: Record<string, unknown>[] = [];
    const fetchedUrls: string[] = [];
    const parentWin = {};
    const statePayload =
      '{"view":"home","pathname":"/","merchantSlug":"ogabassey","publicDataRevision":"1:1"}';
    let resolveHydrationReady: (() => void) | undefined;
    const hydrationReady = new Promise<void>((resolve) => {
      resolveHydrationReady = resolve;
    });
    const ctx: Record<string, unknown> = {
      URL,
      URLSearchParams,
      __onHydrateRoot: () => resolveHydrationReady?.(),
      fetch: async (url: string) => {
        fetchedUrls.push(url);
        return {
          json: async () => ({
            status: 'ok',
            value: { view: 'collection', title: 'Phones', products: [] },
          }),
        };
      },
      window: {
        location: { origin: 'https://worker.example', assign: () => {} },
        open: () => ({}),
        navigation: { currentEntry: null, addEventListener: () => {} },
        parent: parentWin,
        addEventListener: (t: string, cb: (ev: unknown) => void) => {
          if (t === 'message') onMsg = cb;
        },
        removeEventListener: () => {},
      },
      document: {
        getElementById: (id: string) =>
          id === 'root'
            ? { addEventListener: () => {} }
            : id === '__BACI_STOREFRONT_STATE__'
              ? { textContent: statePayload }
              : null,
        addEventListener: () => {},
      },
    };
    vm.runInNewContext(stubbed, ctx);
    await hydrationReady;
    const port = {
      start: () => {},
      postMessage: (m: Record<string, unknown>) => {
        sent.push(m);
        if (m.method === 'navigation.go') {
          portHandler?.({
            data: {
              type: 'result',
              requestId: m.requestId,
              result: {
                status: 'ok',
                value: {
                  epoch: 2,
                  routeId: 'collection',
                  params: { category: 'phones' },
                  canonicalPath: '/collections/phones?brand=Apple#specs',
                  publicDataRevision: '1:2',
                },
              },
            },
          });
        }
      },
      set onmessage(fn: (ev: unknown) => void) {
        portHandler = fn;
      },
    };
    onMsg?.({
      source: parentWin,
      origin: 'https://shop.ogabassey.com',
      data: {
        type: 'baci-experience-connect',
        nonce: 'n-1',
        instanceId: 'i1',
        buildDigest: 'a'.repeat(64),
      },
      ports: [port],
    });
    const commerce = ctx.__commerce as (
      method: string,
      args: Record<string, unknown>
    ) => Promise<Record<string, unknown>>;
    expect(commerce).toBeTypeOf('function');
    const res = await commerce('navigation.go', {
      path: '/collections/phones?brand=Apple#specs',
    });
    expect(res).toMatchObject({
      status: 'ok',
      value: {
        epoch: 2,
        canonicalPath: '/collections/phones?brand=Apple#specs',
      },
    });
    const navMsg = sent.find((m) => m.method === 'navigation.go');
    expect(navMsg?.args).toEqual({
      path: '/collections/phones?brand=Apple#specs',
    });
    expect((ctx.__providerAssets as Record<string, string>)?.hero).toBe(
      '/assets/hero'
    );
    const digest = 'a'.repeat(64);
    portHandler?.({
      data: {
        type: 'bootstrap',
        bootstrap: {
          assets: {
            hero: `https://shop.ogabassey.com/published/ogabassey/${digest}/assets/hero`,
          },
          route: {
            epoch: 3,
            routeId: 'collection',
            params: { category: 'phones' },
            canonicalPath: '/collections/phones',
            publicDataRevision: '1:2',
          },
          catalog: { revision: '1:2', products: [] },
        },
      },
    });
    expect((ctx.__providerAssets as Record<string, string>)?.hero).toBe(
      `https://shop.ogabassey.com/published/ogabassey/${digest}/assets/hero`
    );
    expect(fetchedUrls.at(-1)).toBe(
      'https://worker.example/_baci/catalog?op=route&path=%2Fcollections%2Fphones'
    );
  });
});
