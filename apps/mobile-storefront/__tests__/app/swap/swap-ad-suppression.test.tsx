import { describe, expect, it, jest } from '@jest/globals';
import { fireEvent, render, screen } from '@testing-library/react-native';

let latestSuppressAds: boolean | undefined;

jest.mock('expo-router', () => ({
  Stack: { Screen: () => null },
  router: { back: jest.fn() },
}));

jest.mock('@react-native-vector-icons/ionicons', () => 'Ionicons');

jest.mock('@/components/storefront/StorefrontScreenShell', () => {
  const React = jest.requireActual('react') as typeof import('react');
  const { View } = jest.requireActual(
    'react-native'
  ) as typeof import('react-native');
  return {
    StorefrontScreenShell: ({ children }: { children?: React.ReactNode }) =>
      React.createElement(View, null, children),
  };
});

jest.mock('@/components/swap/SwapOverviewContent', () => {
  const React = jest.requireActual('react') as typeof import('react');
  const { Pressable, Text } = jest.requireActual(
    'react-native'
  ) as typeof import('react-native');
  return {
    SwapOverviewContent: ({
      onStartTradeIn,
      suppressAds,
    }: {
      onStartTradeIn: () => void;
      suppressAds?: boolean;
    }) => {
      latestSuppressAds = suppressAds;
      return React.createElement(
        Pressable,
        { accessibilityRole: 'button', onPress: onStartTradeIn },
        React.createElement(Text, null, 'Start Trade-in')
      );
    },
  };
});

import SwapScreen from '@/app/swap/index';

describe('SwapScreen ad suppression through modal dismissal', () => {
  it('keeps SwapOverviewContent ads suppressed until SwapTradeInModal emits onDismiss', () => {
    const { Modal } = jest.requireActual(
      'react-native'
    ) as typeof import('react-native');
    const { UNSAFE_getByType } = render(<SwapScreen />);

    expect(latestSuppressAds).toBe(false);

    fireEvent.press(screen.getByRole('button', { name: 'Start Trade-in' }));
    expect(latestSuppressAds).toBe(true);

    const modal = UNSAFE_getByType(Modal);
    fireEvent(modal, 'requestClose');
    expect(latestSuppressAds).toBe(true);

    fireEvent(UNSAFE_getByType(Modal), 'dismiss');
    expect(latestSuppressAds).toBe(false);
  });
});
