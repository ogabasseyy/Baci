import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';
import { isEmailSuppressed, recordEmailSuppression } from './email-suppression';

describe('email-suppression', () => {
  it('returns true when a matching merchant or global suppression row exists', async () => {
    const limitMock = vi.fn().mockResolvedValue({
      data: [{ id: 'sup-1' }],
      error: null,
    });
    const orMock = vi.fn().mockReturnValue({ limit: limitMock });
    const eqMock = vi.fn().mockReturnValue({ or: orMock });
    const selectMock = vi.fn().mockReturnValue({ eq: eqMock });

    const supabase = {
      from: vi.fn().mockReturnValue({ select: selectMock }),
    } as unknown as SupabaseClient;

    const result = await isEmailSuppressed(
      '  Customer@Example.com ',
      'merchant-1',
      supabase
    );

    expect(result).toBe(true);
    expect(eqMock).toHaveBeenCalledWith('email', 'customer@example.com');
    expect(orMock).toHaveBeenCalledWith(
      'merchant_id.eq.merchant-1,merchant_id.is.null'
    );
  });

  it('blocks delivery when no suppression client is provided', async () => {
    const result = await isEmailSuppressed(
      'customer@example.com',
      'merchant-1'
    );
    expect(result).toBe(true);
  });

  it('stops dispatch on a failed suppression read', async () => {
    const db = {
      from: () => {
        throw new Error('offline');
      },
    } as unknown as SupabaseClient;
    await expect(
      isEmailSuppressed('test@example.org', 'merchant-1', db)
    ).rejects.toThrow(/suppression/i);
  });

  it('inserts a new suppression row when none exists', async () => {
    const insertMock = vi.fn().mockResolvedValue({ error: null });
    const maybeSingleMock = vi.fn().mockResolvedValue({
      data: null,
      error: null,
    });
    const secondEq = vi.fn().mockReturnValue({ maybeSingle: maybeSingleMock });
    const firstEq = vi.fn().mockReturnValue({ eq: secondEq });
    const selectMock = vi.fn().mockReturnValue({ eq: firstEq });

    const supabase = {
      from: vi.fn().mockReturnValue({
        select: selectMock,
        insert: insertMock,
      }),
    } as unknown as SupabaseClient;

    const res = await recordEmailSuppression({
      email: 'Bounce@Example.com',
      merchantId: 'merchant-1',
      reason: 'hard_bounce',
      source: 'aws_ses_sns',
      supabase,
    });

    expect(res).toEqual({ recorded: true });
    expect(insertMock).toHaveBeenCalledWith(
      expect.objectContaining({
        email: 'bounce@example.com',
        merchant_id: 'merchant-1',
        reason: 'hard_bounce',
        source: 'aws_ses_sns',
      })
    );
  });

  it('preserves permanent hard_bounce suppression when unsubscribe runs later', async () => {
    const updateMock = vi.fn();
    const supabase = {
      from: vi.fn().mockReturnValue({
        select: () => ({
          eq: () => ({
            eq: () => ({
              maybeSingle: async () => ({
                data: { id: 'sup-1', reason: 'hard_bounce' },
                error: null,
              }),
            }),
          }),
        }),
        update: updateMock,
      }),
    } as unknown as SupabaseClient;

    const res = await recordEmailSuppression({
      email: 'bounce@example.com',
      merchantId: 'merchant-1',
      reason: 'unsubscribed',
      source: 'one_click_unsubscribe',
      supabase,
    });

    expect(res).toEqual({ recorded: true });
    expect(updateMock).not.toHaveBeenCalled();
  });
  it('guards the unsubscribe write against a concurrently upgraded reason', async () => {
    let reason = 'unsubscribed';
    const filterReason = vi.fn(async (_column: string, expected: string) => {
      if (reason === expected) reason = 'unsubscribed';
      return { error: null };
    });
    const supabase = {
      from: () => ({
        select: () => ({
          eq: () => ({
            eq: () => ({
              maybeSingle: async () => {
                const data = { id: 'sup-1', reason };
                reason = 'hard_bounce';
                return { data, error: null };
              },
            }),
          }),
        }),
        update: () => ({ eq: () => ({ eq: filterReason }) }),
      }),
    } as unknown as SupabaseClient;

    const result = await recordEmailSuppression({
      email: 'bounce@example.com',
      merchantId: 'merchant-1',
      reason: 'unsubscribed',
      supabase,
    });
    expect(result).toEqual({ recorded: true });
    expect(filterReason).toHaveBeenCalledWith('reason', 'unsubscribed');
    expect(reason).toBe('hard_bounce');
  });
});
