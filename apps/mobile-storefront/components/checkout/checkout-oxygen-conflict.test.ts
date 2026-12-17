import type { OpenOxygenCheckoutOrder } from '@baci/shared/oxygen';
import { router } from 'expo-router';
import { Alert } from 'react-native';
import { blockIfOpenOxygenOrderConflict } from './checkout-oxygen-conflict';

const mockGetOxygenMobileProfile = jest.fn();
const mockFetchJson = jest.fn();
const mockRpc = jest.fn();

jest.mock('expo-router', () => ({
  router: { push: jest.fn() },
}));

jest.mock('@/lib/oxygen-mobile-profile', () => ({
  getOxygenMobileProfile: () => mockGetOxygenMobileProfile(),
}));

jest.mock('@/lib/storefront-customer-api-client', () => ({
  createStorefrontCustomerApiClient: () => ({
    fetchJson: (...args: unknown[]) => mockFetchJson(...args),
  }),
}));

jest.mock('@/lib/supabase', () => ({
  supabase: {
    rpc: (...args: unknown[]) => mockRpc(...args),
  },
}));

const OPEN_ORDER: OpenOxygenCheckoutOrder = {
  orderId: '11111111-1111-4111-8111-111111111111',
  orderNumber: 'ORD-261208-0001',
  total: 120_000,
  currency: 'NGN',
  stage: 'payment_setup',
  canCancel: true,
};

