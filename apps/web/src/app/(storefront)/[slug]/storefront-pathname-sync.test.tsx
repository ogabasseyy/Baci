import { render, screen } from '@testing-library/react';
import { Suspense } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const pathnameState = vi.hoisted(() => ({
  pending: null as Promise<never> | null,
  value: '/acme/products',
}));

vi.mock('next/navigation', () => ({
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
  'cart',
  'search',
  'checkout',
])('resets forward scroll before %s paints and respects history', (route) => {
  pathnameState.pending = null;
  pathnameState.value = '/acme/products/phone';
  const scroll = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  const sync = () => (
    <StorefrontPathnameSync onPathnameChange={vi.fn()} scrollBasePath="/acme" />
  );
  try {
    const view = render(sync());
    expect(scroll).not.toHaveBeenCalled();
    pathnameState.value = `/acme/${route}`;
    view.rerender(sync());
    expect(scroll).toHaveBeenCalledExactlyOnceWith({
      top: 0,
      behavior: 'instant',
    });
    pathnameState.value = '/acme/products';
    view.rerender(sync());
    window.history.replaceState(null, '', `/acme/${route}`);
    window.dispatchEvent(new PopStateEvent('popstate'));
    pathnameState.value = `/acme/${route}`;
    view.rerender(sync());
    expect(scroll).toHaveBeenCalledOnce();
  } finally {
    scroll.mockRestore();
    window.history.replaceState(null, '', '/');
  }
});
