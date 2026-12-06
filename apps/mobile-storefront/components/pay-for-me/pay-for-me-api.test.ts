import {
  fetchMobilePayForMeRequest,
  initializeMobilePayForMePayment,
  type MobilePayForMeRequest,
  resolveMobilePayForMeOptions,
} from './pay-for-me-api';

function makeRequest(
  overrides: Partial<MobilePayForMeRequest> = {}
): MobilePayForMeRequest {
  return {
    token: 'pfm_0123456789abcdef0123456789abcdef',
    order_number: 'ORD-202',
    requester_display_name: 'Ada O.',
    payer_name: 'Tunde',
    note: 'Please help pay!',
    currency: 'NGN',
    subtotal: 150000,
    shipping_fee: 5000,
    tax_amount: 0,
    discount_amount: 0,
    total: 155000,
    amount_paid: 0,
    outstanding_balance: 155000,
    retained_shipping_kobo: 0,
    payment_status: 'unpaid',
    order_status: 'pending',
    is_paid: false,
    is_cancelled: false,
    is_expired: false,
    expires_at: '2026-12-20T00:00:00.000Z',
    oxygen_claimed: false,
    oxygen_claimed_by_me: false,
    has_gateway_attempt: false,
    has_local_credit: false,
    virtual_account: null,
    items: [
      {
        id: 'line-1',
        name: 'Samsung S24',
        quantity: 1,
        price: 150000,
        image_url: null,
        variant_name: null,
      },
    ],
    merchant: {
      slug: 'ogabassey',
      business_name: 'Ogabassey',
      logo_url: null,
      country: 'NG',
    },
    capabilities: {
      paystack_enabled: true,
      paystack_subaccount_configured: true,
      wallet_paystack_dva_enabled: true,
      korapay_enabled: true,
      juicyway_enabled: true,
      credit_direct_enabled: true,
      credit_direct_min_amount: 30000,
      credit_direct_max_amount: 1000000,
      oxygen_enabled: true,
      oxygen_available: true,
    },
    ...overrides,
  };
}

describe('pay-for-me-api', () => {
  const originalFetch = global.fetch;

  afterEach(() => {
    global.fetch = originalFetch;
    jest.clearAllMocks();
  });

  it('resolves Pay in Full and Credit Direct + Oxygen installments without Klump', () => {
    const options = resolveMobilePayForMeOptions(makeRequest());
    expect(options.fullMethods).toEqual([
      'paystack',
      'bank_transfer',
      'korapay',
      'juicyway',
    ]);
    expect(options.installmentMethods).toEqual(['oxygen', 'credit_direct']);
    expect(options.oxygenBlockedReason).toBeNull();
  });

  it('blocks full and Credit Direct methods when Oxygen is already claimed by another payer', () => {
    const options = resolveMobilePayForMeOptions(
      makeRequest({ oxygen_claimed: true, oxygen_claimed_by_me: false })
    );
    expect(options.fullMethods).toEqual([]);
    expect(options.installmentMethods).toEqual([]);
    expect(options.oxygenBlockedReason).toMatch(/Another payer/i);
  });

  it('fetches request and returns null on 404', async () => {
    global.fetch = jest
      .fn()
      .mockResolvedValueOnce({ status: 404, ok: false })
      .mockResolvedValueOnce({
        status: 200,
        ok: true,
        json: async () => makeRequest(),
      }) as unknown as typeof fetch;

    expect(await fetchMobilePayForMeRequest('pfm_missing')).toBeNull();
    const loaded = await fetchMobilePayForMeRequest(
      'pfm_0123456789abcdef0123456789abcdef'
    );
    expect(loaded?.order_number).toBe('ORD-202');
  });

  it('initializes Bank Transfer DVA via initialize endpoint', async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        dva: {
          bank_name: 'Wema Bank',
          account_number: '0011223344',
          account_name: 'Ogabassey',
        },
      }),
    }) as unknown as typeof fetch;

    const result = await initializeMobilePayForMePayment({
      token: 'pfm_0123456789abcdef0123456789abcdef',
      merchantSlug: 'ogabassey',
      payerName: 'Tunde',
      payerEmail: 'tunde@example.com',
      payerPhone: '08012345678',
      method: 'bank_transfer',
    });

    expect(result.dva?.account_number).toBe('0011223344');
  });
});
