import { describe, expect, it, jest } from '@jest/globals';
import { render, screen } from '@testing-library/react-native';
import Colors from '@/constants/Colors';
import type { Product } from '@/types/product';
import { ProductDetailsContentSections } from './ProductDetailsContentSections';

jest.mock('@/components/ads/AdSlot', () => {
  const React = jest.requireActual('react') as typeof import('react');
  const { View } = jest.requireActual(
    'react-native'
  ) as typeof import('react-native');
  return {
    AdSlot: ({ placement }: { placement: string }) =>
      React.createElement(View, { testID: `ad-slot-${placement}` }),
  };
});

jest.mock('@/components/product/ReviewsList', () => {
  const React = jest.requireActual('react') as typeof import('react');
  const { Text } = jest.requireActual(
    'react-native'
  ) as typeof import('react-native');
  return {
    ReviewsList: () => React.createElement(Text, null, 'Reviews List'),
  };
});

jest.mock('@/components/ui/HTMLRenderer', () => {
  const React = jest.requireActual('react') as typeof import('react');
  const { Text } = jest.requireActual(
    'react-native'
  ) as typeof import('react-native');
  return {
    HTMLRenderer: ({ html }: { html: string }) =>
      React.createElement(Text, null, html),
  };
});

const sampleProduct: Product = {
  id: 'prod-1',
  name: 'iPhone 16 Pro',
  slug: 'iphone-16-pro',
  price: 1500000,
  description: 'Pro camera system',
  image: '',
  images: [],
};

describe('ProductDetailsContentSections', () => {
  it('renders PRODUCT_GRID_MPU between product details and reviews when not suppressed', () => {
    const { rerender } = render(
      <ProductDetailsContentSections
        colors={Colors.light}
        hasMoreReviews={false}
        loadMoreReviews={async () => undefined}
        onMarkHelpful={() => undefined}
        product={sampleProduct}
        reviews={[]}
        reviewStats={null}
        reviewsLoading={false}
      />
    );

    expect(screen.getByTestId('ad-slot-PRODUCT_GRID_MPU')).toBeTruthy();

    rerender(
      <ProductDetailsContentSections
        colors={Colors.light}
        hasMoreReviews={false}
        loadMoreReviews={async () => undefined}
        onMarkHelpful={() => undefined}
        product={sampleProduct}
        reviews={[]}
        reviewStats={null}
        reviewsLoading={false}
        suppressAds
      />
    );

    expect(screen.queryByTestId('ad-slot-PRODUCT_GRID_MPU')).toBeNull();
  });
});
