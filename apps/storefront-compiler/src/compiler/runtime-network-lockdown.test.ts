import vm from 'node:vm';
import { describe, expect, it } from 'vitest';
import { buildRuntimeDomPrimitivesSnippet } from './runtime-dom-primitives';
import { buildRuntimeNetworkLockdownSnippet } from './runtime-network-lockdown';

describe('runtime-network-lockdown', () => {
  it('blocks same-origin /api/* fetches, forces credentials:omit + redirect:error on /_baci/catalog, and disables XHR/WebSocket/sendBeacon', async () => {
    const calls: { url: string; init: Record<string, unknown> }[] = [];
    class FakeXHR {
      open() {}
      send() {}
    }
    class FakeIFrame {
      get contentWindow() {
        return { fetch: () => 'escaped' };
      }
      get contentDocument() {
        return {};
      }
    }
    class FakeAnchor {
      get ping() {
        return '/api/leak';
      }
      set ping(_v: string) {}
    }
    const navObj: Record<string, unknown> = { sendBeacon: () => true };
    const winObj: Record<string, unknown> = {
      location: { origin: 'https://shop.ogabassey.com' },
      fetch: async (url: string, init: Record<string, unknown>) => {
        calls.push({ url, init });
        return { ok: true };
      },
      XMLHttpRequest: FakeXHR,
    };
    const ctx: Record<string, unknown> = {
      URL,
      Request,
      Promise,
      TypeError,
      Object,
      Function,
      String,
      window: winObj,
      navigator: navObj,
      XMLHttpRequest: FakeXHR,
      HTMLIFrameElement: FakeIFrame,
      HTMLAnchorElement: FakeAnchor,
    };
    ctx.globalThis = ctx;
    vm.runInNewContext(
      `${buildRuntimeDomPrimitivesSnippet()}\n${buildRuntimeNetworkLockdownSnippet()}\nlockClientNetworkIntrinsics('https://shop.ogabassey.com');`,
      ctx
    );
    const guardedFetch = winObj.fetch as (
      input: unknown,
      init?: Record<string, unknown>
    ) => Promise<unknown>;

    await expect(
      guardedFetch('/api/storefront/customer/wallet?merchant=ogabassey', {
        credentials: 'include',
      })
    ).rejects.toThrow(
      /Same-origin credentialed storefront API access is forbidden/
    );

    await expect(
      guardedFetch(
        new Request('https://shop.ogabassey.com/api/orders', {
          credentials: 'include',
        })
      )
    ).rejects.toThrow(
      /Same-origin credentialed storefront API access is forbidden/
    );

    await guardedFetch('/_baci/catalog?op=route&path=%2F', {
      credentials: 'include',
    });
    expect(calls).toHaveLength(1);
    expect(calls[0]).toEqual({
      url: 'https://shop.ogabassey.com/_baci/catalog?op=route&path=%2F',
      init: {
        method: 'GET',
        credentials: 'omit',
        redirect: 'error',
      },
    });

    expect(() => new (winObj.XMLHttpRequest as new () => unknown)()).toThrow(
      /XMLHttpRequest is disabled/
    );
    expect((navObj.sendBeacon as () => boolean)()).toBe(false);
    expect(new FakeIFrame().contentWindow).toBeNull();
    expect(new FakeIFrame().contentDocument).toBeNull();
    expect(new FakeAnchor().ping).toBe('');
  });
});
