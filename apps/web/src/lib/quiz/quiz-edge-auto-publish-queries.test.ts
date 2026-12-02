import { describe, expect, it, vi } from 'vitest';
import type { UntypedTableClient } from './quiz-edge-auto-publish-mapper';
import { fetchFinalizedEdgeEventsPage } from './quiz-edge-auto-publish-queries';

describe('quiz-edge-auto-publish-queries', () => {
  it('queries completed and cancelled edge events ordered by updated_at and id with composite cursor', async () => {
    const calls: string[] = [];
    const builder = {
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
    const untyped: UntypedTableClient = {
      from: () => ({ select: () => builder }),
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
    expect(calls).toContain(
      'or:updated_at.gt.2026-12-01T09:15:00.000Z,and(updated_at.eq.2026-12-01T09:15:00.000Z,id.gt.evt-1)'
    );
  });
});
