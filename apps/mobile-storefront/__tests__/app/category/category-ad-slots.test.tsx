import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { render, screen } from '@testing-library/react-native';
import {
  getLatestFlashListProps,
  mockAdSlotModule,
  mockExpoRouterModule,
  mockFlashListModule,
  mockHooksModule,
  mockProductCardModule,
  mockStorefrontInsetsModule,
  mockStorefrontScreenShellModule,
  mockUseCategories,
  mockUseLocalSearchParams,
  setProductsState,
  setupCategoryMocks,
} from './category.test-utils';

jest.mock('expo-router', () => mockExpoRouterModule());
jest.mock('@shopify/flash-list', () => mockFlashListModule());
jest.mock('@/components/storefront/StorefrontScreenShell', () =>
  mockStorefrontScreenShellModule()
);
jest.mock('@/hooks/use-storefront-insets', () => mockStorefrontInsetsModule());
jest.mock('@/hooks', () => mockHooksModule());
jest.mock('@/components/ads/AdSlot', () => mockAdSlotModule());
jest.mock('@/components/storefront/ProductCard', () => mockProductCardModule());

import CategoryScreen from '@/app/category/[slug]';

describe('CategoryScreen ad slots', () => {
  beforeEach(() => {
    setupCategoryMocks();
  });

  it('renders the category MPU inline inside the virtualized list only once resolved', () => {
    const { unmount } = render(<CategoryScreen />);
    expect(screen.getByTestId('ad-slot-PRODUCT_GRID_MPU')).toBeTruthy();
    unmount();

    mockUseLocalSearchParams.mockReturnValue({ slug: '' });
    setProductsState({ products: [] });
    render(<CategoryScreen />);
    expect(screen.queryByTestId('ad-slot-PRODUCT_GRID_MPU')).toBeNull();
  });

  it('shows the inline category MPU on the all-products page', () => {
    mockUseLocalSearchParams.mockReturnValue({ slug: 'all' });
    mockUseCategories.mockReturnValue({ data: [], isLoading: false });
    setProductsState();
    render(<CategoryScreen />);

    expect(screen.getByTestId('ad-slot-PRODUCT_GRID_MPU')).toBeTruthy();
  });

  it('withholds the category MPU when the resolved category is empty', () => {
    setProductsState({ products: [] });
    render(<CategoryScreen />);

    expect(screen.queryByTestId('ad-slot-PRODUCT_GRID_MPU')).toBeNull();
  });

  it.each([
    { name: 'loading', state: { isLoading: true, products: [] } },
    {
      name: 'error',
      state: { error: 'Failed to load products', products: [] },
    },
    { name: 'unresolved slug', state: { products: [] } },
  ])('withholds the category MPU while $name', ({ state }) => {
    if ('error' in state && state.error) {
      setProductsState({ error: state.error, products: [] });
    } else if ('isLoading' in state && state.isLoading) {
      setProductsState({ isLoading: true, products: [] });
    } else {
      mockUseCategories.mockReturnValue({ data: [], isLoading: false });
      setProductsState({ products: [] });
    }
    render(<CategoryScreen />);

    expect(screen.queryByTestId('ad-slot-PRODUCT_GRID_MPU')).toBeNull();
  });

  it('hides the pagination footer spinner when an error occurs with retained products', () => {
    setProductsState({
      error: 'Failed to load next page',
      hasMore: true,
      products: [{ id: 'product-1', slug: 'test-product' }],
    });
    render(<CategoryScreen />);

    const Footer = getLatestFlashListProps()?.ListFooterComponent as
      | (() => React.ReactNode)
      | undefined;
    expect(Footer?.() ?? null).toBeNull();
  });

  it('renders a measurement placeholder instead of mounting AdSlot for FlashList Measurement renders', () => {
    render(<CategoryScreen />);
    const renderItem = getLatestFlashListProps()?.renderItem as
      | ((info: {
          item: { kind: 'category-mpu'; id: string };
          index: number;
          target: string;
        }) => React.ReactElement)
      | undefined;

    expect(renderItem).toBeDefined();
    if (!renderItem) return;

    const measurementView = render(
      renderItem({
        item: { kind: 'category-mpu', id: 'category-mpu-phones' },
        index: 6,
        target: 'Measurement',
      })
    );

    expect(
      measurementView.queryByTestId('ad-slot-PRODUCT_GRID_MPU')
    ).toBeNull();
    expect(
      measurementView.getByTestId('category-ad-measurement-placeholder')
    ).toBeTruthy();
  });
});
