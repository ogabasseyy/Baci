import { describe, expect, it, vi } from 'vitest';
import type { UntypedTableClient } from './quiz-edge-auto-publish-mapper';
import {
  fetchEventPrivacySuppressionIds,
  fetchFinalizedEdgeEventsPage,
} from './quiz-edge-auto-publish-queries';

describe('quiz-edge-auto-publish-queries', () => {
  it.each([
    [false, 'quiz_leaderboard_identity_suppressions'],
    [true, 'quiz_edge_effective_identity_suppressions'],
  ])('reads the appropriate event suppression source for manifest=%s', async (manifestSettlement, table) => {
    const query = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      order: vi.fn().mockReturnThis(),
      range: vi.fn().mockResolvedValue({
        data: [{ attempt_id: 'suppressed-attempt' }],
        error: null,
      }),
    };
    const from = vi.fn().mockReturnValue(query);
    await expect(
      fetchEventPrivacySuppressionIds({
        client: { from } as never,
        eventId: 'event',
        manifestSettlement,
      })
    ).resolves.toEqual({ ok: true, ids: new Set(['suppressed-attempt']) });
    expect(from).toHaveBeenCalledExactlyOnceWith(table);
    expect(query.eq).toHaveBeenCalledExactlyOnceWith('event_id', 'event');
  });

  it('queries completed and cancelled edge events ordered by updated_at and id with composite cursor', async () => {
    const calls: string[] = [];
    const builder = {
      abortSignal: vi.fn(() => builder),
      eq(col: string, val: unknown) {
        calls.push(`eq:${col}=${String(val)}`);
        return builder;
      },
      in(col: string, vals: readonly unknown[]) {
        calls.push(`in:${col}=${vals.join(',')}`);
        return builder;
      },
      gt(col: string, val: unknown) {
        calls.push(`gt:${col}=${String(val)}`);
        return builder;
      },
      gte(col: string, val: unknown) {
        calls.push(`gte:${col}=${String(val)}`);
        return builder;
      },
      or(expr: string) {
        calls.push(`or:${expr}`);
        return builder;
      },
      order(col: string, opts: { ascending: boolean }) {
        calls.push(`order:${col}:${opts.ascending ? 'asc' : 'desc'}`);
        return builder;
      },
      limit: vi.fn(async (n: number) => {
        calls.push(`limit:${n}`);
        return { data: [], error: null };
      }),
      range: vi.fn(async () => ({ data: [], error: null })),
    };
    const select = vi.fn(() => builder);
    const untyped: UntypedTableClient = {
      from: () => ({ select }),
    };

    await fetchFinalizedEdgeEventsPage(
      untyped,
      '2026-11-24T00:00:00.000Z',
      '2026-12-01T09:15:00.000Z|evt-1',
      25
    );

    expect(calls).toContain('in:status=completed,cancelled');
    expect(calls).toContain('order:updated_at:asc');
    expect(calls).toContain('order:id:asc');
    const retained =
      'ends_at.gte.2026-11-24T00:00:00.000Z,and(admission_settlement_version.eq.v2_edge_manifest,edge_persisted_close_at.gte.2026-11-24T00:00:00.000Z)';
    expect(calls).toContain(
      `or:and(or(${retained}),or(updated_at.gt.2026-12-01T09:15:00.000Z,and(updated_at.eq.2026-12-01T09:15:00.000Z,id.gt.evt-1)))`
    );
    calls.length = 0;
    await fetchFinalizedEdgeEventsPage(
      untyped,
      '2026-11-24T00:00:00.000Z',
      null,
      25
    );
    expect(calls).toContain(`or:${retained}`);

    const signal = AbortSignal.timeout(1_000);
    await fetchFinalizedEdgeEventsPage(
      untyped,
      '2026-11-24T00:00:00.000Z',
      null,
      1,
      signal
    );
    expect(select).toHaveBeenLastCalledWith('id');
    expect(builder.abortSignal).toHaveBeenCalledWith(signal);
    expect(builder.limit).toHaveBeenLastCalledWith(1);
  });
});
