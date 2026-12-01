import vm from 'node:vm';
import { describe, expect, it } from 'vitest';
import { buildDeclaredRouteMatcherSnippet } from './route-matcher-snippet';
import { buildRuntimeNavigationBoundarySnippet } from './runtime-navigation-boundary';

describe('runtime-navigation-boundary checkout handoff', () => {
  it('permits same-origin /checkout and compiler-bound https://<merchantSlug>.usebaci.com handoff while blocking foreign tenants', async () => {
    let navListener: ((ev: unknown) => void) | undefined;
    const winCapture = new Map<string, ((ev: unknown) => void)[]>();
    const assignedUrls: string[] = [];
    const queuedTasks: (() => void)[] = [];

    class DeterministicMessageChannel {
      port1: { onmessage: (() => void) | null; close: () => void } = {
        onmessage: null,
        close: () => {},
      };
      port2 = {
        postMessage: () => queuedTasks.push(() => this.port1.onmessage?.()),
        close: () => {},
      };
    }

    class FakeEvent {
      nativeCanceled = false;
      readonly #type: string;
      readonly #target: unknown;
      constructor(t: string, tgt: unknown = null) {
        this.#type = t;
        this.#target = tgt;
      }
      get type() {
        return this.#type;
      }
      get cancelable() {
        return true;
      }
      get defaultPrevented() {
        return this.nativeCanceled;
      }
      get target() {
        return this.#target;
      }
      composedPath() {
        return this.#target ? [this.#target] : [];
      }
      preventDefault() {
        this.nativeCanceled = true;
      }
    }

    class FakeAnchor {
      readonly tagName = 'A';
      readonly baseURI = 'https://shop.ogabassey.com/';
      readonly parentNode = null;
      readonly #href: string;
      constructor(href: string) {
        this.#href = href;
      }
      getAttribute(n: string) {
        return n === 'href' ? this.#href : null;
      }
    }

    class FakeDestination {
      readonly #u: string;
      constructor(u: string) {
        this.#u = u;
      }
      get url() {
        return this.#u;
      }
    }

    class FakeNavigateEvent extends FakeEvent {
      readonly #d: FakeDestination;
      constructor(u: string) {
        super('navigate', null);
        this.#d = new FakeDestination(u);
      }
      get hashChange() {
        return false;
      }
      get destination() {
        return this.#d;
      }
    }

    const winSelf: Record<string, unknown> = {
      location: {
        origin: 'https://shop.ogabassey.com',
        href: 'https://shop.ogabassey.com/',
        assign: (u: string) => assignedUrls.push(u),
      },
      open: () => ({ opener: {} }),
      navigation: {
        currentEntry: { url: 'https://shop.ogabassey.com/' },
        addEventListener: (_t: string, cb: (ev: unknown) => void) => {
          navListener = cb;
        },
      },
      addEventListener: (t: string, cb: (ev: unknown) => void, o?: unknown) => {
        if (o === true) {
          const list = winCapture.get(t) ?? [];
          list.push(cb);
          winCapture.set(t, list);
        }
      },
      removeEventListener: () => {},
    };
    winSelf.parent = winSelf;

    const ctx: { ready?: boolean; [key: string]: unknown } = {
      DECLARED_ROUTES: [{ path: '/', view: 'home' }],
      Event: FakeEvent,
      HTMLElement: FakeAnchor,
      NavigateEvent: FakeNavigateEvent,
      NavigationDestination: FakeDestination,
      MessageChannel: DeterministicMessageChannel,
      window: winSelf,
      document: {
        baseURI: 'https://shop.ogabassey.com/',
        getElementById: () => ({
          textContent: '{"merchantSlug":"otherstore"}',
        }),
      },
      URL,
      decodeURIComponent,
    };

    vm.runInNewContext(
      `${buildDeclaredRouteMatcherSnippet()}\n${buildRuntimeNavigationBoundarySnippet('ogabassey')}\nglobalThis.ready = installRuntimeNavigationBoundary();`,
      ctx
    );
    expect(ctx.ready).toBe(true);

    const clickHref = (href: string) => {
      const ev = new FakeEvent('click', new FakeAnchor(href));
      for (const fn of winCapture.get('click') ?? []) fn(ev);
      while (queuedTasks.length > 0) queuedTasks.shift()?.();
    };

    clickHref('/checkout');
    clickHref('https://ogabassey.usebaci.com/checkout');
    clickHref('https://ogabassey.usebaci.com/cart#handoff=tok&hid=h1');
    clickHref('https://otherstore.usebaci.com/checkout');
    clickHref('https://ogabassey.usebaci.com/account');

    expect(assignedUrls).toEqual([
      'https://shop.ogabassey.com/checkout',
      'https://ogabassey.usebaci.com/checkout',
      'https://ogabassey.usebaci.com/cart#handoff=tok&hid=h1',
    ]);

    const checkoutNav = new FakeNavigateEvent(
      'https://ogabassey.usebaci.com/checkout'
    );
    navListener?.(checkoutNav);
    expect(checkoutNav.nativeCanceled).toBe(false);

    const foreignNav = new FakeNavigateEvent(
      'https://otherstore.usebaci.com/checkout'
    );
    navListener?.(foreignNav);
    expect(foreignNav.nativeCanceled).toBe(true);
  });
});
