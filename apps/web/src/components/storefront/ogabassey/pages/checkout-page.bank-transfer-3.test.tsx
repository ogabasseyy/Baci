import {
  act,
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

it('confirms DVA transfers only after the server detects payment', async () => {
  const completedEvents: unknown[][] = [];
  mockCaptureCheckoutFunnelEventOnce.mockImplementation(
    (...args: unknown[]) => {
      if (args[0] === 'payment_completed') completedEvents.push(args);
    }
  );
  const routerPush = vi.fn();
  vi.mocked(useRouter).mockReturnValue({
    push: routerPush,
    back: vi.fn(),
    replace: vi.fn(),
  } as unknown as ReturnType<typeof useRouter>);
  const merchant = {
    id: 'merchant-1',
    slug: 'ogabassey',
    business_name: 'Test Store',
    country: 'NG',
    vat_registration_status: 'registered',
    vat_rate: 7.5,
    paystack_subaccount_code: 'ACCT_test123',
    feature_settings: {
      bank_transfer_enabled: true,
      wallet_paystack_dva_enabled: true,
    },
  };
  const paymentForm = {
    values: {
      firstName: 'Ada',
      lastName: 'Buyer',
      customerEmail: 'ada@example.com',
      customerPhone: '+2348123456789',
      newAddressStreet: '2 Olaide Tomori Street',
      newAddressState: 'Lagos',
      newAddressCity: 'Ikeja',
      currentStep: 'payment',
      completedSteps: { contact: true, delivery: true },
    },
    setValue: vi.fn(),
    setValues: vi.fn(),
    clear: vi.fn(),
  } as unknown as ReturnType<typeof usePersistedForm>;
  let transferDetected = false;
  const fetchMock = vi
    .spyOn(globalThis, 'fetch')
    .mockImplementation(async (input) => {
      const url = String(input);
      if (url.startsWith('/api/storefront/orders/track-order')) {
        // Authoritative settlement state: the webhook marks the ORDER
        // paid after matching the transfer to the dedicated account. The
        // BAC-* DVA reference is never a Paystack transaction.
        expect(url).toContain('token=track-1');
        expect(url).toContain('merchant_slug=ogabassey');
        return {
          ok: true,
          json: async () => ({
            order: {
              id: 'order-dva',
              order_number: 'ORD-DVA',
              payment_status: transferDetected ? 'paid' : 'pending',
              total: 5000,
            },
          }),
        } as Response;
      }
      if (url === '/api/payments/initialize') {
        return {
          ok: true,
          json: async () => ({
            success: true,
            dva: {
              account_number: '1234567890',
              account_name: 'Test',
              bank_name: 'Test Bank',
            },
            reference: 'dva-ref-1',
          }),
        } as Response;
      }
      if (url === '/api/orders') {
        return {
          ok: true,
          json: async () => ({
            amountDueToGateway: 5000,
            order: {
              id: 'order-dva',
              order_number: 'ORD-DVA',
              total: 5000,
              payment_status: 'pending',
              tracking_token: 'track-1',
            },
            wallet: null,
          }),
        } as Response;
      }
      return {
        ok: true,
        json: async () => ({ states: [], locations: [] }),
      } as Response;
    });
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
    merchant,
    basePath: '/ogabassey',
  } as unknown as ReturnType<typeof useMerchantSafe>);
  vi.mocked(usePersistedForm).mockReturnValue(paymentForm);

  renderCheckoutWithStoreRates();
  fireEvent.click(screen.getByRole('button', { name: /delivery method/i }));
  fireEvent.click(screen.getByRole('button', { name: /store pickup/i }));
  await continueToPaymentAfterPickupCheck();
  const paymentRadio = screen
    .getAllByRole('radio', { name: /bank transfer/i })
    .find((radio) => radio.getAttribute('value') === 'bank_transfer');
  expect(paymentRadio).toBeDefined();
  fireEvent.click(paymentRadio as HTMLInputElement);
  await act(async () => {
    fireEvent.click(
      screen
        .getAllByRole('button', { name: /place order/i })
        .find((button) => !button.hasAttribute('disabled')) as HTMLButtonElement
    );
  });
  await waitFor(() => {
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/payments/initialize',
      expect.objectContaining({ method: 'POST' })
    );
  });
  // Finish loading the real modal before waiting for Suspense to reveal it.
  await act(async () => {
    await import('./checkout/components/DvaModal');
  });
  const confirmButton = await screen.findByRole(
    'button',
    { name: /confirm transfer sent/i },
    { timeout: 3000 }
  );

  // Still pending: no completion, no navigation — the modal stays open.
  fireEvent.click(confirmButton);
  expect(
    screen.getByRole('button', { name: /verifying transfer/i })
  ).toBeDisabled();
  await waitFor(() => {
    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining('/api/storefront/orders/track-order')
    );
  });
  const retryButton = await screen.findByRole('button', {
    name: /confirm transfer sent/i,
  });
  expect(retryButton).toBeEnabled();
  expect(completedEvents).toHaveLength(0);
  expect(routerPush).not.toHaveBeenCalled();

  // Detected: completion recorded against the created order, then success.
  transferDetected = true;
  fireEvent.click(retryButton);
  await waitFor(() => {
    expect(completedEvents).toHaveLength(1);
  });
  expect(completedEvents[0]?.[1]).toBe('order-dva');
  expect(completedEvents[0]?.[2]).toEqual(
    expect.objectContaining({
      payment_method: 'bank_transfer',
      payment_status: 'paid',
      reference: 'dva-ref-1',
    })
  );
  await waitFor(() => {
    expect(routerPush).toHaveBeenCalledWith(
      expect.stringContaining('/order-success?')
    );
  });
  fetchMock.mockRestore();
});
