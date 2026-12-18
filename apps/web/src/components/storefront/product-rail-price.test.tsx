import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ProductRailPrice } from './product-rail-price';

const formatPrice = (amount: number) => `₦${amount.toLocaleString('en-NG')}`;

describe('ProductRailPrice', () => {
  it('renders the formatted price with the text-store-primary utility class', () => {
    render(<ProductRailPrice formatPrice={formatPrice} price={450000} />);

    const price = screen.getByText('₦450,000');
    expect(price).toHaveClass('font-bold', 'text-sm', 'text-store-primary');
    expect(price.getAttribute('style')).toBeNull();
  });

  it('renders compare-at price struck through when higher than current price', () => {
    render(
      <ProductRailPrice
        compareAtPrice={520000}
        formatPrice={formatPrice}
        price={450000}
      />
    );

    expect(screen.getByText('₦450,000')).toBeInTheDocument();
    const compareAt = screen.getByText('₦520,000');
    expect(compareAt).toHaveClass(
      'text-xs',
      'text-muted-foreground',
      'line-through'
    );
  });

  it('omits compare-at price when not greater than current price', () => {
    render(
      <ProductRailPrice
        compareAtPrice={450000}
        formatPrice={formatPrice}
        price={450000}
      />
    );

    expect(screen.getAllByText('₦450,000')).toHaveLength(1);
  });
});
