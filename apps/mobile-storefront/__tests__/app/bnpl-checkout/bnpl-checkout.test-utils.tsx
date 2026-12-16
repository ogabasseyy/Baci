import { jest } from '@jest/globals';
import { render, screen } from '@testing-library/react-native';
import { Camera, PermissionStatus } from 'expo-camera';
import { router } from 'expo-router';
import type React from 'react';
import { Linking } from 'react-native';
import { WebView } from 'react-native-webview';
import BNPLCheckoutScreen from '@/app/bnpl-checkout';

export { BNPLCheckoutScreen, router, WebView };

export const mockOpenInAppBrowser = jest.fn(async (_url: string) => ({
  type: 'opened',
}));

jest.mock('@/lib/open-in-app-browser', () => ({
  openInAppBrowser: (url: string) => mockOpenInAppBrowser(url),
}));

export const mockClearCart = jest.fn();
export const mockOpenSettings = jest
  .spyOn(Linking, 'openSettings')
  .mockResolvedValue(undefined);
export const mockCheckoutFixture: {
  renderEvents: string[];
  searchParams: Record<string, string | string[]>;
} = { renderEvents: [], searchParams: {} };

jest.mock('expo-router', () => ({
  Stack: {
    Screen: () => null,
  },
  router: {
    back: jest.fn(),
    replace: jest.fn(),
  },
  useLocalSearchParams: () => mockCheckoutFixture.searchParams,
}));

jest.mock('expo-camera', () => ({
  Camera: {
    requestCameraPermissionsAsync: jest.fn(),
  },
  PermissionStatus: {
    DENIED: 'denied',
    GRANTED: 'granted',
    UNDETERMINED: 'undetermined',
  },
}));

jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: ({
    children,
    edges,
  }: {
    children?: React.ReactNode;
    edges?: string[];
  }) => {
    const { View } =
      jest.requireActual<typeof import('react-native')>('react-native');

    return (
      <View accessibilityLabel={`safe-area-edges:${edges?.join(',') ?? 'all'}`}>
        {children}
      </View>
    );
  },
}));

