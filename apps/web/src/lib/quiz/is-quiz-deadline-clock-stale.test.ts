import type { SupabaseClient } from '@supabase/supabase-js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { logger } from '@/lib/logger';
import type { Database } from '@/types/supabase';
import { isQuizDeadlineClockStale } from './is-quiz-deadline-clock-stale';

vi.mock('@/lib/logger', () => ({
  logger: { warn: vi.fn() },
}));

const NOW = new Date('2026-11-29T00:00:00.000Z');
const secondsAgo = (seconds: number) =>
  new Date(NOW.getTime() - seconds * 1000).toISOString();

const maybeSingle = vi.fn();
const eq = vi.fn(() => ({ maybeSingle }));
const select = vi.fn(() => ({ eq }));
const from = vi.fn(() => ({ select }));
const client = { from } as unknown as SupabaseClient<Database>;

function reportsAt(lastRunAt: string) {
  maybeSingle.mockResolvedValue({
    data: { last_run_at: lastRunAt },
    error: null,
  });
}

describe('isQuizDeadlineClockStale', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('reads only the last run time from the clock health row', async () => {
    reportsAt(secondsAgo(1));

    await isQuizDeadlineClockStale(client);

    expect(from).toHaveBeenCalledWith('quiz_deadline_clock_health_v2');
    expect(select).toHaveBeenCalledWith('last_run_at');
    expect(eq).toHaveBeenCalledWith('singleton', true);
  });

  it.each([
    1, 31, 60,
  ])('trusts a clock that reported %i seconds ago', async (seconds) => {
    reportsAt(secondsAgo(seconds));

    await expect(isQuizDeadlineClockStale(client)).resolves.toBe(false);
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it.each([
    ['has been silent for more than a minute', secondsAgo(61)],
    ['reports an unreadable time', 'not-a-time'],
  ])('treats the clock as stopped when it %s', async (_case, lastRunAt) => {
    reportsAt(lastRunAt);

    await expect(isQuizDeadlineClockStale(client)).resolves.toBe(true);
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ code: 'NOT_REPORTING' })
    );
  });

  it('treats a clock that never reported as stopped', async () => {
    maybeSingle.mockResolvedValue({ data: null, error: null });

    await expect(isQuizDeadlineClockStale(client)).resolves.toBe(true);
  });

  it('treats a failed health read as stopped and logs only its code', async () => {
    maybeSingle.mockResolvedValue({
      data: null,
      error: { code: '42501', message: 'private detail' },
    });

    await expect(isQuizDeadlineClockStale(client)).resolves.toBe(true);
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ code: '42501' })
    );
    expect(JSON.stringify(vi.mocked(logger.warn).mock.calls)).not.toContain(
      'private detail'
    );
  });

  it('treats a rejected health request as stopped', async () => {
    maybeSingle.mockRejectedValue(new Error('network down'));

    await expect(isQuizDeadlineClockStale(client)).resolves.toBe(true);
  });
});
