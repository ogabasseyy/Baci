import { describe, expect, it, jest } from '@jest/globals';
import { render, screen } from '@testing-library/react-native';
import type { Product } from '@/types/product';
import { ProductCardAutoWidth } from './ProductCardAutoWidth';

jest.mock('./ProductCardContent', () => {
  const { Text: MockText } = require('react-native');
  return {
    ProductCardContent: ({
      screenWidth,
      product,
    }: {
      screenWidth: number;
      product: Product;
    }) => <MockText>{`${product.id}:${screenWidth}`}</MockText>,
  };
});

describe('ProductCardAutoWidth', () => {
  it('reads window width and forwards it to ProductCardContent', () => {
    const product = {
      id: 'prod-auto',
      slug: 'prod-auto',
      name: 'Auto Width Phone',
      price: 100000,
    } as Product;

    render(<ProductCardAutoWidth product={product} />);

    expect(screen.getByText(/^prod-auto:\d+$/)).toBeTruthy();
  });
});
