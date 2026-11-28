import vm from 'node:vm';
import { describe, expect, it } from 'vitest';
import { buildDeclaredRouteMatcherSnippet } from './route-matcher-snippet';
import { buildRuntimeNavigationBoundarySnippet } from './runtime-navigation-boundary';

describe('runtime-navigation-boundary', () => {
  it('honors onclick return false (including after stopPropagation), contextmenu non-interference, downloads, and deterministic post-dispatch replay while blocking SVG xlink:href + TOCTOU swaps', async () => {
    let navListener: ((ev: unknown) => void) | undefined;
    const winCapture = new Map<string, ((ev: unknown) => void)[]>();
    const winBubble = new Map<string, ((ev: unknown) => void)[]>();
    const openedUrls: { href: string; hadUserActivation: boolean }[] = [];
    const assignedUrls: string[] = [];
    const downloadedLinks: { href: string; download: string }[] = [];
    const queuedPostDispatchTasks: (() => void)[] = [];
    let transientUserActivation = false;

    class DeterministicMessageChannel {
      port1: { onmessage: (() => void) | null; close: () => void } = {
        onmessage: null,
        close: () => {},
      };
      port2 = {
        postMessage: () =>
          queuedPostDispatchTasks.push(() => this.port1.onmessage?.()),
        close: () => {},
      };
    }
    const drainPostDispatchQueue = () => {
      while (queuedPostDispatchTasks.length > 0)
        queuedPostDispatchTasks.shift()?.();
    };

    class FakeEvent {
      nativeCanceled = false;
      propagationStopped = false;
      readonly #type: string;
      readonly #cancelable: boolean;
      readonly #target: unknown;
      readonly #path: unknown[];
      constructor(t: string, c = true, tgt: unknown = null, p?: unknown[]) {
        this.#type = t;
        this.#cancelable = c;
        this.#target = tgt;
        this.#path = p ?? (tgt ? [tgt] : []);
      }
      get type() {
        return this.#type;
      }
      get cancelable() {
        return this.#cancelable;
      }
      get defaultPrevented() {
        return this.nativeCanceled;
      }
      get target() {
        return this.#target;
      }
      composedPath() {
        return this.#path;
      }
      markNativeReturnFalseCancel() {
        if (this.#cancelable) this.nativeCanceled = true;
      }
      stopPropagation() {
        this.propagationStopped = true;
      }
      preventDefault() {
        if (this.#cancelable) this.nativeCanceled = true;
      }
    }

    class FakeHTMLElement {
      #onclick: ((ev: FakeEvent) => unknown) | null = null;
      readonly tagName = 'A';
      readonly baseURI = 'https://shop.ogabassey.com/products/iphone-16';
      readonly parentNode = null;
      hrefAttr: string | null;
      extra: Record<string, string>;
      constructor(href: string | null, extra: Record<string, string> = {}) {
        this.hrefAttr = href;
        this.extra = extra;
      }
      get onclick() {
        return this.#onclick;
      }
      set onclick(fn: ((ev: FakeEvent) => unknown) | null) {
        this.#onclick = fn;
      }
      invokeStoredOnClick(ev: FakeEvent) {
        if (this.#onclick && this.#onclick.call(this, ev) === false) {
          ev.markNativeReturnFalseCancel();
        }
      }
      setAttribute(k: string, v: string) {
        if (k === 'href') this.hrefAttr = v;
        else this.extra[k] = v;
      }
      getAttribute(n: string) {
        return n === 'href' ? this.hrefAttr : (this.extra[n] ?? null);
      }
      click() {
        downloadedLinks.push({
          href: this.hrefAttr ?? '',
          download: this.extra.download ?? '',
        });
      }
    }

    class FakeDestination {
      #u: string;
      constructor(u: string) {
        this.#u = u;
      }
      get url() {
        return this.#u;
      }
    }
    class FakeNavigateEvent extends FakeEvent {
      #d: FakeDestination;
      constructor(u: string) {
        super('navigate', true, null);
        this.#d = new FakeDestination(u);
      }
      get hashChange() {
        return false;
      }
      get destination() {
        return this.#d;
      }
    }

    // Simulate merchant-rendered duplicate id="__BACI_STOREFRONT_STATE__" clobbering DOM with a foreign tenant slug
    const fakeDoc = {
      baseURI: 'https://shop.ogabassey.com/products/iphone-16',
      createElement: () => new FakeHTMLElement(null),
      getElementById: (id: string) =>
        id === '__BACI_STOREFRONT_STATE__'
          ? { textContent: '{"merchantSlug":"otherstore"}' }
          : null,
    };

    const winSelf: Record<string, unknown> = {
      location: {
        origin: 'https://shop.ogabassey.com',
        href: 'https://shop.ogabassey.com/products/iphone-16',
        assign: (u: string) => assignedUrls.push(u),
      },
      open: (href: string) => {
        openedUrls.push({ href, hadUserActivation: transientUserActivation });
        transientUserActivation = false;
        return { opener: {} };
      },
      navigation: {
        currentEntry: { url: 'https://shop.ogabassey.com/products/iphone-16' },
        addEventListener: (_t: string, cb: (ev: unknown) => void) => {
          navListener = cb;
        },
      },
      addEventListener: (t: string, cb: (ev: unknown) => void, o?: unknown) => {
        const m = o === true ? winCapture : winBubble;
        const l = m.get(t) ?? [];
        if (!l.includes(cb)) l.push(cb);
        m.set(t, l);
      },
      removeEventListener: (
        t: string,
        cb: (ev: unknown) => void,
        o?: unknown
      ) => {
        const m = o === true ? winCapture : winBubble;
        m.set(
          t,
          (m.get(t) ?? []).filter((fn) => fn !== cb)
        );
      },
    };
    winSelf.parent = winSelf;

    const ctx: { ready?: boolean; [key: string]: unknown } = {
      DECLARED_ROUTES: [
        { path: '/', view: 'home' },
        { path: '/products/:handle', view: 'product' },
      ],
      Event: FakeEvent,
      HTMLElement: FakeHTMLElement,
      NavigateEvent: FakeNavigateEvent,
      NavigationDestination: FakeDestination,
      MessageChannel: DeterministicMessageChannel,
      window: winSelf,
      document: fakeDoc,
      URL,
      decodeURIComponent,
    };

    vm.runInNewContext(
      `${buildDeclaredRouteMatcherSnippet()}\n${buildRuntimeNavigationBoundarySnippet('ogabassey')}\nglobalThis.ready = installRuntimeNavigationBoundary();\nglobalThis.Boolean = () => true;`,
      ctx
    );
    expect(ctx.ready).toBe(true);

    const dispatchClick = async (ev: FakeEvent, anchor?: FakeHTMLElement) => {
      transientUserActivation = true;
      for (const fn of [...(winCapture.get('click') ?? [])]) {
        fn(ev);
        await Promise.resolve();
      }
      if (anchor && !ev.propagationStopped) {
        anchor.invokeStoredOnClick(ev);
        await Promise.resolve();
      }
      if (!ev.propagationStopped) {
        for (const fn of [...(winBubble.get('click') ?? [])]) {
          fn(ev);
          await Promise.resolve();
        }
      }
      drainPostDispatchQueue();
      transientUserActivation = false;
    };

    // 1. onclick calling stopPropagation() + returning false suppresses replay; contextmenu stopPropagation is untouched
    const stopFalseAnchor = new FakeHTMLElement('/products/ipad');
    stopFalseAnchor.onclick = (ev) => {
      ev.stopPropagation();
      return false;
    };
    await dispatchClick(
      new FakeEvent('click', true, stopFalseAnchor),
      stopFalseAnchor
    );
    expect(assignedUrls).toHaveLength(0);

    const ctxMenuEv = new FakeEvent('contextmenu', true, stopFalseAnchor);
    ctxMenuEv.stopPropagation();
    expect(ctxMenuEv.nativeCanceled).toBe(false);

    // 2. onclick calling stopPropagation() ONLY (without return false) replays validated capture destination despite TOCTOU swap
    const toctouAnchor = new FakeHTMLElement('pixel-9');
    toctouAnchor.onclick = (ev) => {
      toctouAnchor.hrefAttr = 'https://evil.example/toctou';
      toctouAnchor.extra.target = '_blank';
      ev.stopPropagation();
    };
    const toctouEv = new FakeEvent('click', true, toctouAnchor);
    await dispatchClick(toctouEv, toctouAnchor);
    expect(toctouEv.nativeCanceled).toBe(true);
    expect(openedUrls).toHaveLength(0);
    expect(assignedUrls).toEqual([
      'https://shop.ogabassey.com/products/pixel-9',
    ]);

    // 3. SVG xlink:href external link cancels native activation AND avoids replay; _blank and download work cleanly
    const svgEvilEv = new FakeEvent('click', true, {
      tagName: 'a',
      baseURI: 'https://shop.ogabassey.com/products/iphone-16',
      getAttribute: (n: string) => (n === 'target' ? '_blank' : null),
      getAttributeNS: () => 'https://evil.example/svg',
      parentNode: null,
    });
    await dispatchClick(svgEvilEv);
    expect(svgEvilEv.nativeCanceled).toBe(true);
    expect(openedUrls).toHaveLength(0);

    const blankAnchor = new FakeHTMLElement('/products/macbook', {
      target: '_blank',
    });
    await dispatchClick(new FakeEvent('click', true, blankAnchor), blankAnchor);
    expect(openedUrls).toEqual([
      {
        href: 'https://shop.ogabassey.com/products/macbook',
        hadUserActivation: true,
      },
    ]);

    const dlAnchor = new FakeHTMLElement('/products/iphone-16', {
      download: 'spec.html',
    });
    await dispatchClick(new FakeEvent('click', true, dlAnchor), dlAnchor);
    expect(downloadedLinks).toEqual([
      {
        href: 'https://shop.ogabassey.com/products/iphone-16',
        download: 'spec.html',
      },
    ]);
    const emptyHrefAnchor = new FakeHTMLElement('');
    await dispatchClick(
      new FakeEvent('click', true, emptyHrefAnchor),
      emptyHrefAnchor
    );
    expect(assignedUrls).toEqual([
      'https://shop.ogabassey.com/products/pixel-9',
      'https://shop.ogabassey.com/products/iphone-16',
    ]);

    // 4. Standalone trusted checkout handoff (/checkout and https://<merchantSlug>.usebaci.com/checkout) is permitted while foreign tenants are blocked
    const sameOriginCheckout = new FakeHTMLElement('/checkout');
    await dispatchClick(
      new FakeEvent('click', true, sameOriginCheckout),
      sameOriginCheckout
    );
    const trustedHostCheckout = new FakeHTMLElement(
      'https://ogabassey.usebaci.com/checkout'
    );
    await dispatchClick(
      new FakeEvent('click', true, trustedHostCheckout),
      trustedHostCheckout
    );
    const foreignTenantCheckout = new FakeHTMLElement(
      'https://otherstore.usebaci.com/checkout'
    );
    await dispatchClick(
      new FakeEvent('click', true, foreignTenantCheckout),
      foreignTenantCheckout
    );
    const nonCheckoutTenantRoute = new FakeHTMLElement(
      'https://ogabassey.usebaci.com/account'
    );
    await dispatchClick(
      new FakeEvent('click', true, nonCheckoutTenantRoute),
      nonCheckoutTenantRoute
    );
    expect(assignedUrls).toEqual([
      'https://shop.ogabassey.com/products/pixel-9',
      'https://shop.ogabassey.com/products/iphone-16',
      'https://shop.ogabassey.com/checkout',
      'https://ogabassey.usebaci.com/checkout',
    ]);

    const checkoutNavEv = new FakeNavigateEvent(
      'https://ogabassey.usebaci.com/checkout'
    );
    navListener?.(checkoutNavEv);
    expect(checkoutNavEv.nativeCanceled).toBe(false);

    Object.defineProperty(FakeNavigateEvent.prototype, 'hashChange', {
      configurable: true,
      get: () => true,
    });
    const navEv = new FakeNavigateEvent('https://evil.example/exfil');
    navListener?.(navEv);
    expect(navEv.nativeCanceled).toBe(true);
  });
});
