import { describe, expect, it, jest } from '@jest/globals';
import { render, screen } from '@testing-library/react-native';
import type { Product } from '@/types/product';
import { ProductCardContent } from './ProductCardContent';

jest.mock('expo-router', () => ({
  router: { push: jest.fn() },
}));

jest.mock('@/components/useColorScheme', () => ({
  useColorScheme: () => 'light',
}));

jest.mock('@/hooks/use-haptics', () => ({
  useHaptics: () => ({ light: jest.fn() }),
}));

jest.mock('@/stores/cart-store', () => ({
  selectCartQuantities: () => new Map<string, number>(),
  useCartStore: (selector: (s: { addItem: jest.Mock }) => unknown) =>
    selector({ addItem: jest.fn() }),
}));

jest.mock('@/stores/saved-store', () => ({
  selectSavedProductIds: () => new Set<string>(),
  useSavedStore: (selector: (s: { toggleSaved: jest.Mock }) => unknown) =>
    selector({ toggleSaved: jest.fn() }),
}));

jest.mock('./use-product-card-image', () => ({
  useProductCardImage: () => ({
    imageAttemptUri: 'https://cdn.example.com/p.jpg',
    imageProps: {},
    showLocalPlaceholder: false,
  }),
}));

jest.mock('./GridProductCard', () => {
  const { Text: MockText } = require('react-native');
  return {
    __esModule: true,
    default: ({ gridWidth }: { gridWidth: number }) => (
      <MockText>{`grid-width:${gridWidth}`}</MockText>
    ),
  };
});

describe('ProductCardContent', () => {
  it('computes gridWidth from the explicit screenWidth prop', () => {
    const product = {
      id: 'prod-1',
      slug: 'prod-1',
      name: 'Pixel 10',
      price: 500000,
    } as Product;

    render(<ProductCardContent product={product} screenWidth={400} />);

    expect(screen.getByText('grid-width:176')).toBeTruthy();
  });
});
