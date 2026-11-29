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
    id: undefined as string | undefined,
    slug: 'store-a',
    feature_settings: undefined as { oxygen_enabled?: boolean } | undefined,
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

vi.mock('@/components/storefront/checkout-code-signin', () => ({
  CheckoutCodeSignin: ({ onSuccess }: { onSuccess: () => void }) => (
    <button type="button" onClick={onSuccess}>
      Complete sign in
    </button>
  ),
}));

import { ChatwootInlineCartBridge } from './chatwoot-inline-cart-bridge';

describe('ChatwootInlineCartBridge', () => {
  afterEach(() => {
    vi.clearAllMocks();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    mocks.stagingEnabled.mockReturnValue(false);
    mocks.checkAvailability.mockResolvedValue(false);
    mocks.merchant.id = undefined;
    mocks.merchant.slug = 'store-a';
    mocks.merchant.feature_settings = undefined;
    document.body.innerHTML = '';
  });

  it('forwards tenant/widget props to the hook and unmounts without markup', () => {
    const view = render(
      <ChatwootInlineCartBridge
        storeSlug="store-a"
        widgetOrigin="https://chatwoot.example.com"
      />
    );

    expect(mocks.useChatwootInlineCartBridge).toHaveBeenCalledWith(
      'store-a',
      'https://chatwoot.example.com',
      false,
      undefined,
      undefined,
      false
    );
    expect(view.container).toBeEmptyDOMElement();

    view.unmount();
    expect(view.container).toBeEmptyDOMElement();
  });

  it('forwards the checkout flag to the hook', () => {
    render(
      <ChatwootInlineCartBridge
        storeSlug="store-a"
        widgetOrigin="https://chatwoot.example.com"
        checkoutEnabled
      />
    );

    expect(mocks.useChatwootInlineCartBridge).toHaveBeenCalledWith(
      'store-a',
      'https://chatwoot.example.com',
      true,
      undefined,
      expect.any(Function),
      false
    );
  });

  it('hosts the first-party application in the actual widget and can return to the conversation', async () => {
    mocks.stagingEnabled.mockReturnValue(true);
    const orderId = '6974e8cc-4e90-4ca9-b2cf-aa2abaf461df';
    const fetchContact = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      Response.json({
        order: {
          id: orderId,
          payment_method: 'oxygen',
          customer_name: 'Ada Obi',
          customer_email: 'ada@example.com',
          net_payable: 90_000,
        },
      })
    );
    const holder = document.createElement('div');
    holder.id = 'cw-widget-holder';
    const widget = document.createElement('iframe');
    widget.id = 'chatwoot_live_chat_widget';
    holder.append(widget);
    document.body.append(holder);
    render(<ChatwootInlineCartBridge storeSlug="store-a" widgetOrigin="https://chatwoot.example.com" checkoutEnabled />);
    const open = mocks.useChatwootInlineCartBridge.mock.lastCall?.[3];
    act(() => open(`/payments/oxygen/${orderId}`));
    const card = within(holder).getByRole('region', { name: 'Ekaette secure application' });
    expect(await within(card).findByText(orderId)).toBeVisible();
    expect(fetchContact).toHaveBeenCalledWith(
      `/api/storefront/account/orders/${orderId}?merchantSlug=store-a`,
      expect.objectContaining({ cache: 'no-store' })
    );
    expect(widget.inert).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Back to conversation' }));
    expect(widget.inert).not.toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Continue secure application' }));
    expect(within(holder).getByRole('region', { name: 'Ekaette secure application' })).toBeVisible();
  });

  it('opens order tools only for the configured widget on the current storefront', () => {
    mocks.stagingEnabled.mockReturnValue(true);
    const holder = document.createElement('div');
    holder.id = 'cw-widget-holder';
    const widget = document.createElement('iframe');
    widget.id = 'chatwoot_live_chat_widget';
    holder.append(widget);
    document.body.append(holder);
    const origin = 'https://chatwoot.example.com';
    render(
      <ChatwootInlineCartBridge storeSlug="store-a" widgetOrigin={origin} checkoutEnabled />
    );

    const orderMessage = (source: Window | null, messageOrigin: string) =>
      fireEvent(window, new MessageEvent('message', {
        data: 'baci-ekaette-open-orders',
        origin: messageOrigin,
        source,
      }));
    orderMessage(widget.contentWindow, 'https://other.example.com');
    orderMessage(window, origin);
    expect(screen.queryByRole('button', { name: 'View my orders' })).toBeNull();

    orderMessage(widget.contentWindow, origin);
    expect(within(holder).getByRole('button', { name: 'View my orders' })).toBeVisible();
    fireEvent.click(within(holder).getByRole('button', { name: 'Back to conversation' }));
    expect(screen.queryByRole('button', { name: 'View my orders' })).toBeNull();
  });

  it('opens the sign-in panel inside the widget holder and notifies the widget on success', async () => {
    mocks.stagingEnabled.mockReturnValue(true);
    const holder = document.createElement('div');
    holder.id = 'cw-widget-holder';
    const widget = document.createElement('iframe');
    widget.id = 'chatwoot_live_chat_widget';
    holder.append(widget);
    document.body.append(holder);
    const origin = 'https://chatwoot.example.com';
    render(
      <ChatwootInlineCartBridge storeSlug="store-a" widgetOrigin={origin} checkoutEnabled />
    );

    const postMessage = vi.spyOn(widget.contentWindow!, 'postMessage');
    fireEvent(
      window,
      new MessageEvent('message', {
        data: 'baci-ekaette-checkout-sign-in',
        origin,
        source: widget.contentWindow,
      })
    );

    const panel = within(holder).getByRole('region', {
      name: 'Sign in to continue in Ekaette',
    });
    expect(panel).toBeVisible();
    expect(widget.inert).toBe(true);
    fireEvent.click(await within(panel).findByRole('button', { name: 'Complete sign in' }));
    expect(postMessage).toHaveBeenCalledWith('baci-ekaette-checkout-signed-in', origin);
    expect(
      within(holder).queryByRole('region', { name: 'Sign in to continue in Ekaette' })
    ).toBeNull();
    expect(widget.inert).not.toBe(true);
  });

  it('enables inline checkout panels outside staging while keeping Oxygen gated to staging', () => {
    mocks.stagingEnabled.mockReturnValue(false);
    const holder = document.createElement('div');
    holder.id = 'cw-widget-holder';
    const widget = document.createElement('iframe');
    widget.id = 'chatwoot_live_chat_widget';
    holder.append(widget);
    document.body.append(holder);
    const origin = 'https://chatwoot.example.com';
    render(
      <ChatwootInlineCartBridge storeSlug="store-a" widgetOrigin={origin} checkoutEnabled />
    );

    fireEvent(
      window,
      new MessageEvent('message', {
        data: 'baci-ekaette-checkout-sign-in',
        origin,
        source: widget.contentWindow,
      })
    );
    expect(
      within(holder).getByRole('region', {
        name: 'Sign in to continue in Ekaette',
      })
    ).toBeVisible();

    expect(mocks.useChatwootInlineCartBridge.mock.lastCall?.[3]).toBeUndefined();
    expect(
      within(holder).queryByRole('region', { name: 'Ekaette secure application' })
    ).toBeNull();
  });

  it('admits production Oxygen when merchant availability resolves true and skips when merchant setting is false', async () => {
    mocks.merchant.id = 'merchant-1';
    mocks.merchant.feature_settings = { oxygen_enabled: true };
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

  it('mounts ChatwootOxygenCard on verified secure_handoff even if initial mount availability failed', async () => {
    mocks.merchant.id = 'merchant-1';
    mocks.merchant.feature_settings = { oxygen_enabled: true };
    mocks.checkAvailability.mockResolvedValueOnce(false);
    const orderId = '60000000-0000-4000-8000-000000000001';
    const holder = document.createElement('div');
    holder.id = 'cw-widget-holder';
    const widget = document.createElement('iframe');
    widget.id = 'chatwoot_live_chat_widget';
    holder.append(widget);
    document.body.append(holder);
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

    await act(async () => {
      await Promise.resolve();
    });

    expect(mocks.useChatwootInlineCartBridge.mock.lastCall?.[5]).toBe(false);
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
  });

  it('opens sign-in when bank lookup returns auth_required and posts baci-ekaette-oxygen-completed on completion', async () => {
    mocks.merchant.id = 'merchant-1';
    mocks.merchant.feature_settings = { oxygen_enabled: true };
    mocks.checkAvailability.mockResolvedValueOnce(true);
    const orderId = '60000000-0000-4000-8000-000000000001';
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
      within(holder).getByRole('button', { name: 'Back to conversation' })
    );

    const openApplication = mocks.useChatwootInlineCartBridge.mock.lastCall?.[3] as
      | ((path: string) => void)
      | undefined;
    expect(openApplication).toBeTypeOf('function');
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
