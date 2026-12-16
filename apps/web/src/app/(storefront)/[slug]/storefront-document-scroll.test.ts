// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { trackStorefrontDocumentScroll } from './storefront-document-scroll';

describe('storefront document scroll', () => {
  let resize: () => void;
  let stop: (() => void) | undefined;
  let height: number;
  let key: string;
  let type: string;
  const scroll = vi.fn();

  beforeEach(() => {
    height = 5000;
    key = 'home-entry';
    type = 'navigate';
    vi.stubGlobal(
      'navigation',
      Object.defineProperty(new EventTarget(), 'currentEntry', {
        get: () => ({ key }),
      })
    );
    vi.stubGlobal('innerHeight', 800);
    vi.stubGlobal('scrollY', 3100);
    vi.stubGlobal('scrollTo', scroll);
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(callback: () => void) {
          resize = callback;
        }
        observe() {}
        disconnect() {}
      }
    );
    vi.stubGlobal('performance', { getEntriesByType: () => [{ type }] });
    Object.defineProperty(document.documentElement, 'scrollHeight', {
      configurable: true,
      get: () => height,
    });
  });

  afterEach(() => {
    stop?.();
    vi.useRealTimers();
    sessionStorage.clear();
    window.history.replaceState(null, '', '/');
    Reflect.deleteProperty(document.documentElement, 'scrollHeight');
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    scroll.mockClear();
  });

  function leave() {
    const cleanup = trackStorefrontDocumentScroll();
    window.dispatchEvent(new Event('pagehide'));
    cleanup?.();
    vi.stubGlobal('scrollY', 0);
    type = 'reload';
  }

  it.each([
    'reload',
    'back_forward',
  ])('reaches the saved offset after a short initial %s', (navigationType) => {
    leave();
    type = navigationType;
    height = 1200;
    stop = trackStorefrontDocumentScroll();
    height = 4800;
    resize();
    expect(scroll).toHaveBeenLastCalledWith({ top: 3100, behavior: 'instant' });
  });

  it.each([
    'reload',
    'back_forward',
  ])('waits for slow content on %s and stops once the offset is reachable', (navigationType) => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    leave();
    type = navigationType;
    height = 1200;
    stop = trackStorefrontDocumentScroll();
    vi.advanceTimersByTime(10_000);
    height = 2400;
    resize();
    expect(scroll).toHaveBeenLastCalledWith({ top: 1600, behavior: 'instant' });
    height = 4800;
    resize();
    expect(scroll).toHaveBeenLastCalledWith({ top: 3100, behavior: 'instant' });
    scroll.mockClear();
    resize();
    expect(scroll).not.toHaveBeenCalled();
  });

  it('honors manual scrolling while waiting for slow content', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    leave();
    height = 1200;
    stop = trackStorefrontDocumentScroll();
    vi.advanceTimersByTime(10_000);
    window.dispatchEvent(new Event('wheel'));
    scroll.mockClear();
    height = 4800;
    resize();
    expect(scroll).not.toHaveBeenCalled();
  });

  it('keeps the footer in view as more content loads', () => {
    vi.stubGlobal('scrollY', 4200);
    leave();
    stop = trackStorefrontDocumentScroll();
    height = 6600;
    resize();
    expect(scroll).toHaveBeenLastCalledWith({ top: 5800, behavior: 'instant' });
  });

  it.each([
    'wheel',
    'touchstart',
    'pointerdown',
    'keydown',
    'popstate',
    'hashchange',
  ])('stops corrections on %s', (event) => {
    leave();
    height = 1300;
    stop = trackStorefrontDocumentScroll();
    window.dispatchEvent(new Event(event));
    scroll.mockClear();
    height = 5100;
    resize();
    expect(scroll).not.toHaveBeenCalled();
  });

  it('does not leak the last position to a fresh visit, different entry or fragment', () => {
    leave();
    type = 'navigate';
    trackStorefrontDocumentScroll()?.();
    type = 'reload';
    key = 'second-visit';
    trackStorefrontDocumentScroll()?.();
    key = 'home-entry';
    window.history.replaceState(null, '', '/#wishes');
    stop = trackStorefrontDocumentScroll();
    expect(scroll).not.toHaveBeenCalled();
  });

  it('leaves the new route alone after a client navigation', () => {
    leave();
    stop = trackStorefrontDocumentScroll();
    key = 'new-entry';
    window.navigation.dispatchEvent(new Event('currententrychange'));
    scroll.mockClear();
    height = 6000;
    resize();
    expect(scroll).not.toHaveBeenCalled();
  });

  it.each([
    '/other',
    '/?page=2',
  ])('stops restoring after the same entry is replaced with %s', (url) => {
    leave();
    stop = trackStorefrontDocumentScroll();
    window.history.replaceState(null, '', url);
    window.navigation.dispatchEvent(new Event('currententrychange'));
    scroll.mockClear();
    resize();
    expect(scroll).not.toHaveBeenCalled();
  });

  it.each([
    'toolbar',
    'F5',
    'Control',
    'Meta',
  ])('preserves a pending target across a second reload via %s', (method) => {
    leave();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    height = 1200;
    stop = trackStorefrontDocumentScroll();
    vi.advanceTimersByTime(10_000);
    vi.stubGlobal('scrollY', 400);
    if (method !== 'toolbar')
      window.dispatchEvent(new KeyboardEvent('keydown', { key: method }));
    if (method === 'Control' || method === 'Meta') {
      window.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'r',
          ctrlKey: method === 'Control',
          metaKey: method === 'Meta',
        })
      );
    }
    window.dispatchEvent(new Event('pagehide'));
    stop?.();
    vi.stubGlobal('scrollY', 0);
    height = 5000;
    stop = trackStorefrontDocumentScroll();
    expect(scroll).toHaveBeenLastCalledWith({ top: 3100, behavior: 'instant' });
  });

  it('does not keep enforcing a position after initial layout', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    leave();
    stop = trackStorefrontDocumentScroll();
    vi.advanceTimersByTime(5000);
    scroll.mockClear();
    resize();
    expect(scroll).not.toHaveBeenCalled();
  });

  it('lets the browser handle unavailable storage and older browsers', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    leave();
    trackStorefrontDocumentScroll()?.();
    vi.stubGlobal('navigation', undefined);
    stop = trackStorefrontDocumentScroll();
    expect(scroll).not.toHaveBeenCalled();
  });
});
