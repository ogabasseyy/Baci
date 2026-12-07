// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PayForMeRequestPayload } from '@/lib/payments/pay-for-me-request';

const mockLoadCreditDirectScript = vi.fn();
const mockIsOxygenStaging = vi.fn(() => false);
const mockFetchWithCsrf = vi.fn();

vi.mock('@/lib/api-client', () => ({
  fetchWithCsrf: (...args: unknown[]) => mockFetchWithCsrf(...args),
}));

vi.mock('@/lib/credit-direct-client', () => ({
  loadCreditDirectScript: () => mockLoadCreditDirectScript(),
}));

vi.mock('@/config/oxygen-storefront-staging', () => ({
  isOxygenStorefrontStagingEnabled: () => mockIsOxygenStaging(),
}));

import {
  openPayForMeCreditDirectPopup,
  resolvePayForMeOptions,
} from './pay-for-me-options';

function makePayload(
  overrides: Partial<PayForMeRequestPayload> = {}
): PayForMeRequestPayload {
  return {
    token: 'pfm_0123456789abcdef0123456789abcdef',
    order_id: 'order-5001',
    order_number: 'ORD-5001',
    requester_display_name: 'Ada O.',
    payer_name: 'Tunde',
    note: 'Thanks so much!',
    currency: 'NGN',
    subtotal: 120000,
    shipping_fee: 5000,
    tax_amount: 0,
    discount_amount: 0,
    gift_wrapping_fee: 0,
    total: 125000,
    amount_paid: 0,
    outstanding_balance: 125000,
    retained_shipping_kobo: 0,
    payment_status: 'unpaid',
    shipping_status: 'pending',
    payment_method: 'payforme',
    is_paid: false,
    is_cancelled: false,
    is_expired: false,
    expires_at: '2026-12-13T10:00:00.000Z',
    oxygen_claimed: false,
    oxygen_claimed_by_me: false,
    has_gateway_attempt: false,
    has_local_credit: false,
    virtual_account: null,
    items: [
      {
        id: 'item-1',
        name: 'iPhone 15 Pro',
        quantity: 1,
        price: 120000,
        image_url: null,
        variant_name: '256GB',
        condition: null,
      },
    ],
    merchant: {
      id: 'merchant-1',
      slug: 'ogabassey',
      business_name: 'Ogabassey',
      logo_url: null,
      country: 'NG',
      support_email: 'support@ogabassey.com',
      support_phone: null,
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

describe('resolvePayForMeOptions', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockIsOxygenStaging.mockReturnValue(false);
  });

  it('returns full methods and Credit Direct + Oxygen installment methods when enabled', () => {
    const result = resolvePayForMeOptions(makePayload());
    expect(result.fullMethods).toEqual([
      'paystack',
      'bank_transfer',
      'korapay',
      'juicyway',
    ]);
    expect(result.installmentMethods).toEqual(['oxygen', 'credit_direct']);
    expect(result.oxygenBlockedReason).toBeNull();
  });

  it('excludes bank_transfer when retained_shipping_kobo is non-zero', () => {
    const result = resolvePayForMeOptions(
      makePayload({ retained_shipping_kobo: 500000 })
    );
    expect(result.fullMethods).not.toContain('bank_transfer');
  });

  it('blocks Oxygen with a reason when store credit or a gateway attempt exists', () => {
    const withCredit = resolvePayForMeOptions(
      makePayload({ has_local_credit: true })
    );
    expect(withCredit.installmentMethods).toEqual(['credit_direct']);
    expect(withCredit.oxygenBlockedReason).toMatch(/store credit/i);

    const withAttempt = resolvePayForMeOptions(
      makePayload({ has_gateway_attempt: true })
    );
    expect(withAttempt.installmentMethods).toEqual([]);
    expect(withAttempt.oxygenBlockedReason).toMatch(/bank transfer or card/i);
  });

  it('exposes only Oxygen when claimed by the current signed-in payer, even after Oxygen is disabled or pilot admission removed', () => {
    const result = resolvePayForMeOptions(
      makePayload({
        oxygen_claimed: true,
        oxygen_claimed_by_me: true,
        capabilities: {
          ...makePayload().capabilities,
          oxygen_enabled: false,
          oxygen_available: false,
        },
      })
    );
    expect(result.fullMethods).toEqual([]);
    expect(result.installmentMethods).toEqual(['oxygen']);
    expect(result.oxygenBlockedReason).toBeNull();
  });

  it('blocks all methods when another payer already claimed Oxygen even if Oxygen is later disabled', () => {
    const result = resolvePayForMeOptions(
      makePayload({
        oxygen_claimed: true,
        oxygen_claimed_by_me: false,
        capabilities: {
          ...makePayload().capabilities,
          oxygen_enabled: false,
          oxygen_available: false,
        },
      })
    );
    expect(result.fullMethods).toEqual([]);
    expect(result.installmentMethods).toEqual([]);
    expect(result.oxygenBlockedReason).toMatch(/Another payer/i);
  });

  it('excludes Paystack when amount is below 1 NGN or platform fee plus retained shipping reaches order total', () => {
    const belowMin = resolvePayForMeOptions(
      makePayload({ outstanding_balance: 0.5 })
    );
    expect(belowMin.fullMethods).not.toContain('paystack');
    expect(belowMin.fullMethods).not.toContain('bank_transfer');

    const splitOverflow = resolvePayForMeOptions(
      makePayload({
        outstanding_balance: 1000,
        retained_shipping_kobo: 99000,
      })
    );
    expect(splitOverflow.fullMethods).not.toContain('paystack');
  });

  it('gates Credit Direct by merchant min and max amount', () => {
    const tooSmall = resolvePayForMeOptions(
      makePayload({ outstanding_balance: 10000 })
    );
    expect(tooSmall.installmentMethods).not.toContain('credit_direct');
  });

  it('does not offer Oxygen in staging when the merchant has oxygen_enabled disabled', () => {
    mockIsOxygenStaging.mockReturnValueOnce(true);
    const result = resolvePayForMeOptions(
      makePayload({
        capabilities: {
          ...makePayload().capabilities,
          oxygen_enabled: false,
          oxygen_available: false,
        },
      })
    );
    expect(result.installmentMethods).not.toContain('oxygen');
  });

  it('enforces mutual exclusion between Credit Direct and Pay in Full methods', () => {
    const withCreditDirectActive = resolvePayForMeOptions(
      makePayload({
        payment_method: 'credit_direct',
        payment_status: 'bnpl_pending',
      })
    );
    expect(withCreditDirectActive.fullMethods).toEqual([]);
    expect(withCreditDirectActive.installmentMethods).toEqual([
      'credit_direct',
    ]);
    expect(withCreditDirectActive.oxygenBlockedReason).toMatch(
      /Credit Direct/i
    );

    const withGatewayAttempt = resolvePayForMeOptions(
      makePayload({ has_gateway_attempt: true })
    );
    expect(withGatewayAttempt.installmentMethods).toEqual([]);
    expect(withGatewayAttempt.fullMethods).not.toContain('bank_transfer');
    expect(withGatewayAttempt.fullMethods).not.toContain('juicyway');
  });
});

