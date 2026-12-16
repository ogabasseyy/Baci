import { vi } from 'vitest';
import { createClient } from '@/lib/supabase/server';

export const MERCHANT_ID = '55555555-5555-4555-8555-555555555555';

function getMockQuestionCount(row: unknown) {
  if (!row || typeof row !== 'object') return 0;
  const { quiz_question_slots: slots } = row as {
    quiz_question_slots?: unknown;
  };
  if (!Array.isArray(slots)) return 0;

  return slots.filter((slot) => {
    if (!slot || typeof slot !== 'object') return false;
    const { active, quiz_question_variants: variants } = slot as {
      active?: boolean;
      quiz_question_variants?: Array<{ active?: boolean }> | null;
    };
    return (
      active === true &&
      Array.isArray(variants) &&
      variants.some((variant) => variant.active === true)
    );
  }).length;
}

function getMockQuestionCountsByEventId(
  selectResults: Array<{ data: unknown; error: unknown }>
) {
  const counts = new Map<string, number>();
  for (const result of selectResults) {
    if (!Array.isArray(result.data)) continue;
    for (const row of result.data) {
      if (!row || typeof row !== 'object') continue;
      const id = (row as { id?: unknown }).id;
      if (typeof id === 'string') {
        counts.set(id, getMockQuestionCount(row));
      }
    }
  }
  return counts;
}

export function mockAuthenticatedSupabase({
  customerResult = { data: { id: 'customer-1' }, error: null },
  merchantResult = { data: { id: MERCHANT_ID }, error: null },
  questionCountResult,
  selectResult = { data: null, error: null },
  user = { id: 'user-1' },
}: {
  customerResult?: { data: unknown; error: unknown };
  merchantResult?: { data: unknown; error: unknown };
  questionCountResult?: { data: unknown; error: unknown };
  selectResult?:
    | { data: unknown; error: unknown }
    | Array<{ data: unknown; error: unknown }>;
  user?: { id: string } | null;
} = {}) {
  const selectResults = Array.isArray(selectResult)
    ? [...selectResult]
    : [selectResult];
  const defaultQuestionCounts = getMockQuestionCountsByEventId(selectResults);
  const customerBuilder = {
    eq: vi.fn(() => customerBuilder),
    limit: vi.fn(() => customerBuilder),
    maybeSingle: vi.fn().mockResolvedValue(customerResult),
    order: vi.fn(() => customerBuilder),
    select: vi.fn(() => customerBuilder),
  };
  const merchantBuilder = {
    eq: vi.fn(() => merchantBuilder),
    maybeSingle: vi.fn().mockResolvedValue(merchantResult),
    select: vi.fn(() => merchantBuilder),
  };
  const listPage = vi.fn((_args: unknown) =>
    Promise.resolve(selectResults.shift() ?? { data: [], error: null })
  );
  const from = vi.fn((table: string) => {
    if (table === 'customers') return customerBuilder;
    if (table === 'merchants') return merchantBuilder;
    throw new Error('Shoppers cannot SELECT restricted quiz columns');
  });
  const rpc = vi
    .fn()
    .mockImplementation(
      (_functionName: string, args?: { p_event_ids?: unknown }) => {
        if (_functionName === 'list_customer_legacy_quiz_events') {
          return listPage(args);
        }
        if (questionCountResult) return Promise.resolve(questionCountResult);
        const eventIds = Array.isArray(args?.p_event_ids)
          ? args.p_event_ids
          : [];
        return Promise.resolve({
          data: eventIds.map((eventId) => ({
            event_id: eventId,
            question_count:
              typeof eventId === 'string'
                ? (defaultQuestionCounts.get(eventId) ?? 0)
                : 0,
          })),
          error: null,
        });
      }
    );
  const supabase = {
    auth: {
      getUser: vi.fn().mockResolvedValue({
        data: { user },
        error: null,
      }),
    },
    from,
    rpc,
  };

  vi.mocked(createClient).mockResolvedValue(supabase as never);

  return { customerBuilder, from, merchantBuilder, listPage, supabase };
}
