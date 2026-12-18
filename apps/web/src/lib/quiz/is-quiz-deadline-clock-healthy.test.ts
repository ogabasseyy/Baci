import type { SupabaseClient } from '@supabase/supabase-js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { logger } from '@/lib/logger';
import type { Database } from '@/types/supabase';
import { isQuizDeadlineClockHealthy } from './is-quiz-deadline-clock-healthy';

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

function reportsAt(lastRunAt: string, consecutiveFailures = 0) {
  maybeSingle.mockResolvedValue({
    data: {
      last_run_at: lastRunAt,
      consecutive_failures: consecutiveFailures,
    },
    error: null,
  });
}

describe('isQuizDeadlineClockHealthy', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('reads only the run time and failure count from the health row', async () => {
    reportsAt(secondsAgo(1));

    await isQuizDeadlineClockHealthy(client);

    expect(from).toHaveBeenCalledWith('quiz_deadline_clock_health_v2');
    expect(select).toHaveBeenCalledWith('last_run_at, consecutive_failures');
    expect(eq).toHaveBeenCalledWith('singleton', true);
  });

  it.each([
    1, 31, 60,
  ])('trusts a clean run reported %i seconds ago', async (seconds) => {
    reportsAt(secondsAgo(seconds));

    await expect(isQuizDeadlineClockHealthy(client)).resolves.toBe(true);
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it('does not trust a clock that keeps running but failing', async () => {
    reportsAt(secondsAgo(1), 3);

    await expect(isQuizDeadlineClockHealthy(client)).resolves.toBe(false);
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ code: 'FAILING' })
    );
  });

  it.each([
    ['has been silent for more than a minute', secondsAgo(61)],
    ['reports an unreadable time', 'not-a-time'],
  ])('does not trust a clock that %s', async (_case, lastRunAt) => {
    reportsAt(lastRunAt);

    await expect(isQuizDeadlineClockHealthy(client)).resolves.toBe(false);
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ code: 'NOT_REPORTING' })
    );
  });

  it('does not trust a clock that never reported', async () => {
    maybeSingle.mockResolvedValue({ data: null, error: null });

    await expect(isQuizDeadlineClockHealthy(client)).resolves.toBe(false);
  });

  it('does not trust a failed health read and logs only its code', async () => {
    maybeSingle.mockResolvedValue({
      data: null,
      error: { code: '42501', message: 'private detail' },
    });

    await expect(isQuizDeadlineClockHealthy(client)).resolves.toBe(false);
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ code: '42501' })
    );
    expect(JSON.stringify(vi.mocked(logger.warn).mock.calls)).not.toContain(
      'private detail'
    );
  });

  it('does not trust a rejected health request', async () => {
    maybeSingle.mockRejectedValue(new Error('network down'));

    await expect(isQuizDeadlineClockHealthy(client)).resolves.toBe(false);
  });
});
