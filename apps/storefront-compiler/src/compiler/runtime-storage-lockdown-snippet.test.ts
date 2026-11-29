import vm from 'node:vm';
import { describe, expect, it } from 'vitest';
import { buildRuntimeDomPrimitivesSnippet } from './runtime-dom-primitives';
import { buildRuntimeNetworkLockdownSnippet } from './runtime-network-lockdown';

describe('runtime-storage-lockdown-snippet', () => {
  it('isolates localStorage, sessionStorage, Storage.prototype, indexedDB, caches, navigator.storage/serviceWorker, and blocks subframe creation/injection', async () => {
    const backingStore = new Map<string, string>([
      ['baci-customer-id', 'cust_live_secret'],
      ['baci-cart', '{"items":[1]}'],
    ]);
    class FakeStorage {
      get length() {
        return backingStore.size;
      }
      key(i: number) {
        return Array.from(backingStore.keys())[i] ?? null;
      }
      getItem(k: string) {
        return backingStore.get(k) ?? null;
      }
      setItem(k: string, v: string) {
        backingStore.set(k, v);
      }
      removeItem(k: string) {
        backingStore.delete(k);
      }
      clear() {
        backingStore.clear();
      }
    }
    const realLocal = new FakeStorage();
    const realSession = new FakeStorage();
    class FakeWindow {
      frames?: { length: number };
      get localStorage() {
        return realLocal;
      }
      get sessionStorage() {
        return realSession;
      }
      get indexedDB(): unknown {
        return { open: () => ({}) };
      }
      get caches(): unknown {
        return { open: async () => ({}) };
      }
    }
    class FakeDocument {
      createElement(tag: string) {
        return { tagName: tag.toUpperCase() };
      }
      createElementNS(_ns: string, qn: string) {
        return { tagName: qn.toUpperCase() };
      }
    }
    class FakeElement {
      #html = '';
      get innerHTML() {
        return this.#html;
      }
      set innerHTML(v: string) {
        this.#html = v;
      }
      insertAdjacentHTML(_pos: string, v: string) {
        this.#html += v;
      }
    }
    class FakeNavigator {
      get storage(): unknown {
        return { getDirectory: async () => ({}) };
      }
      get serviceWorker(): unknown {
        return { register: async () => ({}) };
      }
    }

    const winInst = Object.assign(new FakeWindow(), {
      location: { origin: 'https://shop.ogabassey.com' },
      fetch: async () => ({ ok: true }),
    });
    const docInst = new FakeDocument();
    const navInst = new FakeNavigator();
    const ctx: Record<string, unknown> = {
      URL,
      Request,
      ReadableStream,
      Promise,
      TypeError,
      RegExp,
      Storage: FakeStorage,
      Window: FakeWindow,
      Document: FakeDocument,
      Element: FakeElement,
      Navigator: FakeNavigator,
      window: winInst,
      document: docInst,
      navigator: navInst,
    };
    ctx.globalThis = ctx;

    vm.runInNewContext(
      `${buildRuntimeDomPrimitivesSnippet()}\n${buildRuntimeNetworkLockdownSnippet()}\nlockClientNetworkIntrinsics('https://shop.ogabassey.com');`,
      ctx
    );

    const ls = (winInst as unknown as { localStorage: FakeStorage })
      .localStorage;
    const ss = (winInst as unknown as { sessionStorage: FakeStorage })
      .sessionStorage;
    expect(ls.getItem('baci-customer-id')).toBeNull();
    expect(ls.length).toBe(0);
    ls.clear();
    ls.removeItem('baci-customer-id');
    ls.setItem('injected', '1');
    ss.clear();
    realLocal.clear();
    expect(backingStore.get('baci-customer-id')).toBe('cust_live_secret');
    expect(backingStore.get('baci-cart')).toBe('{"items":[1]}');
    expect(backingStore.has('injected')).toBe(false);

    expect(winInst.indexedDB).toBeUndefined();
    expect(winInst.caches).toBeUndefined();
    expect(navInst.storage).toBeUndefined();
    expect(navInst.serviceWorker).toBeUndefined();
    expect(winInst.frames?.length).toBe(0);

    expect(docInst.createElement('div')).toEqual({ tagName: 'DIV' });
    expect(() => docInst.createElement('iframe')).toThrow(/is disabled/);
    expect(() =>
      docInst.createElementNS('http://www.w3.org/1999/xhtml', 'xhtml:object')
    ).toThrow(/is disabled/);

    const el = new FakeElement();
    el.innerHTML = '<section><p>Safe</p></section>';
    expect(el.innerHTML).toBe('<section><p>Safe</p></section>');
    expect(() => {
      el.innerHTML = '<iframe src="about:blank"></iframe>';
    }).toThrow(/is disabled/);
    expect(() => {
      el.insertAdjacentHTML('beforeend', '<embed src="/x" />');
    }).toThrow(/is disabled/);
  });
});
