import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import ProductsLayout from './layout';

describe('products layout', () => {
  it.each([
    ['ogabassey.com', true],
    ['other-store', false],
  ])('reserves the streamed header only for Ogabassey (%s)', async (slug, reserve) => {
    const { container } = render(
      await ProductsLayout({
        params: Promise.resolve({ slug }),
        children: <main>Products</main>,
      })
    );

    expect(screen.getByRole('main')).toHaveTextContent('Products');
    expect(
      Boolean(container.querySelector('[data-ogabassey-products-route]'))
    ).toBe(reserve);
  });
});
