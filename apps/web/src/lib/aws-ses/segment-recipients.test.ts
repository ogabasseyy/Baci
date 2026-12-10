import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it } from 'vitest';
import { resolveSegmentRecipients } from './segment-recipients';

function createMockSupabase(fixtures: {
  santaRows?: Array<{ customer_email: string | null }>;
  subscribedRows?: Array<{ email: string }>;
  suppressedRows?: Array<{ email: string }>;
}): SupabaseClient {
  return {
    from: (table: string) => {
      if (table === 'santa_interactions') {
        const chain = {
          select: () => chain,
          eq: () => chain,
          not: () => chain,
          is: () => chain,
          order: () => chain,
          limit: async () => ({
            data: fixtures.santaRows ?? [],
            error: null,
          }),
        };
        return chain;
      }
      if (table === 'newsletter_subscribers') {
        const chain = {
          select: () => chain,
          eq: () => chain,
          range: async (from: number, to: number) => ({
            data: (fixtures.subscribedRows ?? []).slice(from, to + 1),
            error: null,
          }),
        };
        return chain;
      }
      if (table === 'email_suppressions') {
        const chain = {
          select: () => chain,
          or: async () => ({
            data: fixtures.suppressedRows ?? [],
            error: null,
          }),
        };
        return chain;
      }
      throw new Error(`Unexpected table: ${table}`);
    },
  } as unknown as SupabaseClient;
}

describe('resolveSegmentRecipients', () => {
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
});
