import vm from 'node:vm';
import { describe, expect, it } from 'vitest';
import { buildRuntimeDomPrimitivesSnippet } from './runtime-dom-primitives';
import { buildStandaloneNavActionsSnippet } from './standalone-nav-actions-snippet';

interface FakePopup {
  target: string;
  replacedHref: string;
  fallbackHref: string;
  opener: unknown;
  closed: boolean;
  location: { replace?: (u: string) => void; href?: string };
  close: () => void;
}

describe('standalone-nav-actions-snippet', () => {
  it('reserves, claims, commits, and closes standalone popups, assigns authorized hrefs, and triggers trusted downloads', () => {
    const popups: FakePopup[] = [];
    const assignedWithAuth: { path: string; authHref: unknown }[] = [];
    const createdDownloads: {
      attrs: Record<string, string>;
      clicked: boolean;
      authHref: unknown;
    }[] = [];

    const ctx: {
      reserve?: () => { win: FakePopup | null; claimed: boolean } | null;
      openWin?: (p: string) => FakePopup | null;
      commitWin?: (w: unknown, u: string) => void;
      closeWin?: (w: unknown) => void;
      assignLoc?: (p: string) => void;
      downloadHref?: (u: string, name: string) => void;
      getAuthHref?: () => unknown;
      isTrustedDownload?: (el: unknown) => boolean;
      [key: string]: unknown;
    } = {
      URL,
      WeakSet,
      WeakMap,
      window: {
        location: {
          origin: 'https://shop.ogabassey.com',
          assign: (p: string) => {
            assignedWithAuth.push({ path: p, authHref: ctx.getAuthHref?.() });
          },
        },
        open: (url: string) => {
          const popup: FakePopup = {
            target: url,
            replacedHref: '',
            fallbackHref: '',
            opener: { parent: true },
            closed: false,
            location: {
              replace: (next: string) => {
                popup.replacedHref = next;
              },
            },
            close() {
              this.closed = true;
            },
          };
          popups.push(popup);
          return popup;
        },
      },
      document: {
        createElement: (tag: string) => {
          expect(tag).toBe('a');
          const rec = {
            attrs: {} as Record<string, string>,
            clicked: false,
            authHref: null as unknown,
          };
          createdDownloads.push(rec);
          const anchor = {
            setAttribute: (k: string, v: string) => {
              rec.attrs[k] = v;
            },
            click: () => {
              expect(ctx.isTrustedDownload?.(anchor)).toBe(true);
              expect(ctx.isTrustedDownload?.({})).toBe(false);
              rec.clicked = true;
              rec.authHref = ctx.getAuthHref?.();
            },
          };
          return anchor;
        },
      },
    };

    vm.runInNewContext(
      `${buildRuntimeDomPrimitivesSnippet()}
const trustedDownloadAnchors = NATIVE_WEAKSET ? new NATIVE_WEAKSET() : null;
function readParsedUrlParts(rawUrl, baseUrl) {
  const u = baseUrl ? new NATIVE_URL(rawUrl, baseUrl) : new NATIVE_URL(rawUrl);
  return {
    origin: asTrustedString(readTrustedProp(GET_URL_ORIGIN, URL_PROTO, u, 'origin')),
    protocol: asTrustedString(readTrustedProp(GET_URL_PROTOCOL, URL_PROTO, u, 'protocol')),
    pathname: asTrustedString(readTrustedProp(GET_URL_PATHNAME, URL_PROTO, u, 'pathname')),
    href: asTrustedString(readTrustedProp(GET_URL_HREF, URL_PROTO, u, 'href')),
  };
}
${buildStandaloneNavActionsSnippet()}
globalThis.reserve = reserveAuthorizedStandaloneWindow;
globalThis.openWin = openAuthorizedStandaloneWindow;
globalThis.commitWin = commitReservedStandaloneWindow;
globalThis.closeWin = closeReservedStandaloneWindow;
globalThis.assignLoc = dispatchAuthorizedStandaloneLocationAssign;
globalThis.downloadHref = dispatchAuthorizedStandaloneDownload;
globalThis.getAuthHref = () => authorizedStandaloneNavHref;
globalThis.isTrustedDownload = (el) => CALL_WEAKSET_HAS(trustedDownloadAnchors, el);`,
      ctx
    );

    // 1. Reserve synchronously on user activation -> claim via openAuthorizedStandaloneWindow
    const res1 = ctx.reserve?.();
    expect(res1?.claimed).toBe(false);
    expect(popups[0]?.target).toBe('about:blank');
    const claimed = ctx.openWin?.('/products/iphone-16');
    expect(claimed).toBe(popups[0]);
    expect(res1?.claimed).toBe(true);
    expect(popups[0]?.replacedHref).toBe(
      'https://shop.ogabassey.com/products/iphone-16'
    );
    expect(popups[0]?.opener).toBeNull();

    // 2. Unclaimed reservation opens direct window on subsequent call; closeReservedStandaloneWindow closes canceled popup
    const direct = ctx.openWin?.('/search?q=macbook');
    expect(direct).toBe(popups[1]);
    expect(popups[1]?.target).toBe('/search?q=macbook');
    expect(popups[1]?.opener).toBeNull();

    const canceledRes = ctx.reserve?.();
    ctx.closeWin?.(canceledRes?.win);
    expect(popups[2]?.closed).toBe(true);

    // 3. Fallback location.href assignment when location.replace is absent
    const fallbackWin = { opener: {}, location: { href: '' } };
    ctx.commitWin?.(fallbackWin, 'https://shop.ogabassey.com/cart');
    expect(fallbackWin.location.href).toBe('https://shop.ogabassey.com/cart');
    expect(fallbackWin.opener).toBeNull();

    // 4. Authorized location.assign sets authorizedStandaloneNavHref only during synchronous invocation and clears in finally
    ctx.assignLoc?.('/collections/phones');
    expect(assignedWithAuth).toEqual([
      {
        path: '/collections/phones',
        authHref: 'https://shop.ogabassey.com/collections/phones',
      },
    ]);
    expect(ctx.getAuthHref?.()).toBeNull();

    // 5. Authorized standalone download sets href + download attributes, clicks within auth guard, and clears authHref
    ctx.downloadHref?.(
      'https://shop.ogabassey.com/spec-sheet.pdf',
      'spec-sheet.pdf'
    );
    expect(createdDownloads).toEqual([
      {
        attrs: {
          href: 'https://shop.ogabassey.com/spec-sheet.pdf',
          download: 'spec-sheet.pdf',
        },
        clicked: true,
        authHref: 'https://shop.ogabassey.com/spec-sheet.pdf',
      },
    ]);
    expect(ctx.getAuthHref?.()).toBeNull();
  });

  it('gracefully returns null and avoids throwing when window.open or location.assign are unavailable', () => {
    const ctx: {
      reserve?: () => unknown;
      openWin?: (p: string) => unknown;
      assignLoc?: (p: string) => void;
      downloadHref?: (u: string, n: string) => void;
    } = {};
    vm.runInNewContext(
      `${buildRuntimeDomPrimitivesSnippet()}\nconst trustedDownloadAnchors = null;\n${buildStandaloneNavActionsSnippet()}\nglobalThis.reserve = reserveAuthorizedStandaloneWindow;\nglobalThis.openWin = openAuthorizedStandaloneWindow;\nglobalThis.assignLoc = dispatchAuthorizedStandaloneLocationAssign;\nglobalThis.downloadHref = dispatchAuthorizedStandaloneDownload;`,
      Object.assign(ctx, { URL, window: {} })
    );
    expect(ctx.reserve?.()).toBeNull();
    expect(ctx.openWin?.('/products/x')).toBeNull();
    expect(() => ctx.assignLoc?.('/products/x')).not.toThrow();
    expect(() =>
      ctx.downloadHref?.('https://shop.ogabassey.com/f.pdf', 'f.pdf')
    ).not.toThrow();
  });
});
