// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PayForMeRequestPayload } from '@/lib/payments/pay-for-me-request';

const mockOpenCreditDirectPopup = vi.fn();

vi.mock('@/lib/api-client', () => ({
  fetchWithCsrf: (url: string, init?: RequestInit) =>
    globalThis.fetch(url, init),
}));

vi.mock('./pay-for-me-options', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./pay-for-me-options')>();
  return {
    ...actual,
    openPayForMeCreditDirectPopup: (...args: unknown[]) =>
      mockOpenCreditDirectPopup(...args),
  };
});

import { usePayForMePayment } from './use-pay-for-me-payment';

const baseData: PayForMeRequestPayload = {
  token: 'pfm_0123456789abcdef0123456789abcdef',
  order_id: 'order-5001',
  order_number: 'ORD-5001',
  requester_display_name: 'Ada O.',
  payer_name: 'Tunde',
  note: null,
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
  expires_at: '2026-12-20T12:00:00.000Z',
  oxygen_claimed: false,
  oxygen_claimed_by_me: false,
  has_gateway_attempt: false,
  has_local_credit: false,
  virtual_account: null,
  items: [
    {
      id: 'item-1',
      name: 'MacBook Air',
      quantity: 1,
      price: 120000,
      image_url: null,
      variant_name: null,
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
};

describe('usePayForMePayment', () => {
  const assignSpy = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: { ...window.location, assign: assignSpy },
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('requires payer details for Paystack and initializes redirect when filled', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          authorization_url: 'https://checkout.paystack.com/abc',
        }),
      })
    );

    const { result } = renderHook(() =>
      usePayForMePayment({
        initialData: baseData,
        initialReference: null,
        basePath: '',
      })
    );

    await act(async () => {
      await result.current.submitPayment({
        preventDefault: vi.fn(),
      } as unknown as React.FormEvent);
    });
    expect(result.current.errorMessage).toMatch(/enter your name, email/i);

    act(() => {
      result.current.setPayerName('Tunde Balogun');
      result.current.setPayerEmail('tunde@example.com');
      result.current.setPayerPhone('08012345678');
    });

    await act(async () => {
      await result.current.submitPayment({
        preventDefault: vi.fn(),
      } as unknown as React.FormEvent);
    });

    expect(assignSpy).toHaveBeenCalledWith('https://checkout.paystack.com/abc');
  });

  it('reveals OxygenSignIn on 401 AUTH_REQUIRED and redirects after claim succeeds', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: false,
        status: 401,
        json: async () => ({
          code: 'AUTH_REQUIRED',
          error: 'Sign in required',
        }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ orderId: 'order-99' }),
      });
    vi.stubGlobal('fetch', fetchMock);

    const { result } = renderHook(() =>
      usePayForMePayment({
        initialData: baseData,
        initialReference: null,
        basePath: '/ogabassey',
      })
    );

    act(() => {
      result.current.selectSchedule('installments');
      result.current.selectMethod('oxygen');
    });

    await act(async () => {
      await result.current.submitPayment({
        preventDefault: vi.fn(),
      } as unknown as React.FormEvent);
    });
    expect(result.current.showOxygenSignIn).toBe(true);

    await act(async () => {
      await result.current.claimOxygenOrder();
    });
    expect(assignSpy).toHaveBeenCalledWith(
      '/ogabassey/checkout?oxygenOrderId=order-99'
    );
  });

  it('stores DVA details when initializing Bank Transfer', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          dva: {
            bank_name: 'Wema Bank',
            account_number: '1122334455',
            account_name: 'Ogabassey',
          },
        }),
      })
      .mockResolvedValue({
        ok: true,
        json: async () => ({
          ...baseData,
          virtual_account: {
            bank_name: 'Wema Bank',
            account_number: '1122334455',
            account_name: 'Ogabassey',
            expires_at: '2026-12-20T12:00:00.000Z',
          },
        }),
      });
    vi.stubGlobal('fetch', fetchMock);

    const { result } = renderHook(() =>
      usePayForMePayment({
        initialData: baseData,
        initialReference: null,
        basePath: '',
      })
    );

    act(() => {
      result.current.selectMethod('bank_transfer');
      result.current.setPayerName('Tunde');
      result.current.setPayerEmail('tunde@example.com');
      result.current.setPayerPhone('08012345678');
    });

    await act(async () => {
      await result.current.submitPayment({
        preventDefault: vi.fn(),
      } as unknown as React.FormEvent);
    });

    expect(result.current.activeDva?.account_number).toBe('1122334455');
  });

  it('clears expired activeDva on refresh and keeps polling bounded at 24 attempts across rerenders', async () => {
    vi.useFakeTimers();
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          ...baseData,
          virtual_account: {
            bank_name: 'Wema Bank',
            account_number: '1122334455',
            account_name: 'Ogabassey',
            expires_at: '2026-12-20T12:00:00.000Z',
          },
        }),
      })
      .mockResolvedValue({
        ok: true,
        json: async () => ({
          ...baseData,
          virtual_account: {
            bank_name: 'Wema Bank',
            account_number: '1122334455',
            account_name: 'Ogabassey',
            expires_at: '2026-12-20T12:00:00.000Z',
          },
        }),
      });
    vi.stubGlobal('fetch', fetchMock);

    renderHook(() =>
      usePayForMePayment({
        initialData: {
          ...baseData,
          virtual_account: {
            bank_name: 'Wema Bank',
            account_number: '1122334455',
            account_name: 'Ogabassey',
            expires_at: '2026-12-20T12:00:00.000Z',
          },
        },
        initialReference: null,
        basePath: '',
      })
    );

    // Advance well past 24 * 5s = 120s and verify attempts cap at 24 despite rerenders.
    for (let i = 0; i < 30; i++) {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(5000);
      });
    }
    expect(fetchMock).toHaveBeenCalledTimes(24);

    // Verify expired DVA (virtual_account: null) clears activeDva cleanly.
    const expiredFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ ...baseData, virtual_account: null }),
    });
    vi.stubGlobal('fetch', expiredFetch);

    const { result: expiredResult } = renderHook(() =>
      usePayForMePayment({
        initialData: {
          ...baseData,
          virtual_account: {
            bank_name: 'Wema Bank',
            account_number: '9988776655',
            account_name: 'Ogabassey',
            expires_at: '2026-12-20T12:00:00.000Z',
          },
        },
        initialReference: null,
        basePath: '',
      })
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5000);
    });
    expect(expiredResult.current.activeDva).toBeNull();
    vi.useRealTimers();
  });

  it('blocks duplicate submission while verifying and releases CTA after 24 bounded pending attempts', async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn().mockImplementation((url: string) => {
      if (url.includes('/verify')) {
        return Promise.resolve({
          ok: true,
          json: async () => ({ status: 'pending' }),
        });
      }
      return Promise.resolve({
        ok: true,
        json: async () => baseData,
      });
    });
    vi.stubGlobal('fetch', fetchMock);

    const { result } = renderHook(() =>
      usePayForMePayment({
        initialData: baseData,
        initialReference: 'BAC-STUCK-123',
        basePath: '',
      })
    );

    expect(result.current.verifyingStatus).toBe('verifying');

    // Attempt 1 fired immediately on mount; submitPayment must no-op while verifying.
    act(() => {
      result.current.setPayerName('Tunde');
      result.current.setPayerEmail('tunde@example.com');
      result.current.setPayerPhone('08012345678');
    });
    await act(async () => {
      await result.current.submitPayment({
        preventDefault: vi.fn(),
      } as unknown as React.FormEvent);
    });
    expect(
      fetchMock.mock.calls.some(([url]) => String(url).includes('/initialize'))
    ).toBe(false);

    for (let i = 0; i < 24; i++) {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(5000);
      });
    }

    expect(result.current.verifyingStatus).toBe('idle');
    expect(result.current.errorMessage).toMatch(/taking longer than expected/i);
    vi.useRealTimers();
  });

  it('expires DVA instructions independently after bounded polling pauses and supports resuming status checks', async () => {
    vi.useFakeTimers();
    const now = new Date('2026-12-07T00:00:00.000Z');
    vi.setSystemTime(now);
    const expiresAt = new Date(now.getTime() + 90 * 60 * 1000).toISOString();

    const activeDvaPayload = {
      ...baseData,
      virtual_account: {
        bank_name: 'Wema Bank',
        account_number: '1122334455',
        account_name: 'Ogabassey',
        expires_at: expiresAt,
      },
    };
    const fetchMock = vi.fn().mockImplementation(() => {
      const expired = Date.now() >= Date.parse(expiresAt);
      return Promise.resolve({
        ok: true,
        json: async () =>
          expired ? { ...baseData, virtual_account: null } : activeDvaPayload,
      });
    });
    vi.stubGlobal('fetch', fetchMock);

    const { result } = renderHook(() =>
      usePayForMePayment({
        initialData: activeDvaPayload,
        initialReference: null,
        basePath: '',
      })
    );

    // Exhaust 24 * 5s = 2 minutes of bounded polling.
    for (let i = 0; i < 24; i++) {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(5000);
      });
    }
    expect(fetchMock).toHaveBeenCalledTimes(24);
    expect(result.current.pollingPaused).toBe(true);
    expect(result.current.activeDva?.account_number).toBe('1122334455');

    // Manual resumeStatusCheck immediately polls again and unpauses.
    await act(async () => {
      result.current.resumeStatusCheck();
      await Promise.resolve();
    });
    expect(result.current.pollingPaused).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(25);

    // Exhaust the resumed polling cycle (23 more ticks) so polling stops again.
    for (let i = 0; i < 24; i++) {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(5000);
      });
    }
    expect(result.current.pollingPaused).toBe(true);
    const callsBeforeExpiry = fetchMock.mock.calls.length;

    // Advance past the 90-minute DVA expiry while polling is paused:
    // the independent expiry timer MUST refresh and clear activeDva.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(90 * 60 * 1000);
    });
    expect(fetchMock.mock.calls.length).toBeGreaterThan(callsBeforeExpiry);
    expect(result.current.activeDva).toBeNull();
    vi.useRealTimers();
  });

  it('polls persisted bnpl_pending Credit Direct applications on reopen until webhook settles', async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn().mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        ...baseData,
        payment_method: 'credit_direct',
        payment_status: 'paid',
        is_paid: true,
        amount_paid: 125000,
        outstanding_balance: 0,
      }),
    });
    vi.stubGlobal('fetch', fetchMock);

    const { result } = renderHook(() =>
      usePayForMePayment({
        initialData: {
          ...baseData,
          payment_method: 'credit_direct',
          payment_status: 'bnpl_pending',
        },
        initialReference: null,
        basePath: '',
      })
    );

    expect(result.current.data.is_paid).toBe(false);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5000);
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(result.current.data.is_paid).toBe(true);
    vi.useRealTimers();
  });

  it('refreshes Credit Direct bnpl_pending state when the widget popup closes so stale full-payment rails disappear', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        ...baseData,
        payment_method: 'credit_direct',
        payment_status: 'bnpl_pending',
      }),
    });
    vi.stubGlobal('fetch', fetchMock);
    mockOpenCreditDirectPopup.mockImplementationOnce(
      async ({ onClose }: { onClose: () => void }) => {
        onClose();
      }
    );

    const { result } = renderHook(() =>
      usePayForMePayment({
        initialData: baseData,
        initialReference: null,
        basePath: '',
      })
    );

    act(() => {
      result.current.selectSchedule('installments');
      result.current.selectMethod('credit_direct');
      result.current.setPayerName('Tunde');
      result.current.setPayerEmail('tunde@example.com');
      result.current.setPayerPhone('08012345678');
    });

    await act(async () => {
      await result.current.submitPayment({
        preventDefault: vi.fn(),
      } as unknown as React.FormEvent);
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining(
        `/api/storefront/pay-for-me/${baseData.token}?merchant_slug=ogabassey`
      )
    );
    expect(result.current.data.payment_status).toBe('bnpl_pending');
    expect(result.current.options.fullMethods).toEqual([]);
  });
});
