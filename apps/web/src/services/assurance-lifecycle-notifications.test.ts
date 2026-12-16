// @vitest-environment node

import type { SupabaseClient } from '@supabase/supabase-js';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  resolveMerchantAssuranceContext,
  sendActivationReminder,
  sendClaimMilestoneNotification,
  sendInspectionStatusNotification,
  sendPolicyIssuedNotification,
} from './assurance-lifecycle-notifications';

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

function makeNotifySupabase(options?: {
  duplicate?: boolean;
  userId?: string;
}) {
  const single = vi
    .fn()
    .mockResolvedValue(
      options?.duplicate
        ? { data: null, error: { code: '23505', message: 'duplicate' } }
        : { data: { id: 'evt-100' }, error: null }
    );
  const maybeSingleEvent = vi
    .fn()
    .mockResolvedValue({ data: null, error: null });
  const eqChainEvent = {
    eq: vi.fn(() => eqChainEvent),
    or: vi.fn(() => eqChainEvent),
    select: vi.fn(() => ({ maybeSingle: maybeSingleEvent })),
  };
  const updateEq = vi.fn().mockResolvedValue({ error: null });
  const insert = vi.fn(() => ({ select: () => ({ single }) }));

  const supabase = {
    from: vi.fn((table: string) => {
      if (table === 'merchants') {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: () =>
                Promise.resolve({
                  data: {
                    business_name: 'Ogabassey',
                    slug: 'ogabassey',
                    email: 'orders@ogabassey.com',
                    support_email: 'support@ogabassey.com',
                  },
                  error: null,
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
      return {
        insert,
        update: vi.fn((patch: { status?: string }) =>
          patch.status === 'pending' ? eqChainEvent : { eq: updateEq }
        ),
      };
    }),
  } as unknown as SupabaseClient;

  return { supabase, updateEq, insert };
}

describe('assurance-lifecycle-notifications', () => {
  const context = {
    merchantId: 'merch-1',
    merchantName: 'Ogabassey',
    assuranceUrl: 'https://ogabassey.com/account/assurance',
    supportEmail: 'support@ogabassey.com',
  };

  beforeEach(() => {
    vi.clearAllMocks();
    mockSendEmail.mockResolvedValue({ success: true });
    mockNotifyCustomer.mockResolvedValue({ sent: 1 });
  });

  it('resolves merchant assurance context URL and support email', async () => {
    const { supabase } = makeNotifySupabase();
    const res = await resolveMerchantAssuranceContext(supabase, 'merch-1');

    expect(res).toMatchObject({
      merchantId: 'merch-1',
      merchantName: 'Ogabassey',
      supportEmail: 'support@ogabassey.com',
    });
    expect(res?.assuranceUrl).toContain('/account/assurance');
  });

  it('dispatches activation reminder over email + push and marks event sent', async () => {
    const { supabase, updateEq } = makeNotifySupabase({ userId: 'user-1' });

    const res = await sendActivationReminder({
      supabase,
      context,
      cadence: 'day_2',
      orderId: 'order-1',
      orderItemId: 'item-1',
      orderNumber: 'ORD-55',
      customerId: 'cust-1',
      customerEmail: 'buyer@example.com',
      customerName: 'Ada Obi',
      deviceLabel: 'iPhone 16 Pro',
    });

    expect(res).toEqual({
      sent: true,
      duplicate: false,
      channel: 'email_and_push',
      eventType: 'activation_reminder_d2',
    });
    expect(mockSendEmail).toHaveBeenCalledTimes(1);
    expect(mockNotifyCustomer).toHaveBeenCalledTimes(1);
    expect(updateEq).toHaveBeenCalledWith('id', 'evt-100');
  });

  it('skips duplicate policy issued notifications cleanly', async () => {
    const { supabase } = makeNotifySupabase({ duplicate: true });

    const res = await sendPolicyIssuedNotification({
      supabase,
      context,
      policyId: 'pol-1',
      customerEmail: 'buyer@example.com',
      policyNumber: 'MCA-10',
      deviceLabel: 'Pixel 9',
    });

    expect(res.duplicate).toBe(true);
    expect(res.sent).toBe(false);
    expect(mockSendEmail).not.toHaveBeenCalled();
  });

  it('sends claim offer milestone email when status is offer_sent', async () => {
    const { supabase } = makeNotifySupabase();

    const res = await sendClaimMilestoneNotification({
      supabase,
      context,
      policyId: 'pol-1',
      status: 'offer_sent',
      stageLabel: 'Offer Sent',
      claimId: 'claim-9',
      customerEmail: 'buyer@example.com',
      policyNumber: 'MCA-10',
      deviceLabel: 'iPhone 16',
    });

    expect(res.sent).toBe(true);
    expect(mockSendEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        subject: 'Claim Settlement Offer Ready (MCA-10)',
      })
    );
  });

  it('uses stable cadence keys for scheduled retakes and eventId keys for webhook retakes', async () => {
    const d2Mock = makeNotifySupabase();
    await sendInspectionStatusNotification({
      supabase: d2Mock.supabase,
      context,
      policyId: 'pol-1',
      mode: 'retake',
      cadenceKey: 'd2',
      customerEmail: 'buyer@example.com',
      policyNumber: 'MCA-10',
      deviceLabel: 'iPhone 16',
    });
    expect(d2Mock.insert).toHaveBeenCalledWith(
      expect.objectContaining({ dedupe_key: 'insp:retake:d2:pol-1' })
    );

    const d5Mock = makeNotifySupabase();
    await sendInspectionStatusNotification({
      supabase: d5Mock.supabase,
      context,
      policyId: 'pol-1',
      mode: 'retake',
      cadenceKey: 'd5',
      customerEmail: 'buyer@example.com',
      policyNumber: 'MCA-10',
      deviceLabel: 'iPhone 16',
    });
    expect(d5Mock.insert).toHaveBeenCalledWith(
      expect.objectContaining({ dedupe_key: 'insp:retake:d5:pol-1' })
    );

    const whMock = makeNotifySupabase();
    await sendInspectionStatusNotification({
      supabase: whMock.supabase,
      context,
      policyId: 'pol-1',
      mode: 'retake',
      cadenceKey: 'webhook',
      eventId: 'evt-9',
      customerEmail: 'buyer@example.com',
      policyNumber: 'MCA-10',
      deviceLabel: 'iPhone 16',
    });
    expect(whMock.insert).toHaveBeenCalledWith(
      expect.objectContaining({
        dedupe_key: 'insp:retake:webhook:pol-1:evt-9',
      })
    );
  });
});