describe('openPayForMeCreditDirectPopup', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockLoadCreditDirectScript.mockResolvedValue(undefined);
    mockFetchWithCsrf.mockResolvedValue({ ok: true, status: 202 });
  });

  it('signs session via fetchWithCsrf, opens Connect widget, records client-completion evidence, and triggers onSuccess', async () => {
    const setup = vi.fn();
    const open = vi.fn();
    let capturedConfig: Record<string, unknown> | undefined;

    mockFetchWithCsrf
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          signature: 'sig_123',
          publicKey: 'pk_live_123',
          sessionId: 'cd_session_1',
          isLive: true,
          amount: 125000,
          orderId: 'order-1',
        }),
      })
      .mockResolvedValueOnce({ ok: true, status: 202 });

    class FakeConnect {
      constructor(config: Record<string, unknown>) {
        capturedConfig = config;
      }
      setup = setup;
      open = open;
    }
    (window as unknown as { Connect?: unknown }).Connect = FakeConnect;

    const onSuccess = vi.fn();
    const onClose = vi.fn();
    const onError = vi.fn();

    await openPayForMeCreditDirectPopup({
      token: 'pfm_0123456789abcdef0123456789abcdef',
      merchantSlug: 'ogabassey',
      payerEmail: 'payer@example.com',
      payerPhone: '08012345678',
      payerName: 'Tunde Balogun',
      items: makePayload().items,
      onSuccess,
      onClose,
      onError,
    });

    expect(setup).toHaveBeenCalledTimes(1);
    expect(open).toHaveBeenCalledTimes(1);
    expect(onError).not.toHaveBeenCalled();

    (
      capturedConfig?.onSuccess as (payload?: {
        checkoutTransactionId?: string;
      }) => void
    )({ checkoutTransactionId: 'cd_tx_555' });
    (capturedConfig?.onClose as () => void)();
    expect(onSuccess).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();
    expect(mockFetchWithCsrf).toHaveBeenCalledWith(
      '/api/storefront/pay-for-me/pfm_0123456789abcdef0123456789abcdef/credit-direct/client-completion',
      expect.objectContaining({
        method: 'POST',
        keepalive: true,
        body: JSON.stringify({
          merchant_slug: 'ogabassey',
          sessionId: 'cd_session_1',
          checkoutTransactionId: 'cd_tx_555',
        }),
      })
    );
  });

  it('reports error when signing endpoint returns an error', async () => {
    mockFetchWithCsrf.mockResolvedValueOnce({
      ok: false,
      json: async () => ({ error: 'Amount outside Credit Direct range' }),
    });
    const onError = vi.fn();

    await openPayForMeCreditDirectPopup({
      token: 'pfm_0123456789abcdef0123456789abcdef',
      merchantSlug: 'ogabassey',
      payerEmail: 'payer@example.com',
      payerPhone: '08012345678',
      payerName: 'Tunde',
      items: makePayload().items,
      onSuccess: vi.fn(),
      onClose: vi.fn(),
      onError,
    });

    expect(onError).toHaveBeenCalledWith('Amount outside Credit Direct range');
  });
});
