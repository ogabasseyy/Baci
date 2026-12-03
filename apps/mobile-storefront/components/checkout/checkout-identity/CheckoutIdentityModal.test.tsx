import { fireEvent, render } from '@testing-library/react-native';
import type React from 'react';
import { CheckoutIdentityModal } from './CheckoutIdentityModal';

const mockRouterPush = jest.fn();
const mockUseSignInForm = jest.fn();
const mockSignInForm = jest.fn();

jest.mock('expo-router', () => ({
  router: {
    push: (...args: unknown[]) => mockRouterPush(...args),
  },
}));

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
}));

jest.mock('@react-native-vector-icons/ionicons', () => 'Ionicons');

jest.mock('@/components/ui/AppKeyboardContainer', () => {
  const { View } = require('react-native');
  return function MockAppKeyboardContainer({
    children,
  }: {
    children: React.ReactNode;
  }) {
    return <View>{children}</View>;
  };
});

jest.mock('@/components/useColorScheme', () => ({
  useColorScheme: () => 'light',
}));

jest.mock('./hooks', () => ({
  useBottomSheetAnimation: () => ({
    animatedBackdropStyle: {},
    animatedSheetStyle: {},
  }),
  useHapticFeedback: () => ({
    triggerHaptic: jest.fn(),
  }),
  useSignInForm: (options: unknown) => {
    mockUseSignInForm(options);
    return {
      error: null,
      handleAppleSignIn: jest.fn(),
      handleGoogleSignIn: jest.fn(),
      isLoading: false,
    };
  },
}));

jest.mock('./components', () => {
  const { Pressable, Text, View } = require('react-native');
  return {
    Divider: () => null,
    ErrorAlert: () => null,
    GuestCheckoutCard: ({ onPress }: { onPress: () => void }) => (
      <Pressable onPress={onPress} accessibilityRole="button">
        <Text>Continue as guest</Text>
      </Pressable>
    ),
    SecurityFooter: () => null,
    SignInForm: (props: unknown) => {
      mockSignInForm(props);
      return <View testID="sign-in-form" />;
    },
    SocialCheckoutButtons: () => null,
  };
});

describe('CheckoutIdentityModal', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('forwards checkoutGroup to social auth, email SignInForm, and guest checkout', () => {
    const onClose = jest.fn();
    const { getByLabelText, getByText } = render(
      <CheckoutIdentityModal
        isOpen={true}
        onClose={onClose}
        checkoutGroup="pod"
      />
    );

    expect(mockUseSignInForm).toHaveBeenCalledWith(
      expect.objectContaining({ checkoutGroup: 'pod' })
    );

    fireEvent.press(getByLabelText('Sign in with email'));
    expect(mockSignInForm).toHaveBeenCalledWith(
      expect.objectContaining({
        checkoutGroup: 'pod',
        showSocialButtons: false,
      })
    );

    fireEvent.press(getByLabelText('Back to checkout options'));
    fireEvent.press(getByText('Continue as guest'));
    expect(mockRouterPush).toHaveBeenCalledWith({
      pathname: '/checkout',
      params: { group: 'pod' },
    });
  });
});
