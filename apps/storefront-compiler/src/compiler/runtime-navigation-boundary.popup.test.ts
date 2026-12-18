import vm from 'node:vm';
import { describe, expect, it } from 'vitest';
import { buildDeclaredRouteMatcherSnippet } from './route-matcher-snippet';
import { buildRuntimeNavigationBoundarySnippet } from './runtime-navigation-boundary';

describe('runtime-navigation-boundary popup activation', () => {
  it('reserves _blank browsing context synchronously during user activation and closes it if merchant preventDefault cancels the click', () => {
    const postTasks: (() => void)[] = [];
    class FakeMsgChannel {
      port1: { onmessage: (() => void) | null; close: () => void } = {
        onmessage: null,
        close: () => {},
      };
      port2 = {
        postMessage: () => {
          const cb = this.port1.onmessage;
          if (cb) postTasks.push(cb);
        },
        close: () => {},
      };
    }

    let userActive = false;
    const opened: Array<{
      href: string;
      hadActivation: boolean;
      closed: boolean;
      opener: unknown;
    }> = [];
    const winCapture = new Map<string, ((ev: unknown) => void)[]>();
    const winSelf: Record<string, unknown> = {
      location: {
        origin: 'https://shop.ogabassey.com',
        href: 'https://shop.ogabassey.com/',
        assign: () => {},
      },
      open: (href: string) => {
        if (!userActive) return null;
        userActive = false;
        const entry = {
          href,
          hadActivation: true,
          closed: false,
          opener: {} as unknown,
        };
        opened.push(entry);
        return {
          get opener() {
            return entry.opener;
          },
          set opener(v: unknown) {
            entry.opener = v;
          },
          close: () => {
            entry.closed = true;
          },
          location: {
            replace: (next: string) => {
              entry.href = next;
            },
          },
        };
      },
      navigation: {
        currentEntry: { url: 'https://shop.ogabassey.com/' },
        addEventListener: () => {},
      },
      addEventListener: (
        t: string,
        cb: (ev: unknown) => void,
        cap?: unknown
      ) => {
        if (cap === true) {
          winCapture.set(t, [...(winCapture.get(t) ?? []), cb]);
        }
      },
      removeEventListener: () => {},
    };
    winSelf.parent = winSelf;

    class SimpleEvent {
      #type: string;
      #target: unknown;
      #metaKey: boolean;
      #defPrev = false;
      constructor(type: string, target: unknown, metaKey = false) {
        this.#type = type;
        this.#target = target;
        this.#metaKey = metaKey;
      }
      get type() {
        return this.#type;
      }
      get cancelable() {
        return true;
      }
      get target() {
        return this.#target;
      }
      get metaKey() {
        return this.#metaKey;
      }
      preventDefault() {
        this.#defPrev = true;
      }
      get defaultPrevented() {
        return this.#defPrev;
      }
    }

    const ctx: Record<string, unknown> = {
      DECLARED_ROUTES: [
        { path: '/', view: 'home' },
        { path: '/products/:handle', view: 'product' },
      ],
      Event: SimpleEvent,
      MouseEvent: SimpleEvent,
      MessageChannel: FakeMsgChannel,
      window: winSelf,
      document: { baseURI: 'https://shop.ogabassey.com/' },
      URL,
    };
    vm.runInNewContext(
      `${buildDeclaredRouteMatcherSnippet()}\n${buildRuntimeNavigationBoundarySnippet('ogabassey')}\nglobalThis.ok = installRuntimeNavigationBoundary(); globalThis.sdkOpen = openAuthorizedStandaloneWindow;`,
      ctx
    );
    expect(ctx.ok).toBe(true);

    const anchor = {
      tagName: 'A',
      baseURI: 'https://shop.ogabassey.com/',
      getAttribute: (n: string) =>
        n === 'href' ? '/products/iphone-16' : n === 'target' ? '_blank' : null,
      getAttributeNS: () => null,
      parentNode: null,
    };

    // 1. Canceled click reserves synchronously during activation, then closes after preventDefault()
    const canceledEv = new SimpleEvent('click', anchor);
    userActive = true;
    for (const fn of winCapture.get('click') ?? []) fn(canceledEv);
    canceledEv.preventDefault();
    userActive = false;
    while (postTasks.length > 0) postTasks.shift()?.();
    expect(opened[0]).toMatchObject({
      href: 'about:blank',
      hadActivation: true,
      closed: true,
    });

    // 2. Uncanceled click reserves synchronously during activation, then navigates to destination after activation expires
    const allowedEv = new SimpleEvent('click', anchor);
    userActive = true;
    for (const fn of winCapture.get('click') ?? []) fn(allowedEv);
    userActive = false;
    while (postTasks.length > 0) postTasks.shift()?.();
    expect(opened[1]).toMatchObject({
      href: 'https://shop.ogabassey.com/products/iphone-16',
      hadActivation: true,
      closed: false,
      opener: null,
    });

    // 3. Meta-click on SDK Link: capture consumes single-use user activation, SDK calls preventDefault() + openAuthorizedStandaloneWindow(), claims reservation without closing it
    const sdkAnchor = {
      tagName: 'A',
      baseURI: 'https://shop.ogabassey.com/',
      getAttribute: (n: string) =>
        n === 'href' ? '/products/iphone-16' : null,
      getAttributeNS: () => null,
      parentNode: null,
    };
    const metaEv = new SimpleEvent('click', sdkAnchor, true);
    userActive = true;
    for (const fn of winCapture.get('click') ?? []) fn(metaEv);
    metaEv.preventDefault();
    const sdkWin = (ctx.sdkOpen as (p: string) => unknown)(
      '/products/iphone-16'
    );
    expect(sdkWin).not.toBeNull();
    while (postTasks.length > 0) postTasks.shift()?.();
    expect(opened).toHaveLength(3);
    expect(opened[2]).toMatchObject({
      href: 'https://shop.ogabassey.com/products/iphone-16',
      hadActivation: true,
      closed: false,
      opener: null,
    });
  });
});
