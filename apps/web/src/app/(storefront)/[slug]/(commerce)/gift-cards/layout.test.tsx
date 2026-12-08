import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

const mockFullCssImport = vi.fn();

vi.mock('@/app/(storefront)/storefront-full.css', () => {
  mockFullCssImport();
  return {};
});

const { default: GiftCardsLayout } = await import('./layout');

describe('GiftCardsLayout', () => {
  it('imports full storefront CSS and renders children', () => {
    expect(mockFullCssImport).toHaveBeenCalledOnce();

    render(
      <GiftCardsLayout>
        <main>Gift cards page</main>
      </GiftCardsLayout>
    );

    expect(screen.getByRole('main')).toHaveTextContent('Gift cards page');
  });
});
