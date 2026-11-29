import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  useChatwootInlineCartBridge: vi.fn(),
  stagingEnabled: vi.fn(() => false),
  checkAvailability: vi.fn(async () => false),
  cleanup: vi.fn().mockResolvedValue(undefined),
  merchant: {
    id: 'merchant-1' as string | undefined,
    slug: 'store-a',
    feature_settings: { oxygen_enabled: true } as
      | { oxygen_enabled?: boolean }
      | undefined,
  },
}));

vi.mock('@/config/oxygen-storefront-staging', () => ({
  isOxygenStorefrontStagingEnabled: mocks.stagingEnabled,
}));
vi.mock(
  '@/components/storefront/ogabassey/pages/checkout/check-oxygen-storefront-availability',
  () => ({
    checkOxygenStorefrontAvailability: mocks.checkAvailability,
  })
);
vi.mock('@/hooks/use-chatwoot-inline-cart-bridge', () => ({
  useChatwootInlineCartBridge: mocks.useChatwootInlineCartBridge,
}));
vi.mock('@/hooks/merchant', () => ({
  useMerchantSafe: () => ({ merchant: mocks.merchant, basePath: '/store-a' }),
}));
vi.mock('./chat-order-actions', () => ({
  ChatOrderActions: () => <button type="button">View my orders</button>,
}));
vi.mock('@/components/payments/oxygen/oxygen-checkout-cleanup', () => ({
  cleanupOxygenCompletedCheckout: mocks.cleanup,
}));
vi.mock('@/components/storefront/checkout-code-signin', () => ({
  CheckoutCodeSignin: ({ onSuccess }: { onSuccess: () => void }) => (
    <button type="button" onClick={onSuccess}>
      Complete sign in
    </button>
  ),
}));
vi.mock('@/components/payments/oxygen/OxygenApplicationDialog', () => ({
  OxygenApplicationDialog: ({
    embedded,
    orderId,
    onCompleted,
  }: {
    embedded: boolean;
    orderId: string;
    onCompleted?: () => void;
  }) =>
    embedded ? (
      <div>
        <p aria-label="Secure application order">{orderId}</p>
        {onCompleted && (
          <button type="button" onClick={onCompleted}>
            Finish Oxygen
          </button>
        )}
      </div>
    ) : null,
}));

import { ChatwootInlineCartBridge } from './chatwoot-inline-cart-bridge';

function createWidgetHolder() {
  const postMessage = vi.fn();
  const holder = document.createElement('div');
  holder.id = 'cw-widget-holder';
  const widget = document.createElement('iframe');
  widget.id = 'chatwoot_live_chat_widget';
  Object.defineProperty(widget, 'contentWindow', {
    value: { postMessage },
    configurable: true,
  });
  holder.append(widget);
  document.body.append(holder);
  return { holder, widget, postMessage };
}