describe('blockIfOpenOxygenOrderConflict', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockGetOxygenMobileProfile.mockReturnValue({ environment: 'staging' });
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('allows checkout when no open Oxygen order exists', async () => {
    mockRpc.mockResolvedValueOnce({ data: null, error: null });

    await expect(
      blockIfOpenOxygenOrderConflict({
        merchantId: 'merchant-1',
        expectedUserId: 'user-1',
        promptChoice: jest.fn(),
      })
    ).resolves.toBe(false);

    expect(mockRpc).toHaveBeenCalledWith('get_open_oxygen_checkout_order', {
      p_merchant_id: 'merchant-1',
      p_environment: 'staging',
    });
  });

  it('pushes existing Oxygen checkout and blocks duplicate when Resume is chosen', async () => {
    mockRpc.mockResolvedValueOnce({ data: OPEN_ORDER, error: null });
    const promptChoice = jest.fn().mockResolvedValue('resume');

    await expect(
      blockIfOpenOxygenOrderConflict({
        merchantId: 'merchant-1',
        expectedUserId: 'user-1',
        promptChoice,
      })
    ).resolves.toBe(true);

    expect(promptChoice).toHaveBeenCalledWith(OPEN_ORDER);
    expect(router.push).toHaveBeenCalledWith({
      pathname: '/oxygen-checkout',
      params: { orderId: OPEN_ORDER.orderId },
    });
  });

  it('rechecks after cancellation and lets the shopper resume a different order without cancelling it', async () => {
    const other = {
      ...OPEN_ORDER,
      orderNumber: 'ORD-OTHER',
      orderId: '22222222-2222-4222-8222-222222222222',
    };
    mockRpc
      .mockResolvedValueOnce({ data: OPEN_ORDER, error: null })
      .mockResolvedValueOnce({ data: other, error: null });
    mockFetchJson.mockResolvedValueOnce({ success: true });
    const promptChoice = jest
      .fn()
      .mockResolvedValueOnce('cancel_and_continue')
      .mockResolvedValueOnce('resume');
    await expect(
      blockIfOpenOxygenOrderConflict({
        merchantId: 'merchant-1',
        expectedUserId: 'user-1',
        promptChoice,
      })
    ).resolves.toBe(true);
    expect(promptChoice).toHaveBeenLastCalledWith({
      ...other,
      canCancel: false,
      previousOrderNumber: OPEN_ORDER.orderNumber,
    });
    expect(mockFetchJson).toHaveBeenCalledTimes(1);
    expect(router.push).toHaveBeenCalledWith({
      pathname: '/oxygen-checkout',
      params: { orderId: other.orderId },
    });
  });
  it('blocks submission when the recheck has no result after cancellation', async () => {
    mockRpc
      .mockResolvedValueOnce({ data: OPEN_ORDER, error: null })
      .mockResolvedValueOnce({ error: null });
    mockFetchJson.mockResolvedValueOnce({ success: true });
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(jest.fn());
    try {
      await expect(
        blockIfOpenOxygenOrderConflict({
          merchantId: 'merchant-1',
          expectedUserId: 'user-1',
          promptChoice: jest.fn().mockResolvedValue('cancel_and_continue'),
        })
      ).resolves.toBe(true);
      expect(alert).toHaveBeenCalledWith(
        expect.any(String),
        expect.stringContaining(OPEN_ORDER.orderNumber)
      );
    } finally {
      alert.mockRestore();
    }
  });
  it('cancels previous order with a 15s deadline and allows continuation', async () => {
    mockRpc.mockResolvedValueOnce({ data: OPEN_ORDER, error: null });
    mockRpc.mockResolvedValueOnce({ data: null, error: null });
    mockFetchJson.mockResolvedValueOnce({ success: true });
    const promptChoice = jest.fn().mockResolvedValue('cancel_and_continue');

    await expect(
      blockIfOpenOxygenOrderConflict({
        merchantId: 'merchant-1',
        expectedUserId: 'user-1',
        promptChoice,
      })
    ).resolves.toBe(false);

    expect(mockFetchJson).toHaveBeenCalledWith({
      method: 'POST',
      path: `/api/storefront/account/orders/${OPEN_ORDER.orderId}/cancel`,
      body: { reason: 'Superseded by a new checkout order' },
      expectedUserId: 'user-1',
      timeoutMs: 15_000,
    });
  });

  it('aborts a stalled open-order RPC at 15s and frees the lock for retry', async () => {
    jest.useFakeTimers();
    const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(jest.fn());
    let capturedSignal: AbortSignal | undefined;

    mockRpc.mockImplementationOnce(() => ({
      abortSignal(signal: AbortSignal) {
        capturedSignal = signal;
        return new Promise(() => {
          // Intentionally never resolves to simulate a stalled network request.
        });
      },
    }));

    const firstAttempt = blockIfOpenOxygenOrderConflict({
      merchantId: 'merchant-1',
      expectedUserId: 'user-1',
      promptChoice: jest.fn(),
    });

    await jest.advanceTimersByTimeAsync(15_000);
    await expect(firstAttempt).resolves.toBe(true);
    expect(capturedSignal?.aborted).toBe(true);
    expect(alertSpy).toHaveBeenCalledWith(
      'Unable to Verify Existing Orders',
      expect.any(String)
    );

    mockRpc.mockResolvedValueOnce({ data: null, error: null });
    await expect(
      blockIfOpenOxygenOrderConflict({
        merchantId: 'merchant-1',
        expectedUserId: 'user-1',
        promptChoice: jest.fn(),
      })
    ).resolves.toBe(false);

    alertSpy.mockRestore();
  });

  it('blocks and frees the lock if cancellation times out or fails', async () => {
    const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(jest.fn());
    mockRpc.mockResolvedValueOnce({ data: OPEN_ORDER, error: null });
    mockFetchJson.mockRejectedValueOnce(new Error('Request timeout'));

    await expect(
      blockIfOpenOxygenOrderConflict({
        merchantId: 'merchant-1',
        expectedUserId: 'user-1',
        promptChoice: jest.fn().mockResolvedValue('cancel_and_continue'),
      })
    ).resolves.toBe(true);

    expect(alertSpy).toHaveBeenCalledWith(
      'Could Not Cancel Previous Order',
      expect.any(String)
    );

    mockRpc.mockResolvedValueOnce({ data: null, error: null });
    await expect(
      blockIfOpenOxygenOrderConflict({
        merchantId: 'merchant-1',
        expectedUserId: 'user-1',
        promptChoice: jest.fn(),
      })
    ).resolves.toBe(false);

    alertSpy.mockRestore();
  });

  it('fails closed without continuing if promptChoice is unavailable', async () => {
    const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(jest.fn());
    mockRpc.mockResolvedValueOnce({ data: OPEN_ORDER, error: null });

    await expect(
      blockIfOpenOxygenOrderConflict({
        merchantId: 'merchant-1',
        expectedUserId: 'user-1',
      })
    ).resolves.toBe(true);

    expect(alertSpy).toHaveBeenCalledWith(
      'Open Oxygen Order Found',
      expect.stringContaining(OPEN_ORDER.orderNumber)
    );
    alertSpy.mockRestore();
  });
});
