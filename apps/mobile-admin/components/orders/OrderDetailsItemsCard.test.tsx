import '@testing-library/jest-dom/vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { colors, items, mocks } from './OrderDetailsItemsCard.test-support';

const { OrderDetailsItemsCard } = await import('./OrderDetailsItemsCard');

describe('OrderDetailsItemsCard', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders the item summary, formatted condition, variant, sku, and price', () => {
    render(
      <OrderDetailsItemsCard
        colors={colors}
        formatPrice={(amount) => `₦${amount.toLocaleString('en-NG')}`}
        items={items}
        onSelectItem={vi.fn()}
      />
    );

    expect(screen.getByText('Items (2)')).toBeInTheDocument();
    expect(screen.getByText('iPhone 15 Pro')).toBeInTheDocument();
    expect(screen.getByText('Condition: Open Box')).toBeInTheDocument();
    expect(screen.getByText('Black / 256GB')).toBeInTheDocument();
    expect(screen.getByText('SKU: product-...')).toBeInTheDocument();
    expect(screen.getByText('x2')).toBeInTheDocument();
    expect(screen.getByText('₦250,000')).toBeInTheDocument();
  });

  it('uses SafeImage when the item has an image and falls back to the placeholder icon otherwise', () => {
    render(
      <OrderDetailsItemsCard
        colors={colors}
        formatPrice={(amount) => `₦${amount}`}
        items={items}
        onSelectItem={vi.fn()}
      />
    );

    expect(mocks.safeImage).toHaveBeenCalledWith(
      expect.objectContaining({
        source: { uri: 'https://example.com/phone.jpg' },
      })
    );
    expect(screen.getByText('image-outline')).toBeInTheDocument();
  });

  it('uses display-only product fallbacks without requiring persisted snapshots', () => {
    render(
      <OrderDetailsItemsCard
        colors={colors}
        formatPrice={(amount) => `₦${amount}`}
        items={[
          {
            display_condition: 'used',
            display_image_url: 'https://example.com/catalog-phone.jpg',
            id: 'item-with-fallbacks',
            name: 'Legacy Phone',
            price: 120000,
            product_id: 'product-1',
            quantity: 1,
          },
        ]}
        onSelectItem={vi.fn()}
      />
    );

    expect(screen.getByText('Condition: Used')).toBeInTheDocument();
    expect(mocks.safeImage).toHaveBeenCalledWith(
      expect.objectContaining({
        source: { uri: 'https://example.com/catalog-phone.jpg' },
      })
    );
  });

  it('forwards the selected order item when a row is pressed', () => {
    const onSelectItem = vi.fn();

    render(
      <OrderDetailsItemsCard
        colors={colors}
        formatPrice={(amount) => `₦${amount}`}
        items={items}
        onSelectItem={onSelectItem}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: /AirPods Pro/i }));

    expect(onSelectItem).toHaveBeenCalledWith(items[1]);
  });

  it('places the change action beside the Items heading', () => {
    render(
      <OrderDetailsItemsCard
        colors={colors}
        formatPrice={String}
        headerAction={<button type="button">Change items</button>}
        items={items}
        onSelectItem={vi.fn()}
      />
    );

    const title = screen.getByText('Items (2)');
    const action = screen.getByRole('button', { name: 'Change items' });
    expect(title.nextElementSibling).toBe(action);
    expect(mocks.view).toHaveBeenCalledWith({
      style: expect.objectContaining({
        alignItems: 'center',
        flexDirection: 'row',
        justifyContent: 'space-between',
      }),
    });
  });
});
