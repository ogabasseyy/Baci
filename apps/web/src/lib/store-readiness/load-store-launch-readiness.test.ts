import { describe, expect, it, vi } from 'vitest';
import { loadStoreLaunchReadiness } from './load-store-launch-readiness';
import { createLaunchReadinessTestClient as client } from './load-store-launch-readiness.test-support';

vi.mock('server-only', () => ({}));

describe('loadStoreLaunchReadiness', () => {
  it('loads canonical launch facts through the authenticated client without a payment secret', async () => {
    const authenticatedClient = client();

    const result = await loadStoreLaunchReadiness({
      supabase: authenticatedClient.supabase,
      merchantId: 'merchant-1',
    });

    expect(authenticatedClient.supabase.from).toHaveBeenCalledWith('merchants');
    expect(authenticatedClient.supabase.rpc).toHaveBeenCalledWith(
      'get_merchant_identity_verified',
      { p_merchant_id: 'merchant-1' }
    );
    expect(authenticatedClient.supabase.rpc).toHaveBeenCalledWith(
      'get_merchant_paystack_subaccount_configured',
      { p_merchant_id: 'merchant-1' }
    );
    expect(authenticatedClient.merchants.eq).toHaveBeenCalledWith(
      'id',
      'merchant-1'
    );
    expect(authenticatedClient.merchants.select).toHaveBeenCalledWith(
      expect.not.stringContaining('paystack_subaccount_code')
    );
    expect(authenticatedClient.settings.eq).toHaveBeenCalledWith(
      'merchant_id',
      'merchant-1'
    );
    expect(authenticatedClient.activeProducts.eq).toHaveBeenCalledWith(
      'merchant_id',
      'merchant-1'
    );
    expect(authenticatedClient.totalProducts.eq).toHaveBeenCalledWith(
      'merchant_id',
      'merchant-1'
    );
    expect(result.items).toContainEqual(
      expect.objectContaining({ id: 'bank_account', completed: true })
    );
    expect(result.activeProductCount).toBe(1);
    expect(result.totalProductCount).toBe(3);
  });

  it('does not fail non-Nigerian readiness when the irrelevant identity RPC is unavailable', async () => {
    const authenticatedClient = client({
      country: 'GH',
      identityError: { message: 'identity unavailable' },
    });

    const result = await loadStoreLaunchReadiness({
      supabase: authenticatedClient.supabase,
      merchantId: 'merchant-1',
    });

    expect(result.items).toContainEqual(
      expect.objectContaining({
        id: 'verify_kyc',
        completed: true,
        priority: 'recommended',
      })
    );
    expect(authenticatedClient.supabase.rpc).not.toHaveBeenCalledWith(
      'get_merchant_identity_verified',
      { p_merchant_id: 'merchant-1' }
    );
  });

  it('classifies a disabled Nigerian Paystack gateway as an incomplete payment-method task', async () => {
    const authenticatedClient = client({ paystackEnabled: false });

    const result = await loadStoreLaunchReadiness({
      supabase: authenticatedClient.supabase,
      merchantId: 'merchant-1',
    });

    expect(result.items).toContainEqual(
      expect.objectContaining({ id: 'payment_method', completed: false })
    );
    expect(result.items).not.toContainEqual(
      expect.objectContaining({ id: 'bank_account', completed: false })
    );
  });

  it('treats a missing Pay on Delivery flag as unavailable when Paystack is disabled', async () => {
    const authenticatedClient = client({
      paystackEnabled: false,
      payOnDeliveryEnabled: null,
    });

    const result = await loadStoreLaunchReadiness({
      supabase: authenticatedClient.supabase,
      merchantId: 'merchant-1',
    });

    expect(result.items).toContainEqual(
      expect.objectContaining({ id: 'payment_method', completed: false })
    );
  });

  it('treats enabled Korapay as a completed payment method only in a supported payout currency', async () => {
    const supportedClient = client({
      country: 'GH',
      korapayEnabled: true,
      paystackEnabled: false,
      payoutCurrency: 'GHS',
    });
    const unsupportedClient = client({
      country: 'IN',
      korapayEnabled: true,
      paystackEnabled: false,
      payoutCurrency: 'INR',
    });

    await expect(
      loadStoreLaunchReadiness({
        supabase: supportedClient.supabase,
        merchantId: 'merchant-1',
      })
    ).resolves.toMatchObject({
      items: expect.arrayContaining([
        expect.objectContaining({ id: 'payment_method', completed: true }),
      ]),
    });
    await expect(
      loadStoreLaunchReadiness({
        supabase: unsupportedClient.supabase,
        merchantId: 'merchant-1',
      })
    ).resolves.toMatchObject({
      items: expect.arrayContaining([
        expect.objectContaining({ id: 'payment_method', completed: false }),
      ]),
    });
  });

  it.each([
    ['merchant', { merchantError: { message: 'merchant unavailable' } }],
    ['payment settings', { paymentError: { message: 'settings unavailable' } }],
    [
      'active product count',
      { activeProductError: { message: 'products unavailable' } },
    ],
    [
      'total product count',
      { totalProductError: { message: 'products unavailable' } },
    ],
    [
      'Paystack configured RPC',
      { paystackError: { message: 'paystack unavailable' } },
    ],
    [
      'identity verification RPC',
      { identityError: { message: 'identity unavailable' } },
    ],
  ])('rejects rather than turning a %s failure into incomplete readiness', async (_name, options) => {
    await expect(
      loadStoreLaunchReadiness({
        supabase: client(options).supabase,
        merchantId: 'merchant-1',
      })
    ).rejects.toThrow();
  });

  it('skips unavailable recommended payment and identity reads when includeRecommended is false', async () => {
    const authenticatedClient = client({
      country: 'NG',
      paymentError: { message: 'settings unavailable' },
      paystackError: { message: 'paystack unavailable' },
      identityError: { message: 'identity unavailable' },
    });

    const result = await loadStoreLaunchReadiness({
      supabase: authenticatedClient.supabase,
      merchantId: 'merchant-1',
      includeRecommended: false,
    });

    expect(result.isReady).toBe(true);
    expect(result.completedRequired).toBe(4);
    expect(result.totalRequired).toBe(4);
    expect(authenticatedClient.supabase.from).not.toHaveBeenCalledWith(
      'merchant_feature_settings'
    );
    expect(authenticatedClient.supabase.rpc).not.toHaveBeenCalled();
  });

  it.each([
    ['merchant', { merchantError: { message: 'merchant unavailable' } }],
    [
      'active product count',
      { activeProductError: { message: 'products unavailable' } },
    ],
    [
      'total product count',
      { totalProductError: { message: 'products unavailable' } },
    ],
  ])('still rejects when %s fails with includeRecommended set to false', async (_name, options) => {
    await expect(
      loadStoreLaunchReadiness({
        supabase: client(options).supabase,
        merchantId: 'merchant-1',
        includeRecommended: false,
      })
    ).rejects.toThrow();
  });
});
