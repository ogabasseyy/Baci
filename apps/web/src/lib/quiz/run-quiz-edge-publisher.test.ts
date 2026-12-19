import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { QuizFinalizationClient } from './quiz-edge-auto-publish-queries';
import {
  isQuizEdgePublisherIdle,
  resetQuizEdgePublisher,
  runQuizEdgePublisher,
} from './run-quiz-edge-publisher';

const { sync, priority, warn, info } = vi.hoisted(() => ({
  sync: vi.fn(),
  priority: vi.fn(),
  warn: vi.fn(),
  info: vi.fn(),
}));
vi.mock('./quiz-edge-sweep-runner', () => ({
  runBestEffortQuizEdgeSync: sync,
}));
vi.mock('./quiz-edge-work-priority', () => ({
  readQuizEdgeWorkPriority: priority,
}));
vi.mock('@/lib/logger', () => ({ logger: { info, warn } }));
const client = {} as QuizFinalizationClient;
const origin = 'https://baci-quiz-room-prototype.ogabassey-ai.workers.dev';
const key = 'a'.repeat(64);
const publish = (force = false) => runQuizEdgePublisher(client, force);
const network = vi.fn<typeof fetch>();

describe('VPS direct quiz publisher', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    resetQuizEdgePublisher();
    vi.stubEnv('QUIZ_EDGE_WORKER_URL', origin);
    vi.stubEnv('QUIZ_EDGE_PUBLICATION_SECRET', key);
    vi.stubEnv('CRON_SECRET', 'cron-token');
    vi.stubEnv('NEXT_PUBLIC_APP_URL', 'https://usebaci.com');
    vi.stubGlobal('fetch', network);
    priority.mockResolvedValue({ kind: 'retained' });
    sync.mockResolvedValue({ pending: false });
  });
  afterEach(() => {
    expect(network).not.toHaveBeenCalled();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });
  it('permits parking only after a successful idle probe with no work in flight', async () => {
    using clock = vi.spyOn(performance, 'now').mockReturnValue(0);
    expect(isQuizEdgePublisherIdle()).toBe(false);
    priority.mockResolvedValueOnce({ kind: 'idle' });
    await publish();
    expect(isQuizEdgePublisherIdle()).toBe(true);
    const task = Promise.withResolvers<{ pending: boolean }>();
    sync.mockReturnValueOnce(task.promise);
    const publishing = publish(true);
    expect(isQuizEdgePublisherIdle()).toBe(false);
    task.resolve({ pending: true });
    await publishing;
    expect(isQuizEdgePublisherIdle()).toBe(false);
    clock.mockReturnValue(5000);
    priority.mockRejectedValueOnce(new Error('offline'));
    await publish();
    expect(isQuizEdgePublisherIdle()).toBe(false);
    clock.mockReturnValue(20000);
    priority.mockResolvedValueOnce({ kind: 'idle' });
    await publish();
    expect(isQuizEdgePublisherIdle()).toBe(true);
  });
  it('runs locally without web settings and preserves the 15s retained privacy interval', async () => {
    vi.stubEnv('CRON_SECRET', undefined);
    vi.stubEnv('NEXT_PUBLIC_APP_URL', undefined);
    using clock = vi.spyOn(performance, 'now').mockReturnValue(0);
    await publish();
    expect(sync).toHaveBeenCalledWith(
      client,
      expect.any(Number),
      expect.objectContaining({
        reuseSnapshots: true,
        force: false,
        publicationSecret: key,
      })
    );
    clock.mockReturnValue(14999);
    await publish();
    expect(sync).toHaveBeenCalledTimes(1);
    clock.mockReturnValue(15000);
    await publish();
    expect(sync).toHaveBeenCalledTimes(2);
  });
  it('does no work when idle and retries pending and active work after five seconds', async () => {
    using clock = vi.spyOn(performance, 'now').mockReturnValue(0);
    priority
      .mockResolvedValueOnce({ kind: 'idle' })
      .mockResolvedValueOnce({ kind: 'quiet' })
      .mockResolvedValue({ kind: 'active' });
    await publish();
    expect(sync).not.toHaveBeenCalled();
    sync.mockResolvedValueOnce({ pending: true });
    await runQuizEdgePublisher(client, true, undefined, true);
    expect(info).toHaveBeenCalledOnce();
    clock.mockReturnValue(4999);
    await publish();
    expect(sync).toHaveBeenCalledTimes(1);
    clock.mockReturnValue(5000);
    await publish();
    clock.mockReturnValue(10000);
    await publish();
    expect(sync).toHaveBeenCalledTimes(3);
  });
  it('wakes for the start window before the 60s quiet interval expires', async () => {
    using clock = vi.spyOn(performance, 'now').mockReturnValue(0);
    using _wall = vi.spyOn(Date, 'now').mockReturnValue(100000);
    priority.mockResolvedValue({ kind: 'quiet', startWindowAtMs: 130000 });
    await publish();
    clock.mockReturnValue(29999);
    await publish();
    expect(sync).toHaveBeenCalledTimes(1);
    clock.mockReturnValue(30000);
    await publish();
    expect(sync).toHaveBeenCalledTimes(2);
  });
  it('preserves concurrent force requests across a busy sweep and the two second floor', async () => {
    using clock = vi.spyOn(performance, 'now').mockReturnValue(0);
    const task = Promise.withResolvers<{ pending: boolean }>();
    sync.mockReturnValueOnce(task.promise);
    const run = publish();
    await vi.waitFor(() => expect(sync).toHaveBeenCalledOnce());
    await publish(true);
    task.resolve({ pending: false });
    await run;
    clock.mockReturnValue(1999);
    await publish();
    expect(sync).toHaveBeenCalledOnce();
    clock.mockReturnValue(2000);
    await publish();
    expect(sync.mock.calls[1]?.[2].force).toBe(true);
  });
  it('reacts once to a changed watermark even during cache recovery', async () => {
    using clock = vi.spyOn(performance, 'now').mockReturnValue(0);
    const boundary = {
      status: 'ok' as const,
      floor: '2026-12-01T00:00:00Z',
      boundarySnapshots: new Map(),
    };
    const initial = {
      events: boundary,
      reservations: boundary,
      awards: boundary,
      hasProbeFailure: false,
    };
    const next = {
      ...initial,
      events: { ...boundary, floor: '2026-12-01T00:00:02Z' },
    };
    await runQuizEdgePublisher(client, false, initial);
    clock.mockReturnValue(2000);
    await runQuizEdgePublisher(client, false, next);
    clock.mockReturnValue(4000);
    await runQuizEdgePublisher(client, false, next);
    expect(sync).toHaveBeenCalledTimes(2);
    expect(sync.mock.calls[1]?.[2].force).toBe(true);
  });
  it('retries a failed forced sync without exposing its error or falling back to Web', async () => {
    using clock = vi.spyOn(performance, 'now').mockReturnValue(0);
    priority.mockResolvedValue({ kind: 'quiet' });
    sync.mockRejectedValueOnce(new Error(key));
    await publish(true);
    expect(warn).toHaveBeenCalledOnce();
    expect(JSON.stringify(warn.mock.calls)).not.toContain(key);
    clock.mockReturnValue(15000);
    await publish();
    expect(sync.mock.calls[1]?.[2].force).toBe(true);
  });
  it.each([
    ['QUIZ_EDGE_WORKER_URL', `${origin}.evil.invalid`],
    ['QUIZ_EDGE_WORKER_URL', 'https://usebaci.com'],
    ['QUIZ_EDGE_PUBLICATION_SECRET', ''],
  ])('fails closed when %s is invalid', async (name, value) => {
    vi.stubEnv(name, value);
    await publish(true);
    await publish(true);
    expect(sync).not.toHaveBeenCalled();
    expect(priority).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledOnce();
  });
});
