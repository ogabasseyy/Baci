import { describe, expect, it, jest } from '@jest/globals';
import { render, screen } from '@testing-library/react-native';
import Colors from '@/constants/Colors';
import { SwapOverviewContent } from './SwapOverviewContent';

jest.mock('@react-native-vector-icons/ionicons', () => 'Ionicons');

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

describe('SwapOverviewContent', () => {
  it('renders PRODUCT_GRID_MPU until the trade-in modal suppresses ads', () => {
    const { rerender } = render(
      <SwapOverviewContent colors={Colors.light} onStartTradeIn={() => {}} />
    );

    expect(screen.getByTestId('ad-slot-PRODUCT_GRID_MPU')).toBeTruthy();

    rerender(
      <SwapOverviewContent
        colors={Colors.light}
        onStartTradeIn={() => {}}
        suppressAds
      />
    );

    expect(screen.queryByTestId('ad-slot-PRODUCT_GRID_MPU')).toBeNull();
  });
});