describe('ChatwootInlineCartBridge production Oxygen flow', () => {
  afterEach(() => {
    vi.clearAllMocks();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    mocks.stagingEnabled.mockReturnValue(false);
    mocks.checkAvailability.mockResolvedValue(false);
    mocks.merchant.id = 'merchant-1';
    mocks.merchant.slug = 'store-a';
    mocks.merchant.feature_settings = { oxygen_enabled: true };
    document.body.innerHTML = '';
  });

  it('admits production Oxygen when merchant availability resolves true', async () => {
    mocks.checkAvailability.mockResolvedValueOnce(true);

    render(
      <ChatwootInlineCartBridge
        storeSlug="store-a"
        widgetOrigin="https://chatwoot.example.com"
        checkoutEnabled
      />
    );

    await act(async () => {
      await Promise.resolve();
    });

    expect(mocks.checkAvailability).toHaveBeenCalledWith('merchant-1');
    expect(typeof mocks.useChatwootInlineCartBridge.mock.lastCall?.[3]).toBe(
      'function'
    );
    expect(typeof mocks.useChatwootInlineCartBridge.mock.lastCall?.[4]).toBe(
      'function'
    );
    expect(mocks.useChatwootInlineCartBridge.mock.lastCall?.[5]).toBe(true);
  });

  it('keeps an active handoff application open even if an older mount availability check resolves false later', async () => {
    let resolveAvailability!: (available: boolean) => void;
    mocks.checkAvailability.mockReturnValueOnce(
      new Promise<boolean>((resolve) => {
        resolveAvailability = resolve;
      })
    );
    const orderId = '60000000-0000-4000-8000-000000000001';
    const { holder } = createWidgetHolder();
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        Response.json({
          order: {
            id: orderId,
            payment_method: 'oxygen',
            customer_name: 'Ada Obi',
            customer_email: 'ada@example.com',
            net_payable: 90_000,
          },
        })
      )
    );

    render(
      <ChatwootInlineCartBridge
        storeSlug="store-a"
        widgetOrigin="https://chatwoot.example.com"
        checkoutEnabled
      />
    );

    const openApp = mocks.useChatwootInlineCartBridge.mock.lastCall?.[3] as
      | ((path: string) => void)
      | undefined;
    expect(openApp).toBeTypeOf('function');
    act(() => {
      openApp?.(`/payments/oxygen/${orderId}`);
    });
    expect(
      await within(holder).findByLabelText('Secure application order')
    ).toHaveTextContent(orderId);

    await act(async () => {
      resolveAvailability(false);
      await Promise.resolve();
    });

    expect(
      within(holder).getByLabelText('Secure application order')
    ).toHaveTextContent(orderId);
  });

  it('opens sign-in on bank auth_required and posts baci-ekaette-oxygen-completed on completion', async () => {
    mocks.checkAvailability.mockResolvedValueOnce(true);
    const orderId = '60000000-0000-4000-8000-000000000001';
    const { holder, widget, postMessage } = createWidgetHolder();
    vi.stubGlobal(
      'fetch',
      vi.fn(async (path: string) => {
        if (String(path).includes('/bank-verification')) {
          return new Response(
            JSON.stringify({ error: 'Unauthorized', code: 'auth_required' }),
            { status: 401, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return Response.json({
          order: {
            id: orderId,
            order_number: 'ORD-888',
            payment_method: 'oxygen',
            customer_name: 'Ada Obi',
            customer_email: 'ada@example.com',
            total: 90_000,
            net_payable: 90_000,
          },
        });
      })
    );

    const origin = 'https://chatwoot.example.com';
    render(
      <ChatwootInlineCartBridge
        storeSlug="store-a"
        widgetOrigin={origin}
        checkoutEnabled
        oxygenHostedOrigins={['https://payment.hydrogenpay.com']}
        oxygenSelfieOrigins={['https://selfie.example.com']}
      />
    );

    await act(async () => {
      await Promise.resolve();
    });

    await act(async () => {
      fireEvent(
        window,
        new MessageEvent('message', {
          data: `baci-ekaette-bank:${JSON.stringify({
            requestId: '11111111-1111-4111-8111-111111111111',
            action: 'banks',
            conversationId: 905,
            sessionToken: 'session-905',
          })}`,
          origin,
          source: widget.contentWindow,
        })
      );
    });

    await waitFor(() => {
      expect(postMessage).toHaveBeenCalledWith(
        expect.stringContaining('"status":"auth_required"'),
        origin
      );
    });
    expect(
      within(holder).getByRole('region', {
        name: 'Sign in to continue in Ekaette',
      })
    ).toBeVisible();
    fireEvent.click(
      within(holder).getByRole('button', { name: 'Complete sign in' })
    );
    await waitFor(() => expect(mocks.checkAvailability).toHaveBeenCalledTimes(2));

    const openApplication = mocks.useChatwootInlineCartBridge.mock.lastCall?.[3] as
      | ((path: string) => void)
      | undefined;
    act(() => {
      openApplication?.(`/payments/oxygen/${orderId}`);
    });

    fireEvent.click(await screen.findByRole('button', { name: 'Finish Oxygen' }));
    expect(postMessage).toHaveBeenCalledWith(
      `baci-ekaette-oxygen-completed:${JSON.stringify({
        orderId,
        orderNumber: 'ORD-888',
      })}`,
      origin
    );
  });
});
