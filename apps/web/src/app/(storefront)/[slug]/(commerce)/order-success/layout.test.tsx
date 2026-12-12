import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

const mockFullCssImport = vi.fn();

vi.mock('@/app/(storefront)/storefront-full.css', () => {
  mockFullCssImport();
  return {};
});

const { default: OrderSuccessLayout } = await import('./layout');

describe('OrderSuccessLayout', () => {
  it('imports full storefront CSS and renders children', () => {
    expect(mockFullCssImport).toHaveBeenCalledOnce();

    render(
      <OrderSuccessLayout>
        <main>Order success page</main>
      </OrderSuccessLayout>
    );

    expect(screen.getByRole('main')).toHaveTextContent('Order success page');
  });
});
