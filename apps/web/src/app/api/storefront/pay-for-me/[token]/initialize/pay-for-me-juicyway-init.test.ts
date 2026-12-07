import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const initializePaymentMock = vi.fn();
const capturePaymentWithCryptoMock = vi.fn();
const getPaymentSessionMock = vi.fn();
const extractCryptoAddressMock = vi.fn();
const resolveJuicywaySessionAmountMock = vi.fn();

vi.mock(
  '@/app/api/payments/initialize/resolve-juicyway-session-amount',
  () => ({
    resolveJuicywaySessionAmount: (...args: unknown[]) =>
      resolveJuicywaySessionAmountMock(...args),
  })
);

vi.mock('@/lib/juicyway', () => ({
  initializePayment: (...args: unknown[]) => initializePaymentMock(...args),
  capturePaymentWithCrypto: (...args: unknown[]) =>
    capturePaymentWithCryptoMock(...args),
  getPaymentSession: (...args: unknown[]) => getPaymentSessionMock(...args),
  extractCryptoAddress: (...args: unknown[]) =>
    extractCryptoAddressMock(...args),
  formatPhoneToE164: (v: string) => v,
  getChainConfirmationTime: () => '2-5 minutes',
  JUICYWAY_CHAIN_SUPPORT: { USDT: ['TRX', 'ETH'], USDC: ['ETH'] },
}));

vi.mock('@/lib/korapay', () => ({
  calculatePlatformFee: (amount: number) => ({
    platformFee: 0,
    merchantAmount: amount,
  }),
}));

import {
  initializePayForMeJuicyway,
  PayForMeCryptoAddressPendingError,
  resolvePublicClientIp,
} from './pay-for-me-juicyway-init';

describe('resolvePublicClientIp', () => {
  it('returns null for private, loopback, link-local, CGNAT, IPv6, or missing headers', () => {
    for (const value of [
      '127.0.0.1',
      '10.0.0.5',
      '192.168.1.10',
      '172.16.0.1',
      '172.31.255.255',
      '169.254.10.2',
      '100.64.0.1',
      '::1',
      '2001:db8::1',
    ]) {
      const req = new NextRequest('https://ogabassey.com/api/test', {
        headers: { 'x-forwarded-for': value },
      });
      expect(resolvePublicClientIp(req)).toBeNull();
    }
    expect(
      resolvePublicClientIp(new NextRequest('https://ogabassey.com/api/test'))
    ).toBeNull();
  });

  it('returns the first valid public IPv4 address', () => {
    const req = new NextRequest('https://ogabassey.com/api/test', {
      headers: { 'x-forwarded-for': '198.51.100.24, 10.0.0.1' },
    });
    expect(resolvePublicClientIp(req)).toBe('198.51.100.24');
  });
});

