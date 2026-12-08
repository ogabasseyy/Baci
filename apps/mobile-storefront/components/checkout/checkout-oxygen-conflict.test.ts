import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { router } from 'expo-router';
import { Alert } from 'react-native';
import { blockIfOpenOxygenOrderConflict } from './checkout-oxygen-conflict';

const mockRpc = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockFetchJson = jest.fn<(...args: unknown[]) => Promise<unknown>>();

jest.mock('expo-router', () => ({
  router: { push: jest.fn() },
}));
jest.mock('@/lib/oxygen-mobile-profile', () => ({
  getOxygenMobileProfile: () => ({ environment: 'production' }),
}));
jest.mock('@/lib/supabase', () => ({
  supabase: { rpc: (...args: unknown[]) => mockRpc(...args) },
}));
jest.mock('@/lib/storefront-customer-api-client', () => ({
  createStorefrontCustomerApiClient: () => ({
    fetchJson: (...args: unknown[]) => mockFetchJson(...args),
  }),
}));

const OPEN_ORDER = {
  orderId: '11111111-1111-4111-8111-111111111111',
  orderNumber: 'ORD-261207-00QR-5',
  total: 250000,
  currency: 'NGN',
  stage: null,
  canCancel: true,
};

describe('blockIfOpenOxygenOrderConflict', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('allows checkout when no open Oxygen order exists', async () => {
    mockRpc.mockResolvedValue({ data: null, error: null });

    await expect(
      blockIfOpenOxygenOrderConflict({
        merchantId: 'merchant-1',
        expectedUserId: 'user-1',
      })
    ).resolves.toBe(false);
    expect(mockRpc).toHaveBeenCalledWith('get_open_oxygen_checkout_order', {
      p_merchant_id: 'merchant-1',
      p_environment: 'production',
    });
  });

  it('pushes existing Oxygen checkout and blocks duplicate when Resume is tapped', async () => {
    mockRpc.mockResolvedValue({ data: OPEN_ORDER, error: null });
    const alertSpy = jest
      .spyOn(Alert, 'alert')
      .mockImplementation((_t, _m, buttons) => {
        buttons?.find((b) => b.text === 'Resume Existing Order')?.onPress?.();
      });

    await expect(
      blockIfOpenOxygenOrderConflict({
        merchantId: 'merchant-1',
        expectedUserId: 'user-1',
      })
    ).resolves.toBe(true);
    expect(router.push).toHaveBeenCalledWith({
      pathname: '/oxygen-checkout',
      params: { orderId: OPEN_ORDER.orderId },
    });
    alertSpy.mockRestore();
  });

  it('cancels previous order and allows continuation when Cancel Previous is tapped', async () => {
    mockRpc.mockResolvedValue({ data: OPEN_ORDER, error: null });
    mockFetchJson.mockResolvedValue({ success: true, cancelled: true });
    const alertSpy = jest
      .spyOn(Alert, 'alert')
      .mockImplementation((_t, _m, buttons) => {
        buttons
          ?.find((b) => b.text === 'Cancel Previous & Continue')
          ?.onPress?.();
      });

    await expect(
      blockIfOpenOxygenOrderConflict({
        merchantId: 'merchant-1',
        expectedUserId: 'user-1',
      })
    ).resolves.toBe(false);
    expect(mockFetchJson).toHaveBeenCalledWith({
      method: 'POST',
      path: `/api/storefront/account/orders/${OPEN_ORDER.orderId}/cancel`,
      body: { reason: 'Superseded by a new checkout order' },
      expectedUserId: 'user-1',
    });
    alertSpy.mockRestore();
  });

  it('fails closed on RPC error, thrown exception, or malformed payload', async () => {
    const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});

    mockRpc.mockResolvedValueOnce({
      data: null,
      error: { message: 'timeout' },
    });
    await expect(
      blockIfOpenOxygenOrderConflict({
        merchantId: 'merchant-1',
        expectedUserId: 'user-1',
      })
    ).resolves.toBe(true);

    mockRpc.mockRejectedValueOnce(new Error('network error'));
    await expect(
      blockIfOpenOxygenOrderConflict({
        merchantId: 'merchant-1',
        expectedUserId: 'user-1',
      })
    ).resolves.toBe(true);

    mockRpc.mockResolvedValueOnce({
      data: { orderId: 'bad-id' },
      error: null,
    });
    await expect(
      blockIfOpenOxygenOrderConflict({
        merchantId: 'merchant-1',
        expectedUserId: 'user-1',
      })
    ).resolves.toBe(true);

    expect(alertSpy).toHaveBeenCalledTimes(3);
    alertSpy.mockRestore();
  });

  it('blocks concurrent duplicate conflict checks while one check is active', async () => {
    let resolveRpc!: (value: { data: null; error: null }) => void;
    mockRpc.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveRpc = resolve;
      })
    );

    const p1 = blockIfOpenOxygenOrderConflict({
      merchantId: 'merchant-concurrent',
      expectedUserId: 'user-1',
    });
    const p2 = blockIfOpenOxygenOrderConflict({
      merchantId: 'merchant-concurrent',
      expectedUserId: 'user-1',
    });

    await expect(p2).resolves.toBe(true);
    resolveRpc({ data: null, error: null });
    await expect(p1).resolves.toBe(false);
    expect(mockRpc).toHaveBeenCalledTimes(1);
  });
});
