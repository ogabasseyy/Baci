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
      'https://shop.ogabassey.com',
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
    vm.runInNewContext(stubHydrationEntry(entrySrc), {
      URL,
      URLSearchParams,
      Object,
      window: winObj,
      document: {
        getElementById: (id: string) =>
          id === 'root'
            ? { addEventListener: () => {} }
            : {
                textContent:
                  '{"view":"home","pathname":"/","merchantSlug":"ogabassey","publicDataRevision":"1:1"}',
              },
      },
    });
    expect(onMsg).toBeDefined();
    expect(winObj.open()).toBeNull();

    const sent: unknown[] = [];
    onMsg?.({
      source: parentWin,
      origin: 'https://shop.ogabassey.com',
      data: {
        type: 'baci-experience-connect',
        nonce: 'n-fc',
        instanceId: 'i1',
        buildDigest: 'a'.repeat(64),
      },
      ports: [{ start: () => {}, postMessage: (m: unknown) => sent.push(m) }],
    });
    expect(sent).toHaveLength(0);

    onMsg?.({
      source: parentWin,
      origin: 'https://usebaci.com',
      data: {
        type: 'baci-experience-connect',
        nonce: 'n-preview',
        instanceId: 'i1',
        buildDigest: 'a'.repeat(64),
      },
      ports: [{ start: () => {}, postMessage: (m: unknown) => sent.push(m) }],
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
      'https://shop.ogabassey.com',
      'full-code'
    );
    for (const navStub of [
      undefined,
      { currentEntry: null, addEventListener: () => {} },
    ]) {
      const winSelf: Record<string, unknown> = {
        location: { origin: 'https://shop.ogabassey.com', assign: () => {} },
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
});
