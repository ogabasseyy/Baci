import { act, render, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  challengeResponse,
  contextResponse,
  establishChatwootWidgetContext as establishWidgetContext,
  installChatwootFrame as installFrame,
  CHATWOOT_WIDGET_ORIGIN as origin,
  authorizedCartResponse as response,
  sendChatwootWidgetMessage as sendWidgetMessage,
} from './chatwoot-inline-cart-test-fixtures';

const mocks = vi.hoisted(() => ({
  cartState: {
    addToCart: vi.fn(),
    ensureSharedCartSession: vi.fn(async () => ({ ok: true as const })),
    cart: [],
    isHydrated: true,
    merchantSlug: 'store',
    sharedCartEnabled: true,
    sharedCartRef: { cartId: 'cart-1', version: 8 },
    syncStatus: 'synced',
    updateQuantity: vi.fn(),
  },
  buildCsrfHeaders: vi.fn((headers) => headers),
}));

vi.mock('@/hooks/cart', () => ({ useCart: () => mocks.cartState }));
vi.mock('@/lib/csrf', () => ({
  CSRF_HEADER_NAME: 'x-csrf-token',
  buildCsrfHeaders: mocks.buildCsrfHeaders,
  getClientCsrfToken: () => 'csrf-token',
}));
vi.mock('@/hooks/use-merchant-client', () => ({
  useMerchantSafe: () => ({ merchant: { id: 'merchant-1' } }),
}));
vi.mock('@/config/oxygen-storefront-staging', () => ({
  isOxygenStorefrontStagingEnabled: () => true,
}));
vi.mock('@/lib/supabase/client', () => ({
  createClient: () => ({
    auth: {
      getUser: async () => ({ data: { user: { email: 'ada@example.com' } } }),
    },
  }),
}));

import {
  rememberChatwootCheckoutOrder,
  resetChatwootCheckoutOrderMemory,
} from './chatwoot-checkout-memory';
import { useChatwootInlineCartBridge } from './use-chatwoot-inline-cart-bridge';

function HookHarness({
  checkoutEnabled,
  openSecureApplication,
  onAuthRequired,
}: {
  checkoutEnabled?: boolean;
  openSecureApplication?: (path: string) => void;
  onAuthRequired?: () => void;
}) {
  useChatwootInlineCartBridge(
    'store',
    origin,
    checkoutEnabled,
    openSecureApplication,
    onAuthRequired
  );
  return null;
}

const placeData = {
  requestId: 'place-request-1',
  conversationId: 905,
  sessionToken: 'session-905',
  cartVersion: 8,
  customer: {
    firstName: 'Ada',
    lastName: 'Obi',
    email: 'ada@example.com',
    phone: '+2348012345678',
  },
  address: { line1: '12 Admiralty Way', city: 'Lekki', state: 'Lagos' },
  delivery: {
    displayName: 'Standard delivery',
    priceMajor: 2500,
    pickup: false,
  },
};

function widgetPosts(
  postMessage: ReturnType<typeof installFrame>['postMessage'],
  prefix: string
) {
  return postMessage.mock.calls
    .map(([payload]) => String(payload))
    .filter((payload) => payload.startsWith(prefix))
    .map((payload) => JSON.parse(payload.slice(prefix.length)));
}

describe('useChatwootInlineCartBridge Oxygen auth & session preservation', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    document.body.innerHTML = '';
    mocks.cartState.sharedCartRef = { cartId: 'cart-1', version: 8 };
    vi.stubGlobal(
      'fetch',
      vi.fn(async (path: string, init: RequestInit = {}) => {
        const url = new URL(path, 'https://store.test');
        const body = JSON.parse(String(init.body)) as Record<string, unknown>;
        if (url.pathname.endsWith('/challenge')) {
          return challengeResponse(String(body.requestId));
        }
        if (url.pathname.endsWith('/verify')) {
          return contextResponse(String(body.contextToken));
        }
        return response(905);
      })
    );
  });

  it('invokes onAuthRequired when Oxygen checkout fails with auth_required, even without openSecureApplication', async () => {
    resetChatwootCheckoutOrderMemory();
    const { target, postMessage } = installFrame();
    const onAuthRequired = vi.fn();
    render(<HookHarness checkoutEnabled onAuthRequired={onAuthRequired} />);

    await act(async () => {
      await establishWidgetContext(target, postMessage);
      sendWidgetMessage(target, 'baci-checkout-place-request', {
        ...placeData,
        customer: { ...placeData.customer, email: 'guest@example.com' },
        paymentMethod: 'oxygen',
      });
      await waitFor(() => expect(onAuthRequired).toHaveBeenCalledTimes(1), {
        timeout: 10_000,
      });
    });

    expect(widgetPosts(postMessage, 'baci-checkout-place-result:')).toEqual([
      { requestId: 'place-request-1', status: 'failed', code: 'auth_required' },
    ]);
  });

  it('preserves an established bridge session when openSecureApplication and onAuthRequired resolve later', async () => {
    resetChatwootCheckoutOrderMemory();
    const orderId = '6974e8cc-4e90-4ca9-b2cf-aa2abaf461df';
    rememberChatwootCheckoutOrder(
      'later-oxygen-order',
      { merchantId: 'merchant-1', conversationId: 905, cartId: 'cart-1' },
      {
        orderId,
        orderNumber: 'ORD-1003',
        trackingToken: null,
        amountDueMajor: 42000,
        currency: 'NGN',
        paymentMethod: 'oxygen',
      }
    );
    const { target, postMessage } = installFrame();
    const { rerender } = render(<HookHarness checkoutEnabled />);

    await act(async () => {
      await establishWidgetContext(target, postMessage);
    });

    const openSecureApplication = vi.fn();
    rerender(
      <HookHarness
        checkoutEnabled
        openSecureApplication={openSecureApplication}
        onAuthRequired={() => undefined}
      />
    );

    await act(async () => {
      sendWidgetMessage(target, 'baci-checkout-place-request', {
        ...placeData,
        paymentMethod: 'oxygen',
      });
      await waitFor(
        () =>
          expect(openSecureApplication).toHaveBeenCalledWith(
            `/payments/oxygen/${orderId}`
          ),
        { timeout: 10_000 }
      );
    });
  });
});
