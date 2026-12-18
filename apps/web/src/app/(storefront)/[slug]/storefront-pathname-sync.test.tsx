import { render, screen } from '@testing-library/react';
import { Suspense } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const pathnameState = vi.hoisted(() => ({
  pending: null as Promise<never> | null,
  value: '/acme/products',
}));

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(window.location.search),
  usePathname: () => {
    if (pathnameState.pending) {
      throw pathnameState.pending;
    }
    return pathnameState.value;
  },
}));

import { StorefrontPathnameSync } from './storefront-pathname-sync';

describe('StorefrontPathnameSync', () => {
  beforeEach(() => {
    pathnameState.pending = null;
    pathnameState.value = '/acme/products';
  });

  it('notifies the listener when pathname resolves and isolates Suspense when pending', () => {
    const onPathnameChange = vi.fn();

    render(<StorefrontPathnameSync onPathnameChange={onPathnameChange} />);
    expect(onPathnameChange).toHaveBeenCalledWith('/acme/products');

    pathnameState.pending = new Promise<never>(() => undefined);
    render(
      <div>
        <span>Static sibling</span>
        <Suspense fallback={null}>
          <StorefrontPathnameSync onPathnameChange={vi.fn()} />
        </Suspense>
      </div>
    );
    expect(screen.getByText('Static sibling')).toBeInTheDocument();
  });
});

it.each([
  '/acme',
  '/acme/cart',
  '/acme/search',
  '/acme/checkout',
  '/acme/smartphones/xiaomi-14t',
  '/acme/smartphones',
  '/acme/santa-savings',
  '/acme/quiz',
  '/acme/about',
  '/acme/blog/phone-guide',
  '/acme/account/orders',
])('resets a new visit to %s before paint but preserves history', (destination) => {
  pathnameState.pending = null;
  pathnameState.value = '/acme/products';
  const scroll = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  const sync = () => (
    <StorefrontPathnameSync onPathnameChange={vi.fn()} scrollBasePath="/acme" />
  );
  try {
    const view = render(sync());
    expect(scroll).not.toHaveBeenCalled();
    pathnameState.value = destination;
    view.rerender(sync());
    expect(scroll).toHaveBeenCalledExactlyOnceWith({
      top: 0,
      behavior: 'instant',
    });
    for (const path of ['/acme/products', destination]) {
      window.history.replaceState(null, '', path);
      window.dispatchEvent(new PopStateEvent('popstate'));
      pathnameState.value = path;
      view.rerender(sync());
    }
    expect(scroll).toHaveBeenCalledOnce();
  } finally {
    scroll.mockRestore();
    window.history.replaceState(null, '', '/');
  }
});

it('resets on a custom domain while preserving filters, anchors and Experience routes', () => {
  const scroll = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  const sync = () => (
    <StorefrontPathnameSync
      onPathnameChange={vi.fn()}
      scrollBasePath=""
      canResetScroll={(path) => path !== '/phones/custom'}
    />
  );
  try {
    pathnameState.value = '/';
    const view = render(sync());
    pathnameState.value = '/santa-savings';
    view.rerender(sync());
    expect(scroll).toHaveBeenCalledOnce();
    window.history.replaceState(null, '', '/santa-savings?intent=letter');
    view.rerender(sync());
    pathnameState.value = '/phones/custom';
    view.rerender(sync());
    window.history.replaceState(null, '', '/black-friday#wishes');
    pathnameState.value = '/black-friday';
    view.rerender(sync());
    expect(scroll).toHaveBeenCalledOnce();
  } finally {
    scroll.mockRestore();
    window.history.replaceState(null, '', '/');
  }
});

it.each([
  undefined,
  '/acme',
])('skips destinations outside the enabled storefront (%s)', (base) => {
  const scroll = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  const sync = () => (
    <StorefrontPathnameSync onPathnameChange={vi.fn()} scrollBasePath={base} />
  );
  try {
    pathnameState.value = '/acme';
    const view = render(sync());
    pathnameState.value = base ? '/acme-other/santa-savings' : '/acme/cart';
    view.rerender(sync());
    expect(scroll).not.toHaveBeenCalled();
  } finally {
    scroll.mockRestore();
  }
});

