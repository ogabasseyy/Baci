import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { BNPLCheckoutScreen } from '@/components/bnpl-checkout/BNPLCheckoutScreen';

let mockRouteParams: Record<string, string> = {};
let mockWebViewProps: Record<string, unknown> | undefined;
const mockControllerOverride = jest.fn();

jest.mock('expo-router', () => ({
  Stack: { Screen: () => null },
  router: { back: jest.fn(), replace: jest.fn() },
  useLocalSearchParams: () => mockRouteParams,
}));

jest.mock('react-native-webview', () => ({ WebView: () => null }));

jest.mock('./BNPLCheckoutWebView', () => ({
  BNPLCheckoutWebView: (props: Record<string, unknown>) => {
    mockWebViewProps = props;
    return null;
  },
}));

jest.mock('./use-bnpl-checkout-controller', () => ({
  useBNPLCheckoutController: (input: unknown) => mockControllerOverride(input),
}));

jest.mock('./use-camera-permission', () => ({
  useCameraPermission: () => ({
    canAskAgain: true,
    retry: jest.fn(),
    status: 'granted',
  }),
}));

jest.mock('@/components/useColorScheme', () => ({
  useColorScheme: () => 'light',
}));

jest.mock('@/lib/api-url', () => ({
  resolveApiBaseUrl: () => 'https://usebaci.com',
}));

jest.mock('@/stores/cart-store', () => ({
  useCartStore: (selector: (state: { clearCart: () => void }) => unknown) =>
    selector({ clearCart: jest.fn() }),
}));

function buildControllerMock(overrides: Record<string, unknown> = {}) {
  return {
    amount: '25000',
    bnplUrl: 'https://usebaci.com/ogabassey/checkout/bnpl?orderId=order-123',
    canContinueInBrowser: false,
    currentUrl: 'https://usebaci.com/ogabassey/checkout/bnpl?orderId=order-123',
    errorMessage: null,
    externalBrowserNotice: null,
    gatewayName: 'Credit Direct',
    handleCheckExternalBrowserStatus: jest.fn(),
    handleClose: jest.fn(),
    handleLoadEnd: jest.fn(),
    handleLoadStart: jest.fn(),
    handleNavigationChange: jest.fn(),
    handleOpenExternalBrowser: jest.fn(),
    handleOpenWindow: jest.fn(),
    handleRetry: jest.fn(),
    handleShouldStartLoadWithRequest: jest.fn(),
    handleWebViewError: jest.fn(),
    handleWebViewHttpError: jest.fn(),
    handleWebViewMessage: jest.fn(),
    isCheckingExternalStatus: false,
    isExternalBrowserActive: false,
    status: 'ready',
    validatedParams: { data: { gateway: 'credit_direct' }, isValid: true },
    webViewRef: { current: null },
    ...overrides,
  };
}

describe('BNPLCheckoutScreen external browser fallback', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockWebViewProps = undefined;
    mockRouteParams = { gateway: 'credit_direct', orderId: 'order-123' };
  });

  it('renders Continue in Browser on native checkout errors when eligible', () => {
    const handleOpenExternalBrowser = jest.fn();
    mockControllerOverride.mockReturnValueOnce(
      buildControllerMock({
        canContinueInBrowser: true,
        errorMessage: 'Failed to load payment page',
        handleOpenExternalBrowser,
        status: 'error',
      })
    );

    render(<BNPLCheckoutScreen />);

    fireEvent.press(
      screen.getByRole('button', { name: 'Continue in browser' })
    );
    expect(handleOpenExternalBrowser).toHaveBeenCalledTimes(1);
  });

  it('renders browser handoff view without WebView when external browser checkout is active', () => {
    const handleCheckExternalBrowserStatus = jest.fn();
    const handleOpenExternalBrowser = jest.fn();
    mockControllerOverride.mockReturnValueOnce(
      buildControllerMock({
        handleCheckExternalBrowserStatus,
        handleOpenExternalBrowser,
        isExternalBrowserActive: true,
      })
    );

    render(<BNPLCheckoutScreen />);

    fireEvent.press(
      screen.getByRole('button', { name: 'Check payment status' })
    );
    fireEvent.press(
      screen.getByRole('button', { name: 'Reopen checkout in browser' })
    );

    expect(handleCheckExternalBrowserStatus).toHaveBeenCalledTimes(1);
    expect(handleOpenExternalBrowser).toHaveBeenCalledTimes(1);
    expect(mockWebViewProps).toBeUndefined();
  });
});
