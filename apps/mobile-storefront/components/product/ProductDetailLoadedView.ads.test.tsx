import { describe, expect, it, jest } from '@jest/globals';
import { act, render } from '@testing-library/react-native';
import Colors from '@/constants/Colors';
import type { Product } from '@/types/product';
import { ProductDetailLoadedView } from './ProductDetailLoadedView';

let latestSuppressAds: boolean | undefined;
let latestOnImageZoomDismiss: (() => void) | undefined;

jest.mock('expo-router', () => ({
  Stack: { Screen: () => null },
  router: { back: jest.fn(), canGoBack: () => true, replace: jest.fn() },
}));

jest.mock('@react-native-vector-icons/ionicons', () => 'Ionicons');

jest.mock('react-native-reanimated', () => {
  const { ScrollView, View } =
    jest.requireActual<typeof import('react-native')>('react-native');
  return {
    default: { ScrollView, View },
    FadeIn: { duration: () => ({}) },
    ScrollView,
    View,
  };
});

jest.mock('@/components/product/ProductImageGallery', () => ({
  ProductImageGallery: ({
    onImageZoomDismiss,
  }: {
    onImageZoomDismiss?: () => void;
  }) => {
    latestOnImageZoomDismiss = onImageZoomDismiss;
    return null;
  },
}));

jest.mock('@/components/product/ProductDetailsBody', () => ({
  ProductDetailsBody: ({ suppressAds }: { suppressAds?: boolean }) => {
    latestSuppressAds = suppressAds;
    return null;
  },
}));

jest.mock('@/components/product/StickyBottomActions', () => ({
  StickyBottomActions: () => null,
}));

jest.mock('@/components/product/FlyToCartParticle', () => ({
  FlyToCartParticle: () => null,
}));

describe('ProductDetailLoadedView ad suppression through image zoom dismissal', () => {
  it('keeps suppressAds true after closing image zoom until onImageZoomDismiss fires', () => {
    const baseProps = {
      backButtonAnimatedStyle: {},
      bodyProps: {} as React.ComponentProps<
        typeof ProductDetailLoadedView
      >['bodyProps'],
      colors: Colors.light,
      flyingParticles: [],
      headerAnimatedStyle: {},
      insets: { bottom: 0, left: 0, right: 0, top: 0 },
      isSaved: false,
      onScroll: undefined,
      onShare: jest.fn(),
      onWishlistPress: jest.fn(),
      product: { id: 'prod-1', name: 'Phone' } as Product,
      savedToastState: { message: '', show: false, type: 'add' as const },
      showAddedToast: false,
      stickyProps: {} as React.ComponentProps<
        typeof ProductDetailLoadedView
      >['stickyProps'],
    };
    const galleryBase = {
      colors: Colors.light,
      discountPercentage: null,
      headerHeight: 300,
      imageAnimatedStyle: {},
      images: ['https://example.com/1.jpg'],
      selectedImageIndex: 0,
      setSelectedImageIndex: jest.fn(),
      setShowImageZoom: jest.fn(),
    };

    const { rerender } = render(
      <ProductDetailLoadedView
        {...baseProps}
        galleryProps={{ ...galleryBase, showImageZoom: true }}
      />
    );
    expect(latestSuppressAds).toBe(true);

    rerender(
      <ProductDetailLoadedView
        {...baseProps}
        galleryProps={{ ...galleryBase, showImageZoom: false }}
      />
    );
    expect(latestSuppressAds).toBe(true);

    act(() => {
      latestOnImageZoomDismiss?.();
    });
    expect(latestSuppressAds).toBe(false);
  });
});
