// @vitest-environment node

import type { SupabaseClient } from '@supabase/supabase-js';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  claimAssuranceLifecycleEvent,
  finalizeAssuranceLifecycleEvent,
} from './assurance-lifecycle-events';

vi.mock('@/lib/logger', () => ({
  logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn() },
}));

describe('assurance-lifecycle-events', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('claims a new lifecycle event slot on insert success', async () => {
    const single = vi.fn().mockResolvedValue({
      data: { id: 'evt-1' },
      error: null,
    });
    const supabase = {
      from: vi.fn(() => ({
        insert: vi.fn(() => ({ select: vi.fn(() => ({ single })) })),
      })),
    } as unknown as SupabaseClient;

    const result = await claimAssuranceLifecycleEvent(supabase, {
      merchantId: 'merch-1',
      policyId: 'pol-1',
      eventType: 'policy_issued_notified',
      dedupeKey: 'issued:pol-1',
      channel: 'email_and_push',
      recipientEmail: 'ada@example.com',
    });

    expect(result).toEqual({ claimed: true, id: 'evt-1' });
  });

  it('returns duplicate=true when 23505 hits an already-sent event', async () => {
    const single = vi.fn().mockResolvedValue({
      data: null,
      error: { code: '23505', message: 'duplicate' },
    });
    const maybeSingle = vi.fn().mockResolvedValue({ data: null, error: null });
    const orSpy = vi.fn();
    const updateChain = {
      eq: vi.fn(() => updateChain),
      or: vi.fn((expr: string) => {
        orSpy(expr);
        return updateChain;
      }),
      select: vi.fn(() => ({ maybeSingle })),
    };
    const supabase = {
      from: vi.fn(() => ({
        insert: vi.fn(() => ({ select: vi.fn(() => ({ single })) })),
        update: vi.fn(() => updateChain),
      })),
    } as unknown as SupabaseClient;

    const result = await claimAssuranceLifecycleEvent(supabase, {
      merchantId: 'merch-1',
      eventType: 'policy_issued_notified',
      dedupeKey: 'issued:pol-1',
      channel: 'email',
    });

    expect(result).toEqual({ claimed: false, duplicate: true });
    expect(orSpy.mock.calls[0]?.[0]).toMatch(
      /^status\.eq\.failed,and\(status\.eq\.pending,updated_at\.lt\..+\)$/
    );
  });

  it('reclaims a previously failed or stale-pending slot with the same dedupe_key', async () => {
    const single = vi.fn().mockResolvedValue({
      data: null,
      error: { code: '23505', message: 'duplicate' },
    });
    const maybeSingle = vi
      .fn()
      .mockResolvedValue({ data: { id: 'evt-retry' }, error: null });
    const orSpy = vi.fn();
    const updateChain = {
      eq: vi.fn(() => updateChain),
      or: vi.fn((expr: string) => {
        orSpy(expr);
        return updateChain;
      }),
      select: vi.fn(() => ({ maybeSingle })),
    };
    const supabase = {
      from: vi.fn(() => ({
        insert: vi.fn(() => ({ select: vi.fn(() => ({ single })) })),
        update: vi.fn(() => updateChain),
      })),
    } as unknown as SupabaseClient;

    const result = await claimAssuranceLifecycleEvent(supabase, {
      merchantId: 'merch-1',
      eventType: 'inspection_reminder_d2',
      dedupeKey: 'insp:d2:pol-1',
      channel: 'email_and_push',
    });

    expect(result).toEqual({ claimed: true, id: 'evt-retry' });
    expect(orSpy.mock.calls[0]?.[0]).toMatch(
      /^status\.eq\.failed,and\(status\.eq\.pending,updated_at\.lt\..+\)$/
    );
  });

  it('updates lifecycle event status and channel cleanly', async () => {
    const eq = vi.fn().mockResolvedValue({ error: null });
    const update = vi.fn(() => ({ eq }));
    const supabase = {
      from: vi.fn(() => ({ update })),
    } as unknown as SupabaseClient;

    await finalizeAssuranceLifecycleEvent(supabase, 'evt-1', 'sent', {
      channel: 'email_and_push',
    });

    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({
        status: 'sent',
        channel: 'email_and_push',
      })
    );
    expect(eq).toHaveBeenCalledWith('id', 'evt-1');
  });
});
