import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { CompareHubBuilder } from './compare-hub-builder';
import type { Product } from '../types';

vi.mock('./ProductComparisonTable', () => ({
  ProductComparisonTable: ({
    mainProduct,
    initialComparisonProduct,
  }: {
    mainProduct: Product;
    initialComparisonProduct: Product;
  }) => (
    <div>
      {mainProduct.name} vs {initialComparisonProduct.name}
    </div>
  ),
}));

it('lets shoppers fill either slot first and passes both devices to the comparison table', async () => {
  const request = vi.spyOn(globalThis, 'fetch').mockImplementation(async () =>
    Response.json({
      products: [
        {
          id: 'phone-1',
          name: 'iPhone 14',
          price: 300000,
          category_slug: 'smartphones',
        },
        {
          id: 'phone-2',
          name: 'iPhone 15',
          price: 400000,
          category_slug: 'smartphones',
        },
      ],
    })
  );
  try {
    render(
      <CompareHubBuilder
        merchantId="store-1"
        categorySlug="smartphones"
        currency={{ code: 'NGN', locale: 'en-NG', symbol: '₦' }}
      />
    );
    expect(
      screen.getByRole('button', { name: /device 1: select device/i })
    ).toBeVisible();
    expect(request).not.toHaveBeenCalled();
    fireEvent.click(
      screen.getByRole('button', { name: /device 2: select device/i })
    );
    fireEvent.change(
      screen.getByRole('searchbox', { name: 'Search for device 2' }),
      { target: { value: 'iPhone' } }
    );
    fireEvent.click(await screen.findByRole('button', { name: /iPhone 15/ }));
    expect(screen.queryByText(/iPhone 14 vs/)).not.toBeInTheDocument();

    fireEvent.click(
      screen.getByRole('button', { name: /device 1: select device/i })
    );
    fireEvent.change(
      screen.getByRole('searchbox', { name: 'Search for device 1' }),
      { target: { value: 'iPhone' } }
    );
    const result = await screen.findByRole('button', { name: /^iPhone 14/ });
    expect(screen.getAllByRole('button', { name: /iPhone 15/ })).toHaveLength(
      1
    );
    fireEvent.click(result);

    const url = new URL(
      String(request.mock.calls[1]?.[0]),
      'https://example.test'
    );
    expect(url.searchParams.get('merchant_id')).toBe('store-1');
    expect(url.searchParams.get('category')).toBe('smartphones');
    expect(
      await screen.findByText('iPhone 14 vs iPhone 15')
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Start over' }));
    expect(
      screen.getAllByRole('button', { name: /select device/i })
    ).toHaveLength(2);
  } finally {
    request.mockRestore();
  }
});