jest.mock('react-native-webview', () => ({
  WebView: ({
    javaScriptCanOpenWindowsAutomatically,
    mediaCapturePermissionGrantType,
    onError,
    onLoadStart,
    onMessage,
    onNavigationStateChange,
    onOpenWindow,
    onShouldStartLoadWithRequest,
    setSupportMultipleWindows,
    source,
    thirdPartyCookiesEnabled,
  }: {
    javaScriptCanOpenWindowsAutomatically?: boolean;
    mediaCapturePermissionGrantType?: string;
    onError?: (event: {
      nativeEvent: { description?: string; url?: string };
    }) => void;
    onLoadStart?: () => void;
    onMessage?: (event: { nativeEvent: { data: string } }) => void;
    onNavigationStateChange?: (event: { url: string }) => void;
    onOpenWindow?: (event: { nativeEvent: { targetUrl: string } }) => void;
    onShouldStartLoadWithRequest?: (event: {
      isTopFrame?: boolean;
      url: string;
    }) => boolean;
    setSupportMultipleWindows?: boolean;
    source: { headers?: Record<string, string>; uri: string };
    thirdPartyCookiesEnabled?: boolean;
  }) => {
    mockCheckoutFixture.renderEvents.push('webview');
    const { Pressable, Text, View } =
      jest.requireActual<typeof import('react-native')>('react-native');
    const openWindow = (targetUrl: string) =>
      onOpenWindow?.({ nativeEvent: { targetUrl } });

    return (
      <View>
        <Text>{`webview:${source.uri}`}</Text>
        <Text>{`webview-accept:${source.headers?.Accept ?? ''}`}</Text>
        <Text>{`popup-windows:${String(
          javaScriptCanOpenWindowsAutomatically
        )}`}</Text>
        <Text>{`multi-window:${String(setSupportMultipleWindows)}`}</Text>
        <Text>{`open-window-handler:${String(Boolean(onOpenWindow))}`}</Text>
        <Text>{`third-party-cookies:${String(thirdPartyCookiesEnabled)}`}</Text>
        <Text>{`media-capture:${String(
          mediaCapturePermissionGrantType
        )}`}</Text>
        <Pressable
          accessibilityLabel="mock-bnpl-open-credit-direct-popup"
          onPress={() =>
            openWindow('https://checkout.creditdirect.ng/bnpl/session-123')
          }
        >
          <Text>open-credit-direct-popup</Text>
        </Pressable>
        <Pressable
          accessibilityLabel="mock-bnpl-open-untrusted-popup"
          onPress={() => openWindow('https://evil.example/phish')}
        >
          <Text>open-untrusted-popup</Text>
        </Pressable>
        <Pressable
          accessibilityLabel="mock-bnpl-open-blank-popup"
          onPress={() => openWindow('about:blank#provider-popup')}
        >
          <Text>open-blank-popup</Text>
        </Pressable>
        <Pressable
          accessibilityLabel="mock-bnpl-start-untrusted-top-frame"
          onPress={() =>
            onShouldStartLoadWithRequest?.({
              isTopFrame: true,
              url: 'https://evil.example/phish',
            })
          }
        >
          <Text>start-untrusted-top-frame</Text>
        </Pressable>
        <Pressable
          accessibilityLabel="mock-bnpl-start-custom-domain-redirect"
          onPress={() =>
            onShouldStartLoadWithRequest?.({
              isTopFrame: true,
              url: 'https://ogabassey.com/checkout/bnpl?gateway=credit_direct&orderId=order-123&email=customer%40example.com&customerName=Ada+Customer&customerPhone=%2B2348012345678&token=track-token-123',
            })
          }
        >
          <Text>start-custom-domain-redirect</Text>
        </Pressable>
        <Pressable
          accessibilityLabel="mock-bnpl-load-start"
          onPress={() => onLoadStart?.()}
        >
          <Text>load-start</Text>
        </Pressable>
        <Pressable
          accessibilityLabel="mock-bnpl-native-success-navigation"
          onPress={() =>
            onNavigationStateChange?.({
              url: 'https://usebaci.com/order-success?reference=cd-ref',
            })
          }
        >
          <Text>native-success-navigation</Text>
        </Pressable>
        <Pressable
          accessibilityLabel="mock-bnpl-success-message"
          onPress={() =>
            onMessage?.({
              nativeEvent: {
                data: JSON.stringify({
                  reference: 'bnpl-ref-123',
                  type: 'bnpl_success',
                }),
              },
            })
          }
        >
          <Text>success-message</Text>
        </Pressable>
        <Pressable
          accessibilityLabel="mock-bnpl-open-external-browser"
          onPress={() =>
            onMessage?.({
              nativeEvent: {
                data: JSON.stringify({
                  gateway: 'credit_direct',
                  orderId: 'order-123',
                  type: 'bnpl_open_external_browser',
                  url: 'https://evil.example/hijack',
                }),
              },
            })
          }
        >
          <Text>open-external-browser</Text>
        </Pressable>
        <Pressable
          accessibilityLabel="mock-bnpl-error-then-load-start"
          onPress={() => {
            onError?.({
              nativeEvent: {
                description: 'Provider connection failed',
                url: source.uri,
              },
            });
            onLoadStart?.();
          }}
        >
          <Text>error-then-load-start</Text>
        </Pressable>
      </View>
    );
  },
}));

jest.mock('@/components/useColorScheme', () => ({
  useColorScheme: () => 'light',
}));

jest.mock('@/lib/api-url', () => ({
  resolveApiBaseUrl: () => 'https://usebaci.com',
}));

jest.mock('@/stores/cart-store', () => ({
  useCartStore: Object.assign(
    (selector: (state: { clearCart: () => void }) => unknown) =>
      selector({ clearCart: mockClearCart }),
    { getState: () => ({ items: [] }) }
  ),
}));

export const mockRequestCameraPermissionsAsync = jest.mocked(
  Camera.requestCameraPermissionsAsync
);

export function buildCameraPermissionResponse(
  granted: boolean,
  canAskAgain = true
) {
  return {
    canAskAgain,
    expires: 'never',
    granted,
    status: granted ? PermissionStatus.GRANTED : PermissionStatus.DENIED,
  } satisfies Awaited<ReturnType<typeof Camera.requestCameraPermissionsAsync>>;
}

export async function renderReadyBNPLCheckoutScreen() {
  const rendered = render(<BNPLCheckoutScreen />);

  await screen.findByText(/^webview:/);
  return rendered;
}

export function resetBNPLCheckoutFixture() {
  jest.clearAllMocks();
  jest.useRealTimers();
  mockCheckoutFixture.renderEvents = [];
  mockRequestCameraPermissionsAsync.mockImplementation(() => {
    mockCheckoutFixture.renderEvents.push('camera-permission');
    return Promise.resolve(buildCameraPermissionResponse(true));
  });
  mockCheckoutFixture.searchParams = {
    amount: '250000',
    customerEmail: 'customer@example.com',
    customerName: 'Ada Customer',
    customerPhone: '+2348012345678',
    gateway: 'credit_direct',
    merchantSlug: 'ogabassey',
    merchantDomain: 'ogabassey.com',
    orderId: 'order-123',
    trackingToken: 'track-token-123',
  };
}
