import { afterEach, expect, it, vi } from 'vitest';
import {
  buildCheckoutOrderRequest,
  type CheckoutOrderRequestInput,
} from './build-checkout-order-request';

const input: CheckoutOrderRequestInput = {
  merchantId: 'merchant-1',
  items: [],
  paymentMethod: 'card',
  acceptsMarketing: false,
  customer: {
    name: 'Ada Okon',
    email: 'ada@example.test',
    phone: '+2348031234567',
  },
  money: {
    subtotal: 1000,
    shipping: 100,
    tax: 75,
    giftWrapping: 50,
    discountAmount: 25,
    discountCode: 'SAVE',
    useWalletCredit: true,
    walletAmount: 300,
  },
  delivery: {
    method: 'door',
    airportType: 'delivery',
    quoteMatchesMethod: true,
    selectedQuoteId: 'quote-1',
    merchantRateId: null,
    provider: 'GIGL',
    address: {
      address: '1 Test Road',
      city: 'Ikeja',
      state: 'Lagos',
      phone: '+2348031234567',
      countryCode: 'NG',
      country: 'Nigeria',
    },
  },
};
it('sends the full parity total including tax, gift wrapping and discount before wallet credit', () => {
  expect(buildCheckoutOrderRequest(input)).toMatchObject({
    expected_total: 1200,
    client_total: 1200,
    tax_amount: 75,
    gift_wrapping_fee: 50,
    discount_code: 'SAVE',
    wallet_amount: 300,
    use_wallet_credit: true,
    accepts_marketing: false,
    selected_quote_id: 'quote-1',
  });
});
it('sends merchant rate identity without a synthetic carrier quote', () => {
  expect(
    buildCheckoutOrderRequest({
      ...input,
      delivery: {
        ...input.delivery,
        selectedQuoteId: 'mrate_rate-1',
        merchantRateId: 'rate-1',
        provider: null,
      },
    })
  ).toMatchObject({
    shipping_rate_id: 'rate-1',
    shipping_provider: null,
    selected_quote_id: null,
  });
});
it('forwards airport quotes only when they match the current delivery method', () => {
  const airport = { ...input.delivery, method: 'airport' as const };
  expect(
    buildCheckoutOrderRequest({ ...input, delivery: airport })
  ).toMatchObject({ selected_quote_id: 'quote-1' });
  expect(
    buildCheckoutOrderRequest({
      ...input,
      delivery: { ...airport, quoteMatchesMethod: false },
    })
  ).toMatchObject({ selected_quote_id: null, airport_type: 'delivery' });
});
it('attaches the shared cart binding for bound checkouts', () => {
  const sharedCart = {
    cart_id: '223e4567-e89b-12d3-a456-426614174000',
    cart_version: 3,
    checkout_generation: 1,
    checkout_session_id: '323e4567-e89b-12d3-a456-426614174000',
  };
  expect(buildCheckoutOrderRequest({ ...input, sharedCart })).toMatchObject({
    shared_cart: sharedCart,
  });
});
it('omits shared_cart for legacy checkouts', () => {
  expect(buildCheckoutOrderRequest(input)).not.toHaveProperty('shared_cart');
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  localStorage.clear();
});
it('reads current consent and SDK references when building the actual checkout request', () => {
  vi.spyOn(document, 'cookie', 'get').mockReturnValue(
    'unrelated_promotion=20%off; __oppref=click-now; __obref=browser-now'
  );
  localStorage.setItem(
    'baci-cookie-consent',
    JSON.stringify({
      necessary: true,
      analytics: true,
      marketing: true,
      functional: true,
    })
  );
  expect(buildCheckoutOrderRequest(input)).toMatchObject({
    ad_tracking: {
      chatgptConsent: true,
      oppref: 'click-now',
      obref: 'browser-now',
    },
  });
  localStorage.setItem(
    'baci-cookie-consent',
    JSON.stringify({
      necessary: true,
      analytics: false,
      marketing: false,
      functional: false,
    })
  );
  const denied = buildCheckoutOrderRequest(input);
  expect(denied).toMatchObject({ ad_tracking: { chatgptConsent: false } });
  expect(denied).not.toHaveProperty('ad_tracking.oppref');
  expect(denied).not.toHaveProperty('ad_tracking.obref');
});

it('includes trimmed billing_company_name only for invoice orders', () => {
  const invoicePayload = buildCheckoutOrderRequest({
    ...input,
    paymentMethod: 'invoice',
    billingCompanyName: '  Access Bank Plc  ',
  });
  expect(invoicePayload).toMatchObject({
    payment_method: 'invoice',
    billing_company_name: 'Access Bank Plc',
  });

  const blankInvoicePayload = buildCheckoutOrderRequest({
    ...input,
    paymentMethod: 'invoice',
    billingCompanyName: '   ',
  });
  expect(blankInvoicePayload).not.toHaveProperty('billing_company_name');

  const cardPayload = buildCheckoutOrderRequest({
    ...input,
    paymentMethod: 'paystack',
    billingCompanyName: 'Access Bank Plc',
    invoiceDueDays: 3,
  });
  expect(cardPayload).not.toHaveProperty('billing_company_name');
  expect(cardPayload).not.toHaveProperty('invoice_due_days');

  const invoiceWithDueDaysPayload = buildCheckoutOrderRequest({
    ...input,
    paymentMethod: 'invoice',
    invoiceDueDays: 3,
  });
  expect(invoiceWithDueDaysPayload).toMatchObject({
    payment_method: 'invoice',
    invoice_due_days: 3,
  });
});

it('propagates persisted PostHog distinct_id in ad_tracking for checkout funnel stitching', () => {
  vi.stubEnv('NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN', 'phc_ogabassey_test');
  localStorage.setItem(
    'ph_phc_ogabassey_test_posthog',
    JSON.stringify({ distinct_id: 'ph-web-checkout-anon-9' })
  );

  expect(buildCheckoutOrderRequest(input)).toMatchObject({
    ad_tracking: {
      posthog_distinct_id: 'ph-web-checkout-anon-9',
    },
  });
});
