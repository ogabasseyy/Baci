import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

const mockSwapCssImport = vi.fn();
const mockCoreCssImport = vi.fn();

vi.mock('@/app/(storefront)/storefront-swap.css', () => {
  mockSwapCssImport();
  return {};
});

vi.mock('@/app/(storefront)/storefront-core.css', () => {
  mockCoreCssImport();
  return {};
});

const { StorefrontEagerSwapCssLayout } = await import(
  './storefront-eager-swap-css-layout'
);

describe('StorefrontEagerSwapCssLayout', () => {
  it('statically imports core and swap CSS without pulling storefront-utility.css', () => {
    expect(mockCoreCssImport).toHaveBeenCalledOnce();
    expect(mockSwapCssImport).toHaveBeenCalledOnce();

    render(
      <StorefrontEagerSwapCssLayout>
        <main>Scoped swap</main>
      </StorefrontEagerSwapCssLayout>
    );

    expect(screen.getByRole('main')).toHaveTextContent('Scoped swap');
  });
});