describe('initializePayForMeJuicyway', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.JUICYWAY_SECRET_KEY = 'test-key';
    resolveJuicywaySessionAmountMock.mockResolvedValue({
      sessionAmount: 10000,
      conversionRate: 1500,
    });
    initializePaymentMock.mockResolvedValue({ id: 'jw-session-1' });
    extractCryptoAddressMock.mockReturnValue({
      address: 'TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE',
      chain: 'TRX',
      currency: 'USDT',
    });
    getPaymentSessionMock.mockResolvedValue({
      success: true,
      data: { payment: { amount: 10000, payment_method: {} } },
    });
    capturePaymentWithCryptoMock.mockResolvedValue({
      success: true,
      data: {
        payment: {
          amount: 10000,
          payment_method: { type: 'crypto_address' },
        },
      },
    });
  });

  it('omits ip_address instead of fabricating one when clientIp is null', async () => {
    await initializePayForMeJuicyway({
      context: {
        order_id: 'ord-1',
        order_number: 'ORD-1',
        merchant_id: 'mer-1',
        merchant_slug: 'ogabassey',
        merchant_business_name: 'Ogabassey',
        paystack_subaccount_code: null,
        currency: 'NGN',
        outstanding_balance: 150000,
        retained_shipping_kobo: 0,
        payment_status: 'unpaid',
        shipping_status: 'pending',
        payment_method: 'payforme',
        preferred_local_gateway: 'paystack',
        preferred_international_gateway: 'paystack',
        is_expired: false,
        is_cancelled: false,
        oxygen_claimed: false,
        paystack_enabled: true,
        korapay_enabled: false,
        wallet_paystack_dva_enabled: true,
        juicyway_enabled: true,
        items: [],
        existing_dva: null,
      },
      input: {
        merchant_slug: 'ogabassey',
        payer_name: 'Tunde Balogun',
        payer_email: 'tunde@example.com',
        payer_phone: '+2348012345678',
        gateway: 'juicyway',
        crypto_chain: 'TRX',
        crypto_currency: 'USDT',
      },
      callbackUrl: 'https://ogabassey.com/pay-for-me/pfm_123',
      reference: 'JW-TEST-001',
      clientIp: null,
    });

    const callArg = initializePaymentMock.mock.calls[0]?.[0] as {
      customer: Record<string, unknown>;
    };
    expect(callArg.customer).not.toHaveProperty('ip_address');
  });

  it('persists the captured Juicyway session via onSessionCaptured before throwing on address timeout and resumes it on retry', async () => {
    extractCryptoAddressMock.mockReturnValue(null);
    const onSessionCaptured = vi.fn().mockResolvedValue(undefined);
    const baseContext = {
      order_id: 'ord-1',
      order_number: 'ORD-1',
      merchant_id: 'mer-1',
      merchant_slug: 'ogabassey',
      merchant_business_name: 'Ogabassey',
      paystack_subaccount_code: null,
      currency: 'NGN',
      outstanding_balance: 150000,
      retained_shipping_kobo: 0,
      payment_status: 'unpaid',
      shipping_status: 'pending',
      payment_method: 'payforme',
      preferred_local_gateway: 'paystack',
      preferred_international_gateway: 'paystack',
      is_expired: false,
      is_cancelled: false,
      oxygen_claimed: false,
      paystack_enabled: true,
      korapay_enabled: false,
      wallet_paystack_dva_enabled: true,
      juicyway_enabled: true,
      items: [],
      existing_dva: null,
    };
    const baseInput = {
      merchant_slug: 'ogabassey',
      payer_name: 'Tunde Balogun',
      payer_email: 'tunde@example.com',
      payer_phone: '+2348012345678',
      gateway: 'juicyway' as const,
      crypto_chain: 'TRX' as const,
      crypto_currency: 'USDT' as const,
    };

    await expect(
      initializePayForMeJuicyway({
        context: baseContext,
        input: baseInput,
        callbackUrl: 'https://ogabassey.com/pay-for-me/pfm_123',
        reference: 'JW-TEST-002',
        clientIp: '198.51.100.10',
        pollDelayMs: 1,
        onSessionCaptured,
      })
    ).rejects.toBeInstanceOf(PayForMeCryptoAddressPendingError);

    expect(onSessionCaptured).toHaveBeenCalledWith(
      expect.objectContaining({
        reference: 'JW-TEST-002',
        sessionId: 'jw-session-1',
        crypto_address_pending: true,
      })
    );

    vi.clearAllMocks();
    extractCryptoAddressMock.mockReturnValueOnce({
      address: 'TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE',
      chain: 'TRX',
      currency: 'USDT',
    });
    getPaymentSessionMock.mockResolvedValueOnce({
      success: true,
      data: {
        payment: {
          amount: 10000,
          currency: 'USDT',
          payment_method: { address: 'TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE' },
        },
      },
    });

    const resumed = await initializePayForMeJuicyway({
      context: {
        ...baseContext,
        pending_juicyway_session: {
          reference: 'JW-TEST-002',
          session_id: 'jw-session-1',
          chain: 'TRX',
          currency: 'USDT',
          expected_session_amount: 10000,
          expected_session_currency: 'USDT',
          conversion_rate: 1500,
          platform_fee: 0,
          merchant_amount: 150000,
        },
      },
      input: baseInput,
      callbackUrl: 'https://ogabassey.com/pay-for-me/pfm_123',
      reference: 'JW-SHOULD-NOT-USE',
      clientIp: '198.51.100.10',
      pollDelayMs: 1,
    });

    expect(initializePaymentMock).not.toHaveBeenCalled();
    expect(capturePaymentWithCryptoMock).not.toHaveBeenCalled();
    expect(getPaymentSessionMock).toHaveBeenCalledWith('jw-session-1');
    expect(resumed.reference).toBe('JW-TEST-002');
    expect(resumed.crypto_payment?.address).toBe(
      'TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE'
    );
  });

  it('throws PayForMeCryptoSessionFailedError immediately when a persisted Juicyway session reaches terminal failed/cancelled status', async () => {
    extractCryptoAddressMock.mockReturnValue(null);
    getPaymentSessionMock.mockResolvedValueOnce({
      success: true,
      data: {
        status: 'cancelled',
        payment: { status: 'cancelled', amount: 10000, payment_method: {} },
      },
    });

    await expect(
      initializePayForMeJuicyway({
        context: {
          order_id: 'ord-1',
          order_number: 'ORD-1',
          merchant_id: 'mer-1',
          merchant_slug: 'ogabassey',
          merchant_business_name: 'Ogabassey',
          paystack_subaccount_code: null,
          currency: 'NGN',
          outstanding_balance: 150000,
          retained_shipping_kobo: 0,
          payment_status: 'pending',
          shipping_status: 'pending',
          payment_method: 'payforme',
          preferred_local_gateway: 'paystack',
          preferred_international_gateway: 'paystack',
          is_expired: false,
          is_cancelled: false,
          oxygen_claimed: false,
          paystack_enabled: true,
          korapay_enabled: false,
          wallet_paystack_dva_enabled: true,
          juicyway_enabled: true,
          items: [],
          existing_dva: null,
          pending_juicyway_session: {
            reference: 'JW-DEAD-001',
            session_id: 'jw-dead-session',
            chain: 'TRX',
            currency: 'USDT',
            expected_session_amount: 10000,
            expected_session_currency: 'USDT',
            platform_fee: 0,
            merchant_amount: 150000,
          },
        },
        input: {
          merchant_slug: 'ogabassey',
          payer_name: 'Tunde Balogun',
          payer_email: 'tunde@example.com',
          payer_phone: '+2348012345678',
          gateway: 'juicyway',
          crypto_chain: 'TRX',
          crypto_currency: 'USDT',
        },
        callbackUrl: 'https://ogabassey.com/pay-for-me/pfm_123',
        reference: 'JW-UNUSED',
        clientIp: '198.51.100.10',
        pollDelayMs: 1,
      })
    ).rejects.toMatchObject({
      name: 'PayForMeCryptoSessionFailedError',
      reference: 'JW-DEAD-001',
      terminalStatus: 'failed',
    });
    expect(getPaymentSessionMock).toHaveBeenCalledTimes(1);
  });

  it('persists every Juicyway session before capture and immediately after capture even when the address is already present', async () => {
    const onSessionCaptured = vi.fn().mockResolvedValue(undefined);
    const result = await initializePayForMeJuicyway({
      context: {
        order_id: 'ord-1',
        order_number: 'ORD-1',
        merchant_id: 'mer-1',
        merchant_slug: 'ogabassey',
        merchant_business_name: 'Ogabassey',
        paystack_subaccount_code: null,
        currency: 'NGN',
        outstanding_balance: 150000,
        retained_shipping_kobo: 0,
        payment_status: 'unpaid',
        shipping_status: 'pending',
        payment_method: 'payforme',
        preferred_local_gateway: 'paystack',
        preferred_international_gateway: 'paystack',
        is_expired: false,
        is_cancelled: false,
        oxygen_claimed: false,
        paystack_enabled: true,
        korapay_enabled: false,
        wallet_paystack_dva_enabled: true,
        juicyway_enabled: true,
        items: [],
        existing_dva: null,
      },
      input: {
        merchant_slug: 'ogabassey',
        payer_name: 'Tunde Balogun',
        payer_email: 'tunde@example.com',
        payer_phone: '+2348012345678',
        gateway: 'juicyway',
        crypto_chain: 'TRX',
        crypto_currency: 'USDT',
      },
      callbackUrl: 'https://ogabassey.com/pay-for-me/pfm_123',
      reference: 'JW-IMMEDIATE-001',
      clientIp: '198.51.100.10',
      pollDelayMs: 1,
      onSessionCaptured,
    });

    expect(result.crypto_payment?.address).toBe(
      'TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE'
    );
    expect(onSessionCaptured).toHaveBeenCalledTimes(2);
    expect(onSessionCaptured).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        reference: 'JW-IMMEDIATE-001',
        sessionId: 'jw-session-1',
        crypto_address_pending: true,
      })
    );
    expect(onSessionCaptured).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        reference: 'JW-IMMEDIATE-001',
        sessionId: 'jw-session-1',
        crypto_payment: expect.objectContaining({
          address: 'TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE',
        }),
      })
    );
  });

  it('persists sessionId before a lost capture response and resumes capture on the same sessionId without creating a second session', async () => {
    const onSessionCaptured = vi.fn().mockResolvedValue(undefined);
    capturePaymentWithCryptoMock.mockRejectedValueOnce(
      new Error('Socket hang up during capture')
    );

    const baseContext = {
      order_id: 'ord-1',
      order_number: 'ORD-1',
      merchant_id: 'mer-1',
      merchant_slug: 'ogabassey',
      merchant_business_name: 'Ogabassey',
      paystack_subaccount_code: null,
      currency: 'NGN',
      outstanding_balance: 150000,
      retained_shipping_kobo: 0,
      payment_status: 'unpaid',
      shipping_status: 'pending',
      payment_method: 'payforme',
      preferred_local_gateway: 'paystack',
      preferred_international_gateway: 'paystack',
      is_expired: false,
      is_cancelled: false,
      oxygen_claimed: false,
      paystack_enabled: true,
      korapay_enabled: false,
      wallet_paystack_dva_enabled: true,
      juicyway_enabled: true,
      items: [],
      existing_dva: null,
    };
    const baseInput = {
      merchant_slug: 'ogabassey',
      payer_name: 'Tunde Balogun',
      payer_email: 'tunde@example.com',
      payer_phone: '+2348012345678',
      gateway: 'juicyway' as const,
      crypto_chain: 'TRX' as const,
      crypto_currency: 'USDT' as const,
    };

    await expect(
      initializePayForMeJuicyway({
        context: baseContext,
        input: baseInput,
        callbackUrl: 'https://ogabassey.com/pay-for-me/pfm_123',
        reference: 'JW-LOST-CAPTURE',
        clientIp: '198.51.100.10',
        pollDelayMs: 1,
        onSessionCaptured,
      })
    ).rejects.toThrow('Socket hang up during capture');

    expect(onSessionCaptured).toHaveBeenCalledTimes(1);
    expect(onSessionCaptured).toHaveBeenCalledWith(
      expect.objectContaining({
        reference: 'JW-LOST-CAPTURE',
        sessionId: 'jw-session-1',
      })
    );

    vi.clearAllMocks();
    getPaymentSessionMock.mockResolvedValueOnce({
      success: true,
      data: { status: 'pending', payment: undefined },
    });
    capturePaymentWithCryptoMock.mockResolvedValueOnce({
      success: true,
      data: {
        payment: {
          amount: 10000,
          currency: 'USDT',
          payment_method: { address: 'TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE' },
        },
      },
    });
    extractCryptoAddressMock.mockReturnValueOnce(null).mockReturnValueOnce({
      address: 'TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE',
      chain: 'TRX',
      currency: 'USDT',
    });

    const resumed = await initializePayForMeJuicyway({
      context: {
        ...baseContext,
        pending_juicyway_session: {
          reference: 'JW-LOST-CAPTURE',
          session_id: 'jw-session-1',
          chain: 'TRX',
          currency: 'USDT',
          expected_session_amount: 10000,
          expected_session_currency: 'USDT',
          platform_fee: 0,
          merchant_amount: 150000,
        },
      },
      input: baseInput,
      callbackUrl: 'https://ogabassey.com/pay-for-me/pfm_123',
      reference: 'JW-UNUSED',
      clientIp: '198.51.100.10',
      pollDelayMs: 1,
    });

    expect(initializePaymentMock).not.toHaveBeenCalled();
    expect(capturePaymentWithCryptoMock).toHaveBeenCalledWith(
      'jw-session-1',
      'TRX',
      'USDT'
    );
    expect(resumed.reference).toBe('JW-LOST-CAPTURE');
    expect(resumed.crypto_payment?.address).toBe(
      'TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE'
    );
  });
});
