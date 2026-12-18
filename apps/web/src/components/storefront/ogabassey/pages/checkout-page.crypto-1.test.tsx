import {
  continueToPaymentAfterPickupCheck,
  expect,
  fireEvent,
  it,
  mockCaptureCheckoutFunnelEventOnce,
  renderCheckoutWithStoreRates,
  screen,
  useCart,
  useMerchantSafe,
  usePersistedForm,
  useRouter,
  vi,
  waitFor,
} from './checkout-page-test-support';

it('traverses the Juicyway funnel from selector init to confirmed completion', async () => {
  const routerPush = vi.fn();
  vi.mocked(useRouter).mockReturnValue({
    push: routerPush,
    back: vi.fn(),
    replace: vi.fn(),
  } as unknown as ReturnType<typeof useRouter>);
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
  vi.mocked(useMerchantSafe).mockReturnValue({
    merchant: {
      id: 'merchant-1',
      slug: 'ogabassey',
      business_name: 'Test Store',
      vat_registration_status: 'registered',
      vat_rate: 7.5,
      country: 'NG',
      feature_settings: { juicyway_enabled: true },
    },
    basePath: '/ogabassey',
  } as unknown as ReturnType<typeof useMerchantSafe>);
  vi.mocked(usePersistedForm).mockReturnValue({
    values: {
      firstName: 'Ada',
      lastName: 'Buyer',
      customerEmail: 'ada@example.com',
      customerPhone: '+2348123456789',
      newAddressStreet: '2 Olaide Tomori Street',
      newAddressState: 'Lagos',
      newAddressCity: 'Ikeja',
      currentStep: 'delivery',
      completedSteps: { contact: true, delivery: false },
    },
    setValue: vi.fn(),
    setValues: vi.fn(),
    clear: vi.fn(),
  } as unknown as ReturnType<typeof usePersistedForm>);
  const fetchMock = vi
    .spyOn(globalThis, 'fetch')
    .mockImplementation(async (input) => {
      const url = String(input);
      if (url === '/api/orders') {
        return {
          ok: true,
          json: async () => ({
            amountDueToGateway: 5375,
            order: {
              id: 'order-juicy-1',
              order_number: 'ORD-JUICY-1',
              tracking_token: 'track-juicy-1',
            },
            wallet: null,
          }),
          text: async () => '',
        } as Response;
      }
      if (url === '/api/payments/initialize') {
        return {
          ok: true,
          json: async () => ({
            success: true,
            reference: 'juicy-ref-1',
            session_id: 'sess-1',
            crypto_payment: {
              // Must satisfy the TRX base58 address check in the
              // initialization response schema or init rejects.
              address: 'T7WHdR7vj4i3L4575w8V5hV8tKf9w2Q3xY',
              chain: 'TRX',
              currency: 'USDT',
              amount: 5375,
              crypto_amount: '1.5',
              confirmation_time: '10 minutes',
              payment_id: 'pay-1',
            },
          }),
          text: async () => '',
        } as Response;
      }
      if (url.startsWith('/api/payments/status')) {
        return {
          ok: true,
          json: async () => ({ is_confirmed: true }),
          text: async () => '',
        } as Response;
      }
      return {
        ok: true,
        json: async () => ({ states: ['Lagos'], locations: [] }),
        text: async () => '',
      } as Response;
    });

  try {
    renderCheckoutWithStoreRates();
    fireEvent.click(screen.getByRole('button', { name: /delivery method/i }));
    fireEvent.click(screen.getByRole('button', { name: /store pickup/i }));
    await continueToPaymentAfterPickupCheck();
    const juicywayRadio = (
      await screen.findAllByRole('radio', { name: /pay with crypto/i })
    ).find((radio) => radio.getAttribute('value') === 'juicyway');
    expect(juicywayRadio).toBeDefined();
    fireEvent.click(juicywayRadio as HTMLInputElement);
    const placeOrderButton = screen
      .getAllByRole('button', { name: /place order/i })
      .find((button) => !button.hasAttribute('disabled'));
    fireEvent.click(placeOrderButton as HTMLButtonElement);

    // The selector opens without any funnel event: initialization has not
    // run yet. The Juicyway start travels through the Once helper (not the
    // raw client event), so filter that mock here.
    const juicywayPaymentStartedCalls = () =>
      mockCaptureCheckoutFunnelEventOnce.mock.calls.filter(
        ([event]) => event === 'payment_started'
      );
    const continueButton = await screen.findByRole(
      'button',
      {
        name: /continue with USDT on TRX/i,
      },
      { timeout: 10_000 }
    );
    expect(juicywayPaymentStartedCalls()).toHaveLength(0);

    // Successful address initialization records the start.
    fireEvent.click(continueButton);
    await waitFor(() => {
      expect(juicywayPaymentStartedCalls()).toHaveLength(1);
    });
    expect(juicywayPaymentStartedCalls()[0]?.[1]).toBe(
      'order-juicy-1:juicy-ref-1'
    );
    expect(juicywayPaymentStartedCalls()[0]?.[2]).toEqual(
      expect.objectContaining({
        payment_method: 'juicyway',
        total: 5375,
      })
    );

    // Server-confirmed verification records the completion, then routes.
    fireEvent.click(
      await screen.findByRole('button', { name: /i've sent the payment/i })
    );
    await waitFor(() => {
      expect(mockCaptureCheckoutFunnelEventOnce).toHaveBeenCalledWith(
        'payment_completed',
        'order-juicy-1',
        expect.objectContaining({
          payment_method: 'juicyway',
          payment_status: 'paid',
          reference: 'juicy-ref-1',
          total: 5375,
        })
      );
    });
    expect(routerPush).toHaveBeenCalledWith(
      expect.stringContaining(
        '/order-success?type=crypto&orderId=order-juicy-1&reference=juicy-ref-1'
      )
    );
  } finally {
    fetchMock.mockRestore();
  }
}, 30_000);
