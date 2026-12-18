import { expect, it, vi } from 'vitest';
import { LiveRankIndexDO } from './index';

vi.mock('cloudflare:workers', () => ({ DurableObject: class {} }));

it.each([
  [
    'submit-batch',
    { submissions: [{ eventId: 'event' }] },
    'recordSubmissionsBatch',
  ],
  ['publish', { eventId: 'event' }, 'publishSnapshot'],
] as const)('arms a durable projection before committing a %s write', async (path, body, method) => {
  const schedule = vi
    .fn()
    .mockRejectedValueOnce(new Error('alarm storage unavailable'))
    .mockResolvedValueOnce(undefined);
  const write = vi.fn(() => ({ accepted: true }));
  const rank: LiveRankIndexDO = Object.assign(
    Object.create(LiveRankIndexDO.prototype),
    { projection: { schedule }, engine: { [method]: write } }
  );
  const submit = () =>
    rank.fetch(
      new Request(`https://rank.internal/internal/${path}`, {
        method: 'POST',
        body: JSON.stringify(body),
      })
    );
  expect((await submit()).ok).toBe(false);
  expect(write).not.toHaveBeenCalled();
  const retry = await submit();
  expect(retry.ok).toBe(true);
  expect(await retry.json()).toEqual({ accepted: true });
  expect(write).toHaveBeenCalledTimes(1);
  expect(schedule.mock.invocationCallOrder[1]).toBeLessThan(
    write.mock.invocationCallOrder[0] ?? 0
  );
});

it('keeps only an existing paused projection alarm armed until it resumes', async ({
  onTestFinished,
}) => {
  const now = 5_000;
  const clock = vi.spyOn(Date, 'now').mockReturnValue(now);
  onTestFinished(() => clock.mockRestore());
  let event:
    | {
        eventId: string;
        startAtMs?: number;
        stopAtMs: number;
        scheduled: boolean;
      }
    | undefined;
  const storage = {
    get: async () => event,
    getAlarm: async () => null,
    setAlarm: vi.fn(),
  };
  const paused: LiveRankIndexDO = Object.assign(
    Object.create(LiveRankIndexDO.prototype),
    {
      ctx: { storage },
    }
  );
  await paused.alarm();
  expect(storage.setAlarm).not.toHaveBeenCalled();
  event = {
    eventId: 'event',
    startAtMs: 1_000_000,
    stopAtMs: 1_500_000,
    scheduled: true,
  };
  await paused.alarm();
  expect(storage.setAlarm).toHaveBeenLastCalledWith(995_000);
  clock.mockReturnValue(1_000_000);
  await paused.alarm();
  expect(storage.setAlarm).toHaveBeenLastCalledWith(1_060_000);
  const run = vi.fn();
  const resumed: LiveRankIndexDO = Object.assign(
    Object.create(LiveRankIndexDO.prototype),
    {
      ctx: { storage },
      projection: { run },
    }
  );
  clock.mockReturnValue(1_060_000);
  await resumed.alarm();
  expect(run).toHaveBeenCalledTimes(1);
  expect(storage.setAlarm).toHaveBeenCalledTimes(2);
  clock.mockReturnValue(event.stopAtMs + 24 * 60 * 60 * 1_000);
  await paused.alarm();
  expect(storage.setAlarm).toHaveBeenCalledTimes(2);
});
