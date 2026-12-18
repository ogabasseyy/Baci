import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { fireEvent, render, screen } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import {
  mockAdSlotModule,
  mockAuthGuardModule,
  mockCartRepriceModule,
  mockCartStateHolder,
  mockCartStoreModule,
  mockCheckoutEntryPrefetchModule,
  mockCheckoutIdentityModule,
  mockColorSchemeModule,
  mockExpoRouterModule,
  mockHapticsModule,
  mockReactQueryModule,
  mockReanimatedModule,
  mockSafeAreaModule,
  mockSafeImageModule,
  mockShallowModule,
  mockUIStoreModule,
  setupCartMocks,
} from './cart.test-utils';

const mockAddToCart = jest.fn();

jest.mock('expo-router/react-navigation', () => ({ useIsFocused: () => true }));
jest.mock('expo-router', () => mockExpoRouterModule());
jest.mock('@tanstack/react-query', () => mockReactQueryModule());
jest.mock('@/components/checkout/checkout-entry-prefetch', () =>
  mockCheckoutEntryPrefetchModule()
);
jest.mock('@/components/cart/use-cart-reprice', () => mockCartRepriceModule());
jest.mock('@/components/ads/AdSlot', () => mockAdSlotModule());
jest.mock('expo-haptics', () => mockHapticsModule());
jest.mock('zustand/react/shallow', () => mockShallowModule());
jest.mock('react-native-reanimated', () => mockReanimatedModule());
jest.mock('@/components/useColorScheme', () => mockColorSchemeModule());
jest.mock('@/components/checkout/checkout-identity', () =>
  mockCheckoutIdentityModule()
);
jest.mock(
  '@/components/checkout/checkout-identity/useCheckoutIdentityOverlay',
  () => ({
    useCheckoutIdentityOverlay: () => ({
      isOpen: false,
      open: jest.fn(),
      close: jest.fn(),
    }),
  })
);
jest.mock('@/components/ui/SafeImage', () => mockSafeImageModule());
jest.mock('@/stores/cart-store', () => mockCartStoreModule());
jest.mock('@/hooks/use-cart', () => ({
  useCart: () => ({ addToCart: mockAddToCart }),
}));
jest.mock('@/hooks/useMerchantPaymentSettings', () => ({
  merchantPaymentSettingsQueryKey: ['test-payment-settings'],
  useMerchantPaymentSettings: () => ({
    data: { shipping_insurance_enabled: true },
  }),
}));
jest.mock('@/hooks/use-warm-merchant-payment-settings', () => ({
  useWarmMerchantPaymentSettings: jest.fn(),
}));
jest.mock('@/hooks/use-auth-guard', () => mockAuthGuardModule());
jest.mock('react-native-safe-area-context', () => mockSafeAreaModule());
jest.mock('@/stores/ui-store', () => mockUIStoreModule());
jest.mock('@/components/cart/AssuranceOptOutModal', () => {
  const { Pressable, Text } =
    jest.requireActual<typeof import('react-native')>('react-native');
  return function MockAssuranceOptOutModal({
    visible,
    onAddAccessory,
  }: {
    visible: boolean;
    onAddAccessory: (product: {
      id: string;
      slug: string;
      name: string;
      price: number;
    }) => void;
    children?: ReactNode;
  }) {
    if (!visible) return null;
    return (
      <Pressable
        accessibilityRole="button"
        onPress={() =>
          onAddAccessory({
            id: 'case-1',
            slug: 'case-1',
            name: 'Protective Case',
            price: 12000,
          })
        }
      >
        <Text>Add Case Upsell</Text>
      </Pressable>
    );
  };
});

import CartScreen from '@/app/cart';
import { toAccessoryCartItem } from '@/components/cart/assurance-opt-out-helpers';

describe('CartScreen assurance upsell validation', () => {
  beforeEach(() => {
    setupCartMocks();
    mockAddToCart.mockReset();
    mockCartStateHolder.current = {
      ...(mockCartStateHolder.current as Record<string, unknown>),
      items: [
        {
          id: 'cart-1',
          product_id: 'product-1',
          slug: 'iphone-15',
          name: 'iPhone 15',
          price: 900_000,
          quantity: 1,
          condition: 'NEW',
          hasAssurance: true,
          assuranceRate: 0.05,
        },
      ],
    };
  });

  it('wires protective accessory upsells through useCart().addToCart', () => {
    render(<CartScreen />);

    fireEvent.press(
      screen.getByRole('switch', {
        name: 'Toggle Ogabassey Assurance for iPhone 15',
      })
    );
    fireEvent.press(screen.getByRole('button', { name: 'Add Case Upsell' }));

    expect(mockAddToCart).toHaveBeenCalledWith(
      toAccessoryCartItem({
        id: 'case-1',
        slug: 'case-1',
        name: 'Protective Case',
        price: 12000,
      })
    );
  });
});
