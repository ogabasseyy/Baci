import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { router } from 'expo-router';
import { Platform, Pressable, Text } from 'react-native';
import { create as mockCreate } from 'zustand';
import { CheckoutIdentityOverlayProvider } from '@/components/checkout/checkout-identity/CheckoutIdentityOverlayProvider';
import { useAuthStore as mockUseAuthStore } from '@/stores/auth-store';
import { useNativeSharedCartStore } from '@/stores/native-shared-cart-store';
import { useCartCheckoutFlow } from './use-cart-checkout-flow';

const mockRefresh = jest.fn(async () => undefined);
const mockSend = jest.fn(async () => ({ success: true }));
const mockVerify = jest.fn(async () => ({ success: true }));
const mockGoogle = jest.fn(async () => ({ success: true }));
jest.mock('@/stores/auth-store', () => ({
  useAuthStore: mockCreate(() => ({
    user: null,
    signInWithOtp: () => mockSend(),
    verifyOtp: () => mockVerify(),
    signInWithGoogle: () => mockGoogle(),
  })),
}));
jest.mock('@/hooks/use-auth-guard', () => ({
  useAuthStatus: () => ({ user: mockUseAuthStore((state) => state.user) }),
}));
jest.mock('@/stores/native-shared-cart-store', () => ({
  useNativeSharedCartStore: mockCreate(() => ({
    writeNotice: null,
    enabled: true,
    status: 'ready',
    metadataReady: true,
    snapshot: { state: 'active', lines: [{}] },
    refresh: () => mockRefresh(),
  })),
}));
jest.mock('@/lib/supabase', () => ({ supabase: {} }));
jest.mock(
  '@/components/checkout/checkout-identity/hooks/useBottomSheetAnimation',
  () => ({ useBottomSheetAnimation: () => ({}) })
);
jest.mock(
  '@/components/checkout/checkout-identity/hooks/useHapticFeedback',
  () => ({ useHapticFeedback: () => ({ triggerHaptic: jest.fn() }) })
);
jest.mock('@/components/ui/AppKeyboardContainer', () => ({
  __esModule: true,
  default: require('react-native').View,
}));
jest.mock('expo-router', () => ({
  router: { push: jest.fn(), replace: jest.fn() },
  useIsFocused: () => true,
}));

function Cart({ blocked = false }: { blocked?: boolean }) {
  const signedIn = mockUseAuthStore((state) => Boolean(state.user));
  const { handleCheckoutGroup } = useCartCheckoutFlow({
    isAuthenticated: signedIn,
    isPriceChangeVisible: blocked,
  });
  return (
    <>
      <Pressable onPress={() => handleCheckoutGroup('pod')}>
        <Text>Pay on delivery</Text>
      </Pressable>
      <Pressable onPress={() => handleCheckoutGroup('prepaid')}>
        <Text>Prepaid</Text>
      </Pressable>
    </>
  );
}
function checkout(blocked = false) {
  return (
    <CheckoutIdentityOverlayProvider>
      <Cart blocked={blocked} />
    </CheckoutIdentityOverlayProvider>
  );
}
function authenticate() {
  mockUseAuthStore.setState({
    user: {
      id: 'buyer',
      aud: 'authenticated',
      app_metadata: {},
      user_metadata: {},
      created_at: '2026-01-01',
    },
  });
}
beforeEach(() => {
  jest.clearAllMocks();
  mockUseAuthStore.setState({ user: null });
  useNativeSharedCartStore.setState({ writeNotice: null });
});
it('waits for Google and rechecks the selected prepaid cart before navigating once', async () => {
  render(checkout());
  fireEvent.press(screen.getByText('Prepaid'));
  fireEvent.press(await screen.findByText('Sign in with Google'));
  expect(mockGoogle).toHaveBeenCalledTimes(1);
  expect(router.push).not.toHaveBeenCalled();
  await act(async () => authenticate());
  await waitFor(() =>
    expect(router.push).toHaveBeenCalledWith({
      pathname: '/checkout',
      params: { group: 'prepaid' },
    })
  );
  expect(mockRefresh).toHaveBeenCalledTimes(2);
  expect(router.push).toHaveBeenCalledTimes(1);
  expect(router.replace).not.toHaveBeenCalled();
});
it('keeps the selected pay-on-delivery group through an email code and delayed auth', async () => {
  render(checkout());
  fireEvent.press(screen.getByText('Pay on delivery'));
  fireEvent.changeText(
    await screen.findByLabelText('Email address'),
    'buyer@example.com'
  );
  fireEvent.press(screen.getByText('Continue with email'));
  fireEvent.changeText(
    await screen.findByLabelText('Verification code'),
    '123456'
  );
  await act(async () =>
    fireEvent.press(screen.getByText('Verify & continue checkout'))
  );
  expect(mockVerify).toHaveBeenCalledTimes(1);
  expect(router.push).not.toHaveBeenCalled();
  await act(async () => authenticate());
  await waitFor(() => expect(router.push).toHaveBeenCalledTimes(1));
  expect(router.push).toHaveBeenCalledWith({
    pathname: '/checkout',
    params: { group: 'pod' },
  });
  expect(mockRefresh).toHaveBeenCalledTimes(2);
});
it('keeps price review ahead of checkout after social authentication', async () => {
  const view = render(checkout());
  fireEvent.press(screen.getByText('Prepaid'));
  fireEvent.press(await screen.findByText('Sign in with Google'));
  view.rerender(checkout(true));
  await act(async () => authenticate());
  expect(mockRefresh).toHaveBeenCalledTimes(2);
  expect(router.push).not.toHaveBeenCalled();
  expect(router.replace).not.toHaveBeenCalled();
});
it('keeps the first accepted checkout group during repeated taps', async () => {
  render(checkout());
  fireEvent.press(screen.getByText('Pay on delivery'));
  fireEvent.press(screen.getByText('Prepaid'));
  fireEvent.press(await screen.findByText('Continue as Guest'));
  await waitFor(() => expect(router.push).toHaveBeenCalledTimes(1));
  expect(router.push).toHaveBeenCalledWith({
    pathname: '/checkout',
    params: { group: 'pod' },
  });
  expect(mockRefresh).toHaveBeenCalledTimes(2);
});

it.each([
  'android',
  'ios',
] as const)('keeps cart failures actionable during sign-in on %s', async (platform) => {
  const os = jest.replaceProperty(Platform, 'OS', platform);
  try {
    render(checkout());
    fireEvent.press(screen.getByText('Prepaid'));
    await screen.findByLabelText('Email address');
    act(() =>
      useNativeSharedCartStore.setState({ writeNotice: 'That item is gone.' })
    );
    expect(screen.getByText('That item is gone.')).toBeOnTheScreen();
    fireEvent.press(screen.getByLabelText('Dismiss cart message'));
    expect(screen.queryByText('That item is gone.')).toBeNull();
    expect(screen.getByLabelText('Email address')).toBeOnTheScreen();
    expect(router.push).not.toHaveBeenCalled();
  } finally {
    os.restore();
  }
});
