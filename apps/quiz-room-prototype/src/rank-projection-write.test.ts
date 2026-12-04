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
