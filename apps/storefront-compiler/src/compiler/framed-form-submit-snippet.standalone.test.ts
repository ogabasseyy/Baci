import vm from 'node:vm';
import { describe, expect, it } from 'vitest';
import { buildFramedAnchorInterceptorSnippet } from './framed-anchor-snippet';
import { buildDeclaredRouteMatcherSnippet } from './route-matcher-snippet';

describe('framed-form-submit-snippet standalone mode', () => {
  it('routes standalone GET form submissions through declared navigation and reserves/cleans _blank popups', () => {
    const standaloneGo: string[] = [];
    const standaloneOpen: string[] = [];
    const openedPopups: { closed: boolean; close: () => void }[] = [];
    const postTasks: (() => void)[] = [];
    const standaloneCapture: ((ev: unknown) => void)[] = [];
    const standaloneBubble: ((ev: unknown) => void)[] = [];

    class FakeMsgChannel {
      port1: { onmessage: (() => void) | null; close: () => void } = {
        onmessage: null,
        close: () => {},
      };
      port2 = {
        postMessage: () => {
          if (this.port1.onmessage) postTasks.push(this.port1.onmessage);
        },
        close: () => {},
      };
    }

    class FakeElement {
      #tag: string;
      attrs: Record<string, string>;
      value?: string;
      elements?: FakeElement[];
      constructor(
        tag: string,
        attrs: Record<string, string>,
        extra: Partial<FakeElement> = {}
      ) {
        this.#tag = tag;
        this.attrs = { ...attrs };
        Object.assign(this, extra);
      }
      get tagName() {
        return this.#tag;
      }
      hasAttribute(k: string) {
        return Object.hasOwn(this.attrs, k);
      }
      getAttribute(k: string) {
        return Object.hasOwn(this.attrs, k) ? this.attrs[k] : null;
      }
    }

    const standaloneWin: Record<string, unknown> = {
      open: () => {
        const win = {
          closed: false,
          location: { replace: () => {} },
          close() {
            this.closed = true;
          },
        };
        openedPopups.push(win);
        return win;
      },
      location: { origin: 'https://worker.example', assign: () => {} },
      navigation: { currentEntry: {}, addEventListener: () => {} },
      addEventListener: (
        t: string,
        cb: (ev: unknown) => void,
        cap?: unknown
      ) => {
        if (t === 'submit') {
          if (cap === true) standaloneCapture.push(cb);
          else standaloneBubble.push(cb);
        }
      },
    };
    standaloneWin.parent = standaloneWin;
    const standaloneRoot = { addEventListener: () => {} };
    const sCtx: {
      attach?: (...a: unknown[]) => void;
      openStandalone?: (p: string) => unknown;
    } = {};
    vm.runInNewContext(
      `${buildDeclaredRouteMatcherSnippet()}\n${buildFramedAnchorInterceptorSnippet('ogabassey')}\ninstallRuntimeNavigationBoundary();\nglobalThis.attach = attachFramedNavigationInterceptors;\nglobalThis.openStandalone = openAuthorizedStandaloneWindow;`,
      Object.assign(sCtx, {
        DECLARED_ROUTES: [{ path: '/search', view: 'search' }],
        Element: FakeElement,
        MessageChannel: FakeMsgChannel,
        window: standaloneWin,
        document: standaloneRoot,
        URL,
        URLSearchParams,
      })
    );
    sCtx.attach?.(
      standaloneRoot,
      {
        navigation: {
          go: (p: string) => {
            standaloneGo.push(p);
            return { status: 'ok' };
          },
          open: (p: string) => {
            standaloneOpen.push(p);
            sCtx.openStandalone?.(p);
            return { status: 'ok', value: { presented: true } };
          },
        },
      },
      { merchantSlug: 'ogabassey', pathname: '/' },
      () => '/'
    );

    const sForm = new FakeElement(
      'FORM',
      { action: '/search', method: 'get' },
      {
        elements: [
          new FakeElement('INPUT', { name: 'q' }, { value: 'macbook' }),
        ],
      }
    );
    const sEv = {
      type: 'submit',
      cancelable: true,
      target: sForm,
      defaultPrevented: false,
      preventDefault() {
        this.defaultPrevented = true;
      },
    };
    for (const fn of standaloneCapture) fn(sEv);
    while (postTasks.length > 0) postTasks.shift()?.();
    expect(sEv.defaultPrevented).toBe(true);
    expect(standaloneGo).toEqual(['/search?q=macbook']);

    // Canceled target="_blank" standalone GET form reserves synchronously then closes unclaimed popup
    const blankForm = new FakeElement(
      'FORM',
      { action: '/search', method: 'get', target: '_blank' },
      { elements: [] }
    );
    const blankEv = {
      type: 'submit',
      cancelable: true,
      target: blankForm,
      defaultPrevented: false,
      preventDefault() {
        this.defaultPrevented = true;
      },
    };
    for (const fn of standaloneCapture) fn(blankEv);
    expect(openedPopups).toHaveLength(1);
    blankEv.preventDefault();
    while (postTasks.length > 0) postTasks.shift()?.();
    expect(openedPopups[0]?.closed).toBe(true);
    expect(standaloneOpen).toEqual([]);

    // Submit handler mutating _self -> _blank reserves synchronously during bubble and opens new tab
    const dynamicBlankForm = new FakeElement(
      'FORM',
      { action: '/search', method: 'get' },
      {
        elements: [
          new FakeElement('INPUT', { name: 'q' }, { value: 'iphone' }),
        ],
      }
    );
    const dynEv = {
      type: 'submit',
      cancelable: true,
      target: dynamicBlankForm,
      defaultPrevented: false,
      preventDefault() {
        this.defaultPrevented = true;
      },
    };
    for (const fn of standaloneCapture) fn(dynEv);
    expect(openedPopups).toHaveLength(1);
    dynamicBlankForm.attrs.target = '_blank';
    for (const fn of standaloneBubble) fn(dynEv);
    expect(openedPopups).toHaveLength(2);
    while (postTasks.length > 0) postTasks.shift()?.();
    expect(standaloneOpen).toEqual(['/search?q=iphone']);
    expect(openedPopups[1]?.closed).toBe(false);
  });
});