it('recognizes history before a previously registered router commits the next path', () => {
  pathnameState.value = '/acme/quiz';
  const scroll = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  const sync = () => (
    <StorefrontPathnameSync onPathnameChange={vi.fn()} scrollBasePath="/acme" />
  );
  function commitRoute() {
    pathnameState.value = window.location.pathname;
    view.rerender(sync());
  }
  window.addEventListener('popstate', commitRoute);
  const view = render(sync());
  try {
    window.history.replaceState(null, '', '/acme/santa-savings');
    window.dispatchEvent(new PopStateEvent('popstate'));
    expect(scroll).not.toHaveBeenCalled();
  } finally {
    window.removeEventListener('popstate', commitRoute);
    scroll.mockRestore();
    window.history.replaceState(null, '', '/');
  }
});

it('starts a fresh results page at the top without resetting filters or history', () => {
  const scroll = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  const sync = () => (
    <StorefrontPathnameSync onPathnameChange={vi.fn()} scrollBasePath="" />
  );
  try {
    pathnameState.value = '/smartphones';
    window.history.replaceState(null, '', '/smartphones');
    const view = render(sync());
    window.history.replaceState(null, '', '/smartphones?brand=Apple');
    view.rerender(sync());
    expect(scroll).not.toHaveBeenCalled();
    window.history.replaceState(null, '', '/smartphones?brand=Apple&page=2');
    view.rerender(sync());
    expect(scroll).toHaveBeenCalledOnce();
    window.history.replaceState(null, '', '/smartphones?brand=Apple');
    window.dispatchEvent(new PopStateEvent('popstate'));
    view.rerender(sync());
    expect(scroll).toHaveBeenCalledOnce();
  } finally {
    scroll.mockRestore();
    window.history.replaceState(null, '', '/');
  }
});

it('distinguishes clearing pagination via a filter from clicking page one', () => {
  const scroll = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  const sync = () => (
    <StorefrontPathnameSync onPathnameChange={vi.fn()} scrollBasePath="" />
  );
  try {
    pathnameState.value = '/gaming-laptops';
    window.history.replaceState(null, '', '/gaming-laptops?page=2');
    const view = render(sync());
    window.history.replaceState(null, '', '/gaming-laptops?graphics=rtx');
    view.rerender(sync());
    expect(scroll).not.toHaveBeenCalled();
    window.history.replaceState(
      null,
      '',
      '/gaming-laptops?graphics=rtx&page=2'
    );
    view.rerender(sync());
    window.history.replaceState(null, '', '/gaming-laptops?graphics=rtx');
    view.rerender(sync());
    expect(scroll).toHaveBeenCalledTimes(2);
  } finally {
    scroll.mockRestore();
    window.history.replaceState(null, '', '/');
  }
});

it.each([
  ['/smartphones?utm_source=x', '/smartphones?page=2'],
  ['/smartphones?page=2&fbclid=campaign', '/smartphones'],
])('recognizes pagination from %s when the link drops tracking parameters', (from, to) => {
  const scroll = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  const sync = () => (
    <StorefrontPathnameSync onPathnameChange={vi.fn()} scrollBasePath="" />
  );
  try {
    pathnameState.value = '/smartphones';
    window.history.replaceState(null, '', from);
    const view = render(sync());
    window.history.replaceState(null, '', to);
    view.rerender(sync());
    expect(scroll).toHaveBeenCalledOnce();
  } finally {
    scroll.mockRestore();
    window.history.replaceState(null, '', '/');
  }
});

it('recognizes a browser traversal committed before popstate', () => {
  const scroll = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  const navigation = new EventTarget();
  vi.stubGlobal('navigation', navigation);
  const sync = () => (
    <StorefrontPathnameSync onPathnameChange={vi.fn()} scrollBasePath="" />
  );
  try {
    pathnameState.value = '/about';
    const view = render(sync());
    window.history.replaceState(null, '', '/santa-savings');
    navigation.dispatchEvent(
      Object.assign(new Event('currententrychange'), {
        navigationType: 'traverse',
      })
    );
    pathnameState.value = '/santa-savings';
    view.rerender(sync());
    expect(scroll).not.toHaveBeenCalled();
  } finally {
    vi.unstubAllGlobals();
    scroll.mockRestore();
    window.history.replaceState(null, '', '/');
  }
});
