// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockSendEmail = vi.fn();
const mockNotifyCustomer = vi.fn();

vi.mock('@/lib/zeptomail', () => ({
  sendEmail: (...args: unknown[]) => mockSendEmail(...args),
}));

vi.mock('@/lib/expo-push', () => ({
  notifyCustomer: (...args: unknown[]) => mockNotifyCustomer(...args),
}));

vi.mock('@/lib/logger', () => ({
  logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn() },
}));

import { notifyLegacyPolicyholders } from './insurance-legacy-notify';
import { makeLegacyNotifySupabaseMock } from './insurance-legacy-notify.test-support';

describe('insurance-legacy-notify service retry handling', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('releases claim when sendEmail returns failure or throws so the customer can be retried', async () => {
    const releasedPatches: Array<{
      id: string;
      patch: { legacy_linked_notified_at: string | null };
    }> = [];
    mockSendEmail
      .mockResolvedValueOnce({ success: false })
      .mockRejectedValueOnce(new Error('SMTP timeout'));

    const supabase = makeLegacyNotifySupabaseMock({
      candidates: [
        {
          id: 'pol-email-fails',
          customer_id: null,
          customer_name: 'Bola',
          customer_email: 'bola@example.com',
          mycover_policy_number: 'MCA-2',
          policy_expiry_date: '2027-09-01T00:00:00Z',
          items_insured: { product_name: 'iPhone 16' },
        },
        {
          id: 'pol-throws',
          customer_id: null,
          customer_name: 'Chidi',
          customer_email: 'chidi@example.com',
          mycover_policy_number: 'MCA-3',
          policy_expiry_date: '2027-09-01T00:00:00Z',
          items_insured: { product_name: 'MacBook Air' },
        },
      ],
      releasedPatches,
    });

    const summary = await notifyLegacyPolicyholders({
      supabase,
      merchantId: 'merch-1',
      storeUrl: 'https://ogabassey.com',
      merchantName: 'Ogabassey',
    });

    expect(summary).toEqual({
      candidates: 2,
      emailed: 0,
      pushed: 0,
      failed: 2,
    });
    expect(releasedPatches).toEqual([
      { id: 'pol-email-fails', patch: { legacy_linked_notified_at: null } },
      { id: 'pol-throws', patch: { legacy_linked_notified_at: null } },
    ]);
  });
});
