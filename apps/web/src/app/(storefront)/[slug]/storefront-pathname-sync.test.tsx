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

import {
  STOREFRONT_PATHNAME_CHANGE_EVENT,
  StorefrontPathnameSync,
} from './storefront-pathname-sync';

describe('StorefrontPathnameSync', () => {
  beforeEach(() => {
    pathnameState.pending = null;
    pathnameState.value = '/acme/products';
  });

  it('notifies the listener when pathname resolves and isolates Suspense when pending', () => {
    const onPathnameChange = vi.fn();
    const eventListener = vi.fn();
    window.addEventListener(STOREFRONT_PATHNAME_CHANGE_EVENT, eventListener);

    try {
      render(<StorefrontPathnameSync onPathnameChange={onPathnameChange} />);
      expect(onPathnameChange).toHaveBeenCalledWith('/acme/products');
      expect(eventListener).toHaveBeenCalledTimes(1);
      expect((eventListener.mock.calls[0]?.[0] as CustomEvent).detail).toBe(
        '/acme/products'
      );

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
    } finally {
      window.removeEventListener(
        STOREFRONT_PATHNAME_CHANGE_EVENT,
        eventListener
      );
    }
  });
});
