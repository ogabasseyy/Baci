import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it } from 'vitest';
import { resolveSegmentRecipients } from './segment-recipients';

function createMockSupabase(fixtures: {
  santaRows?: Array<{ customer_email: string | null }>;
  subscribedRows?: Array<{ email: string }>;
  unsubscribedRows?: Array<{ email: string }>;
  suppressedRows?: Array<{ email: string }>;
  paidOrderRows?: Array<{
    customer_email: string | null;
    customer_name?: string | null;
  }>;
}): SupabaseClient {
  const makePagedChain = <T>(rows: T[]) => {
    const chain = {
      select: () => chain,
      eq: () => chain,
      gte: () => chain,
      not: () => chain,
      is: () => chain,
      or: () => chain,
      order: () => chain,
      range: async (from: number, to: number) => ({
        data: rows.slice(from, to + 1),
        error: null,
      }),
    };
    return chain;
  };

  return {
    from: (table: string) => {
      if (table === 'santa_interactions') {
        return makePagedChain(fixtures.santaRows ?? []);
      }
      if (table === 'newsletter_subscribers') {
        let statusFilter: string | undefined;
        const chain = {
          select: () => chain,
          eq: (column: string, value: string) => {
            if (column === 'status') {
              statusFilter = value;
            }
            return chain;
          },
          order: () => chain,
          range: async (from: number, to: number) => {
            const rows =
              statusFilter === 'unsubscribed'
                ? (fixtures.unsubscribedRows ?? [])
                : (fixtures.subscribedRows ?? []);
            return {
              data: rows.slice(from, to + 1),
              error: null,
            };
          },
        };
        return chain;
      }
      if (table === 'email_suppressions') {
        return makePagedChain(fixtures.suppressedRows ?? []);
      }
      if (table === 'orders') {
        return makePagedChain(fixtures.paidOrderRows ?? []);
      }
      throw new Error(`Unexpected table: ${table}`);
    },
  } as unknown as SupabaseClient;
}

describe('resolveSegmentRecipients', () => {
  it('keeps ordinary subscriber addresses and rejects whitespace or a missing domain dot', async () => {
    const supabase = createMockSupabase({
      subscribedRows: [
        { email: 'alice@example.com' },
        { email: '  Sam@Stores.example  ' },
        { email: 'invalid address@example.com' },
        { email: 'invalid@example' },
      ],
    });

    await expect(
      resolveSegmentRecipients(supabase, 'merchant-1', 'all_active')
    ).resolves.toEqual([
      { email: 'alice@example.com' },
      { email: 'sam@stores.example' },
    ]);
  });

  it('excludes unverified Santa chat emails that lack an active newsletter opt-in', async () => {
    const supabase = createMockSupabase({
      santaRows: [
        { customer_email: 'opted-in@example.com' },
        { customer_email: 'random-third-party@example.com' },
        { customer_email: 'suppressed@example.com' },
      ],
      subscribedRows: [
        { email: 'OPTED-IN@example.com' },
        { email: 'suppressed@example.com' },
      ],
      suppressedRows: [{ email: 'suppressed@example.com' }],
    });

    const result = await resolveSegmentRecipients(
      supabase,
      'merchant-1',
      'santa_wishers'
    );

    expect(result).toEqual([{ email: 'opted-in@example.com' }]);
  });

  it('excludes existing newsletter opt-outs from recent_buyers_2026 even without an email_suppressions row', async () => {
    const supabase = createMockSupabase({
      paidOrderRows: [
        { customer_email: 'buyer-active@example.com', customer_name: 'Ada' },
        {
          customer_email: 'BUYER-OPTOUT@example.com',
          customer_name: 'Chidi',
        },
        {
          customer_email: 'buyer-suppressed@example.com',
          customer_name: 'Tunde',
        },
      ],
      unsubscribedRows: [{ email: 'buyer-optout@example.com' }],
      suppressedRows: [{ email: 'buyer-suppressed@example.com' }],
    });

    const result = await resolveSegmentRecipients(
      supabase,
      'merchant-1',
      'recent_buyers_2026'
    );

    expect(result).toEqual([
      { email: 'buyer-active@example.com', name: 'Ada' },
    ]);
  });

  it('paginates subscribers and suppressions beyond 1,000 rows and excludes paid buyers from santa_granted_unpurchased', async () => {
    const subscribedRows = Array.from({ length: 1205 }, (_, i) => ({
      email: `user${i}@example.com`,
    }));
    const suppressedRows = Array.from({ length: 1005 }, (_, i) => ({
      email: `user${i}@example.com`,
    }));

    const active = await resolveSegmentRecipients(
      createMockSupabase({ subscribedRows, suppressedRows }),
      'merchant-1',
      'all_active'
    );
    expect(active).toHaveLength(200);
    expect(active[0]).toEqual({ email: 'user1005@example.com' });

    const unpurchased = await resolveSegmentRecipients(
      createMockSupabase({
        santaRows: [
          { customer_email: 'bought@example.com' },
          { customer_email: 'still-waiting@example.com' },
        ],
        subscribedRows: [
          { email: 'bought@example.com' },
          { email: 'still-waiting@example.com' },
        ],
        paidOrderRows: [{ customer_email: 'BOUGHT@example.com' }],
      }),
      'merchant-1',
      'santa_granted_unpurchased'
    );
    expect(unpurchased).toEqual([{ email: 'still-waiting@example.com' }]);
  });
});
