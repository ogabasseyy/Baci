// @vitest-environment node

import type { SupabaseClient } from '@supabase/supabase-js';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  deliverLifecycleNotification,
  resolveMerchantAssuranceContext,
} from './assurance-lifecycle-delivery';

const mockSendEmail = vi.fn();
const mockNotifyCustomer = vi.fn();
const mockClaimEvent = vi.fn();
const mockFinalizeEvent = vi.fn();

vi.mock('@/lib/zeptomail', () => ({
  sendEmail: (...args: unknown[]) => mockSendEmail(...args),
}));

vi.mock('@/lib/expo-push', () => ({
  notifyCustomer: (...args: unknown[]) => mockNotifyCustomer(...args),
}));

vi.mock('@/lib/logger', () => ({
  logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn() },
}));

vi.mock('./assurance-lifecycle-events', () => ({
  claimAssuranceLifecycleEvent: (...args: unknown[]) => mockClaimEvent(...args),
  finalizeAssuranceLifecycleEvent: (...args: unknown[]) =>
    mockFinalizeEvent(...args),
}));

function makeDeliverySupabase(options?: {
  merchant?: Record<string, unknown> | null;
  merchantError?: boolean;
  userId?: string | null;
}) {
  return {
    from: vi.fn((table: string) => {
      if (table === 'merchants') {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: () =>
                Promise.resolve({
                  data:
                    options?.merchant === undefined
                      ? {
                          business_name: 'Ogabassey',
                          slug: 'ogabassey',
                          email: 'orders@ogabassey.com',
                          support_email: 'support@ogabassey.com',
                        }
                      : options.merchant,
                  error: options?.merchantError
                    ? { message: 'db error' }
                    : null,
                }),
            }),
          }),
        };
      }
      if (table === 'customers') {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: () =>
                Promise.resolve({
                  data: options?.userId ? { user_id: options.userId } : null,
                  error: null,
                }),
            }),
          }),
        };
      }
      return {};
    }),
  } as unknown as SupabaseClient;
}

describe('assurance-lifecycle-delivery', () => {
  const context = {
    merchantId: 'merch-1',
    merchantName: 'Ogabassey',
    assuranceUrl: 'https://ogabassey.com/account/assurance',
    supportEmail: 'support@ogabassey.com',
  };

  const baseParams = {
    context,
    policyId: 'pol-1',
    orderId: 'ord-1',
    eventType: 'policy_issued_notified' as const,
    dedupeKey: 'issued:pol-1',
    customerId: 'cust-1',
    recipientEmail: 'buyer@example.com',
    recipientName: 'Ada Obi',
    subject: 'Policy Issued',
    htmlContent: '<p>Hello</p>',
    textContent: 'Hello',
    pushTitle: 'Policy Active',
    pushBody: 'Your policy is active.',
    pushData: { policyId: 'pol-1' },
  };

  beforeEach(() => {
    vi.clearAllMocks();
    mockClaimEvent.mockResolvedValue({ claimed: true, id: 'evt-1' });
    mockFinalizeEvent.mockResolvedValue(undefined);
    mockSendEmail.mockResolvedValue({ success: true });
    mockNotifyCustomer.mockResolvedValue({ sent: 1 });
  });

  it('resolves merchant assurance context and returns null on missing or errored merchant', async () => {
    const ok = await resolveMerchantAssuranceContext(
      makeDeliverySupabase(),
      'merch-1'
    );
    expect(ok).toMatchObject({
      merchantId: 'merch-1',
      merchantName: 'Ogabassey',
      supportEmail: 'support@ogabassey.com',
    });
    expect(ok?.assuranceUrl).toContain('/account/assurance');

    expect(
      await resolveMerchantAssuranceContext(
        makeDeliverySupabase({ merchant: null }),
        'merch-missing'
      )
    ).toBeNull();
    expect(
      await resolveMerchantAssuranceContext(
        makeDeliverySupabase({ merchantError: true }),
        'merch-err'
      )
    ).toBeNull();
  });

  it('delivers email + push cleanly and finalizes status as sent', async () => {
    const res = await deliverLifecycleNotification({
      ...baseParams,
      supabase: makeDeliverySupabase({ userId: 'user-1' }),
    });

    expect(res).toEqual({
      sent: true,
      duplicate: false,
      channel: 'email_and_push',
      eventType: 'policy_issued_notified',
    });
    expect(mockFinalizeEvent).toHaveBeenCalledWith(
      expect.anything(),
      'evt-1',
      'sent',
      { channel: 'email_and_push' }
    );
  });

  it('handles partial success when email fails but push succeeds', async () => {
    mockSendEmail.mockResolvedValue({ success: false });

    const res = await deliverLifecycleNotification({
      ...baseParams,
      supabase: makeDeliverySupabase({ userId: 'user-1' }),
    });

    expect(res).toEqual({
      sent: true,
      duplicate: false,
      channel: 'push',
      eventType: 'policy_issued_notified',
    });
    expect(mockFinalizeEvent).toHaveBeenCalledWith(
      expect.anything(),
      'evt-1',
      'sent',
      { channel: 'push' }
    );
  });

  it('handles partial success when email succeeds but push throws', async () => {
    mockNotifyCustomer.mockRejectedValue(new Error('push down'));

    const res = await deliverLifecycleNotification({
      ...baseParams,
      supabase: makeDeliverySupabase({ userId: 'user-1' }),
    });

    expect(res).toEqual({
      sent: true,
      duplicate: false,
      channel: 'email',
      eventType: 'policy_issued_notified',
    });
    expect(mockFinalizeEvent).toHaveBeenCalledWith(
      expect.anything(),
      'evt-1',
      'sent',
      { channel: 'email' }
    );
  });

  it('marks the lifecycle event failed when both email and push fail', async () => {
    mockSendEmail.mockRejectedValue(new Error('smtp down'));
    mockNotifyCustomer.mockResolvedValue({ sent: 0 });

    const res = await deliverLifecycleNotification({
      ...baseParams,
      supabase: makeDeliverySupabase({ userId: 'user-1' }),
    });

    expect(res).toEqual({
      sent: false,
      duplicate: false,
      channel: 'email_and_push',
      eventType: 'policy_issued_notified',
    });
    expect(mockFinalizeEvent).toHaveBeenCalledWith(
      expect.anything(),
      'evt-1',
      'failed',
      { channel: 'email_and_push' }
    );
  });

  it('skips claiming when customer has neither email nor userId, and skips delivery on duplicates', async () => {
    const noChannel = await deliverLifecycleNotification({
      ...baseParams,
      recipientEmail: '   ',
      customerId: null,
      supabase: makeDeliverySupabase(),
    });
    expect(noChannel).toEqual({
      sent: false,
      duplicate: false,
      channel: 'system',
      eventType: 'policy_issued_notified',
    });
    expect(mockClaimEvent).not.toHaveBeenCalled();

    mockClaimEvent.mockResolvedValue({ claimed: false, duplicate: true });
    const dup = await deliverLifecycleNotification({
      ...baseParams,
      supabase: makeDeliverySupabase(),
    });
    expect(dup).toEqual({
      sent: false,
      duplicate: true,
      channel: 'email',
      eventType: 'policy_issued_notified',
    });
    expect(mockSendEmail).not.toHaveBeenCalled();
  });
});
