import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { NotificationSendResult } from '@/lib/expo-push';
import { order } from './order-sync.test-helpers';
import { createJumiaOrderNotifier } from './order-sync-operations';

describe('Jumia order sync notifier', () => {
  const notifyMerchant = vi.fn();
  const notifySyncedJumiaOrder = createJumiaOrderNotifier(notifyMerchant);

  beforeEach(() => {
    notifyMerchant.mockReset();
  });

  it('returns the notification result when delivery has no sent count', async () => {
    notifyMerchant.mockResolvedValue(undefined);

    await expect(
      notifySyncedJumiaOrder('merchant-1', order, 'baci-order-1')
    ).resolves.toEqual({ sent: 0, failed: 0, errors: [] });
  });

  it('returns the notification result when delivery sends a push', async () => {
    const notificationResult: NotificationSendResult = {
      sent: 1,
      failed: 0,
      errors: [],
    };
    notifyMerchant.mockResolvedValue(notificationResult);

    await expect(
      notifySyncedJumiaOrder('merchant-1', order, 'baci-order-1')
    ).resolves.toEqual(notificationResult);
  });

  it('forwards token exclusions for partial-delivery retries', async () => {
    notifyMerchant.mockResolvedValue({
      sent: 1,
      failed: 0,
      errors: [],
    });

    await notifySyncedJumiaOrder('merchant-1', order, 'baci-order-1', {
      excludeTokens: ['token-a'],
    });

    expect(notifyMerchant).toHaveBeenCalledWith(
      'merchant-1',
      expect.any(String),
      expect.any(String),
      expect.objectContaining({ jumia_order_id: order.id }),
      'orders',
      { excludeTokens: ['token-a'] }
    );
  });

  it('propagates notification delivery errors', async () => {
    notifyMerchant.mockRejectedValue(new Error('Push service down'));

    await expect(
      notifySyncedJumiaOrder('merchant-1', order, 'baci-order-1')
    ).rejects.toThrow('Push service down');
  });
});
