import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

const mockCartCssImport = vi.fn();

vi.mock('@/app/(storefront)/storefront-cart.css', () => {
  mockCartCssImport();
  return {};
});

const { default: CartLayout } = await import('./layout');

describe('CartLayout', () => {
  it('imports scoped cart CSS and renders children', () => {
    expect(mockCartCssImport).toHaveBeenCalledOnce();

    render(
      <CartLayout>
        <main>Cart page</main>
      </CartLayout>
    );

    expect(screen.getByRole('main')).toHaveTextContent('Cart page');
  });
});
