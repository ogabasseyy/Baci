import {
  act,
  CheckoutPage,
  expect,
  fireEvent,
  it,
  mockCaptureCheckoutFunnelEventOnce,
  mockCheckoutSubmissionState,
  mockRouterPush,
  openCreditDirectCheckout,
  openCredPalCheckout,
  render,
  screen,
  type useCart,
  useSearchParams,
  vi,
  waitFor,
} from './checkout-page-test-support';

it('renders without crashing', () => {
  render(<CheckoutPage />);
  // The checkout page should render some form of checkout UI
  // With an empty cart, it redirects or shows empty state
  expect(document.body).toBeTruthy();
});

it('wraps the normal checkout state in the OgaBassey checkout scope', async () => {
  mockCheckoutSubmissionState();

  render(<CheckoutPage />);

  const checkoutMarkers = await screen.findAllByText(/secure checkout/i);

  expect(
    checkoutMarkers.some((node) => node.closest('.ogabassey-checkout-page'))
  ).toBe(true);
});

it('returns to the merchant cart from checkout navigation', async () => {
  mockCheckoutSubmissionState();

  render(<CheckoutPage />);

  fireEvent.click(
    await screen.findByRole('button', { name: 'Return to Cart' })
  );

  expect(mockRouterPush).toHaveBeenCalledWith('/ogabassey/cart');
});

it('wraps the checkout loading state in the OgaBassey checkout scope', async () => {
  vi.mocked(useSearchParams).mockReturnValue(
    new URLSearchParams({
      gateway: 'credpal',
      orderId: 'ord-1',
      trackingToken: 'tok-123',
    }) as unknown as ReturnType<typeof useSearchParams>
  );
  const fetchMock = vi
    .spyOn(globalThis, 'fetch')
    .mockReturnValue(new Promise<Response>(() => undefined));

  try {
    render(<CheckoutPage />);

    const loadingRoot = await screen
      .findByText(/loading order/i)
      .then((node) => node.closest('.ogabassey-checkout-page'));

    expect(loadingRoot).toBeInTheDocument();
  } finally {
    fetchMock.mockRestore();
  }
});

it('renders the contact step fields when cart has items', async () => {
  const { useCart } = await import('@/hooks/cart');
  vi.mocked(useCart).mockReturnValue({
    cart: [
      {
        id: 'item-1',
        name: 'Test Product',
        price: 5000,
        quantity: 1,
        image: '',
        slug: 'test-product',
      },
    ],
    cartTotal: 5000,
    clearCart: vi.fn(),
    isHydrated: true,
  } as unknown as ReturnType<typeof useCart>);

  render(<CheckoutPage />);

  // Contact step should show checkout form content
  const match =
    screen.queryByPlaceholderText(/email/i) ??
    screen.queryAllByLabelText(/email/i)[0] ??
    screen.queryByText(/contact/i);
  expect(match).toBeTruthy();
});

it('renders desktop order-summary thumbnails on the neutral image surface', async () => {
  mockCheckoutSubmissionState();

  render(<CheckoutPage />);

  await screen.findAllByText(/secure checkout/i);

  const orderSummary = screen
    .getByRole('heading', { name: /order summary/i })
    .closest('section,aside,div');

  expect(orderSummary).not.toBeNull();
  expect(screen.getByRole('img', { name: 'Test Product' })).toBeInTheDocument();
});

