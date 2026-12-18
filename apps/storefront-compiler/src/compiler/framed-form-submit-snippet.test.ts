import vm from 'node:vm';
import { describe, expect, it } from 'vitest';
import { buildFramedAnchorInterceptorSnippet } from './framed-anchor-snippet';
import { buildDeclaredRouteMatcherSnippet } from './route-matcher-snippet';

describe('framed-form-submit-snippet', () => {
  it('dispatches through window capture + root bubble, reads post-handler action/method overrides, resists tagName clobbering, and honors merchant preventDefault', () => {
    const winCapture = new Map<string, ((ev: unknown) => void)[]>();
    const winBubble = new Map<string, ((ev: unknown) => void)[]>();
    const rootHandlers = new Map<string, (ev: unknown) => void>();
    const postTasks: (() => void)[] = [];
    const goCalls: string[] = [];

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
      #onsubmit: ((ev: unknown) => unknown) | null = null;
      attrs: Record<string, string>;
      value?: string;
      disabled?: boolean;
      checked?: boolean;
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
      get onsubmit() {
        return this.#onsubmit;
      }
      set onsubmit(fn: ((ev: unknown) => unknown) | null) {
        this.#onsubmit = typeof fn === 'function' ? fn : null;
      }
      invokeNativeOnSubmit(ev: unknown) {
        return this.#onsubmit ? this.#onsubmit.call(this, ev) : undefined;
      }
      hasAttribute(k: string) {
        return Object.hasOwn(this.attrs, k);
      }
      getAttribute(k: string) {
        return Object.hasOwn(this.attrs, k) ? this.attrs[k] : null;
      }
    }

    const rootEl = {
      addEventListener: (t: string, cb: (ev: unknown) => void) => {
        rootHandlers.set(t, cb);
      },
      getElementById: () => null,
    };
    const ctx: {
      attach?: (
        c: unknown,
        com: unknown,
        init: unknown,
        getP: () => string
      ) => void;
      [key: string]: unknown;
    } = {
      DECLARED_ROUTES: [
        { path: '/', view: 'home' },
        { path: '/search', view: 'search' },
        { path: '/collections/:handle', view: 'collection' },
      ],
      TRUSTED_HOST_ORIGIN: 'https://shop.ogabassey.com',
      Element: FakeElement,
      HTMLElement: FakeElement,
      MessageChannel: FakeMsgChannel,
      WeakMap,
      Function,
      String,
      window: {
        parent: {},
        open: () => ({}),
        location: { origin: 'https://shop.ogabassey.com', assign: () => {} },
        addEventListener: (
          t: string,
          cb: (ev: unknown) => void,
          cap?: unknown
        ) => {
          const store = cap === true ? winCapture : winBubble;
          store.set(t, [...(store.get(t) ?? []), cb]);
        },
      },
      document: rootEl,
      URL,
      URLSearchParams,
      Object,
      Array,
      Math,
      decodeURIComponent,
      WeakSet,
      Promise,
    };
    vm.runInNewContext(
      `${buildDeclaredRouteMatcherSnippet()}\n${buildFramedAnchorInterceptorSnippet('ogabassey')}\ninstallRuntimeNavigationBoundary();\nglobalThis.attach = attachFramedNavigationInterceptors;`,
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
      { merchantSlug: 'ogabassey', pathname: '/collections/phones' },
      () => '/collections/phones?page=2'
    );

    const dispatchSubmit = (
      form: FakeElement,
      submitter?: FakeElement,
      onMerchantSubmit?: (ev: {
        preventDefault: () => void;
        target: FakeElement;
      }) => void
    ) => {
      let nativeCanceled = false;
      const ev = {
        type: 'submit',
        cancelable: true,
        target: form,
        submitter: submitter ?? null,
        defaultPrevented: false,
        preventDefault() {
          nativeCanceled = true;
          this.defaultPrevented = true;
        },
      };
      for (const fn of winCapture.get('submit') ?? []) fn(ev);
      if (form.invokeNativeOnSubmit(ev) === false) {
        nativeCanceled = true;
        ev.defaultPrevented = true;
      }
      onMerchantSubmit?.(ev);
      rootHandlers.get('submit')?.(ev);
      for (const fn of winBubble.get('submit') ?? []) fn(ev);
      while (postTasks.length > 0) postTasks.shift()?.();
      return nativeCanceled;
    };

    // 1. Clobbered <input name="tagName"> + submit-handler action rewrite navigates once to updated GET destination
    const submitBtn = new FakeElement(
      'BUTTON',
      { type: 'submit', name: 'sort', value: 'price_asc' },
      { value: 'price_asc' }
    );
    const clobberInput = new FakeElement(
      'INPUT',
      { name: 'tagName' },
      { value: 'iphone' }
    );
    const searchForm = new FakeElement(
      'FORM',
      { action: '/search', method: 'get' },
      {
        elements: [
          clobberInput,
          new FakeElement(
            'INPUT',
            { name: 'disabledField' },
            { value: 'skip', disabled: true }
          ),
          submitBtn,
        ],
      }
    );
    Object.defineProperty(searchForm, 'tagName', { value: clobberInput });
    expect(
      dispatchSubmit(searchForm, submitBtn, () => {
        searchForm.attrs.action = '/collections/phones';
      })
    ).toBe(true);
    expect(goCalls).toEqual([
      '/collections/phones?tagName=iphone&sort=price_asc',
    ]);

    // 2. Merchant submit handler canceling via preventDefault() suppresses navigation
    const canceledForm = new FakeElement(
      'FORM',
      { action: '/search' },
      { elements: [new FakeElement('INPUT', { name: 'q' }, { value: 'skip' })] }
    );
    expect(
      dispatchSubmit(canceledForm, undefined, (ev) => ev.preventDefault())
    ).toBe(true);
    expect(goCalls).toHaveLength(1);

    // 3. GET changed to POST inside merchant submit handler does not navigate
    const mutatedPostForm = new FakeElement(
      'FORM',
      { action: '/search', method: 'get' },
      { elements: [] }
    );
    expect(
      dispatchSubmit(mutatedPostForm, undefined, () => {
        mutatedPostForm.attrs.method = 'post';
      })
    ).toBe(true);
    expect(goCalls).toHaveLength(1);

    // 4. Native dialog form is not canceled
    const dialogForm = new FakeElement(
      'FORM',
      { method: 'dialog' },
      { elements: [] }
    );
    expect(dispatchSubmit(dialogForm)).toBe(false);

    // 5. Native form.onsubmit = () => false suppresses host navigation even without calling preventDefault()
    const onsubmitCancelForm = new FakeElement(
      'FORM',
      { action: '/search', method: 'get' },
      {
        elements: [
          new FakeElement('INPUT', { name: 'q' }, { value: 'blocked' }),
        ],
      }
    );
    onsubmitCancelForm.onsubmit = () => false;
    expect(dispatchSubmit(onsubmitCancelForm)).toBe(true);
    expect(goCalls).toHaveLength(1);
  });
});