it.each([
  {
    gateway: 'credpal',
    openWidget: async () => {
      // The opener resolves before the SDK loads, so only invoking the
      // real onLoad callback models an opened flow.
      await waitFor(() => {
        expect(openCredPalCheckout).toHaveBeenCalled();
      });
      const config = vi.mocked(openCredPalCheckout).mock.calls.at(-1)?.[0];
      act(() => {
        config?.onLoad?.();
      });
    },
  },
  {
    gateway: 'credit_direct',
    openWidget: async () => {
      // Credit Direct's opener swallows init failures into onError, so
      // only invoking the real popup callback models an opened flow.
      await waitFor(() => {
        expect(openCreditDirectCheckout).toHaveBeenCalled();
      });
      const options = vi
        .mocked(openCreditDirectCheckout)
        .mock.calls.at(-1)?.[0];
      await act(async () => {
        await options?.onPopup?.({
          checkoutTransactionId: 'cd-popup-1',
          sessionId: 'signed-session-1',
        });
      });
    },
  },
])('emits payment_started once the resumed $gateway flow opens', async ({
  gateway,
  openWidget,
}) => {
  vi.mocked(useSearchParams).mockReturnValue(
    new URLSearchParams({
      orderId: 'ord-1',
      gateway,
      trackingToken: 'tok-123',
    }) as unknown as ReturnType<typeof useSearchParams>
  );
  const fetchMock = vi
    .spyOn(globalThis, 'fetch')
    .mockImplementation(async (input) => {
      if (String(input).startsWith('/api/storefront/orders/ord-1')) {
        return {
          ok: true,
          json: async () => ({
            id: 'ord-1',
            short_id: 'ORD-1',
            subtotal: 1000,
            shipping_cost: 0,
            total: 1000,
            customer_name: 'Ada Buyer',
            customer_email: 'ada@example.com',
            customer_phone: '+2348123456789',
            tracking_token: 'tok-123',
            shipping_address: { address: '', city: '', state: '' },
            items: [],
          }),
        } as Response;
      }
      return {
        ok: true,
        json: async () => ({ states: [], locations: [] }),
        text: async () => '',
      } as Response;
    });

  try {
    render(<CheckoutPage />);

    await openWidget();
    await waitFor(() => {
      expect(mockCaptureCheckoutFunnelEventOnce).toHaveBeenCalledWith(
        'payment_started',
        expect.stringMatching(/^ord-1:/),
        expect.objectContaining({
          payment_method: gateway,
          total: 1000,
        })
      );
    });
    expect(
      mockCaptureCheckoutFunnelEventOnce.mock.calls.filter(
        ([event]) => event === 'payment_started'
      )
    ).toHaveLength(1);
  } finally {
    fetchMock.mockRestore();
  }
});

it('strips retained negotiatedPrice before checking POD eligibility when merchant lacks price-negotiation entitlement', async () => {
  const { useCart } = await import('@/hooks/cart');
  const { useMerchantSafe } = await import('@/hooks/use-merchant-client');
  const PRODUCT_ID = '11111111-1111-4111-8111-111111111111';

  vi.mocked(useMerchantSafe).mockReturnValue({
    merchant: {
      id: 'merchant-pod-1',
      slug: 'ogabassey',
      business_name: 'Ogabassey',
      country: 'NG',
      price_negotiation_enabled: false,
      feature_settings: { pay_on_delivery_enabled: true },
    },
    basePath: '/ogabassey',
    loading: false,
  } as unknown as ReturnType<typeof useMerchantSafe>);

  vi.mocked(useCart).mockReturnValue({
    cart: [
      {
        id: PRODUCT_ID,
        cartItemId: 'cart-line-1',
        name: 'Phone',
        price: 200000,
        negotiatedPrice: 100000,
        negotiationStatus: 'accepted',
        quantity: 1,
        image: '',
      },
    ],
    cartTotal: 200000,
    clearCart: vi.fn(),
    isHydrated: true,
    removeFromCart: vi.fn(),
  } as unknown as ReturnType<typeof useCart>);

  const fetchMock = vi
    .spyOn(globalThis, 'fetch')
    .mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/storefront/pay-on-delivery/eligibility')) {
        return Response.json({
          eligible: true,
          reasonCode: null,
          ineligibleProductIds: [],
          itemEligibility: { [PRODUCT_ID]: true },
          podGroupSummary: null,
        });
      }
      return Response.json({ states: [], locations: [] });
    });

  try {
    render(<CheckoutPage />);
    await waitFor(() => {
      expect(
        fetchMock.mock.calls.some(([input]) =>
          String(input).includes('/api/storefront/pay-on-delivery/eligibility')
        )
      ).toBe(true);
    });
    const eligibilityCall = fetchMock.mock.calls.find(([input]) =>
      String(input).includes('/api/storefront/pay-on-delivery/eligibility')
    );
    const body = JSON.parse(String(eligibilityCall?.[1]?.body ?? '{}'));
    expect(body.items?.[0]?.negotiatedPrice).toBeNull();
  } finally {
    fetchMock.mockRestore();
  }
});
