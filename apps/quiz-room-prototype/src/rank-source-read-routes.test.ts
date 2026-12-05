import { expect, it, vi } from 'vitest';
import {
  createEmptyControlState,
  QuizControlStateStore,
} from './control-state';

vi.mock('cloudflare:workers', () => ({ DurableObject: class {} }));

it('rejects malformed rank control before clearing existing moderation', async () => {
  const { LiveRankIndexDO } = await import('./index');
  const control = {
    ...createEmptyControlState(1_000, 0),
    blockedAttemptIds: ['blocked'],
  };
  const state = new QuizControlStateStore(control);
  const engine = {
    getSharedStandings: vi.fn(() => Promise.resolve({ board: true })),
    getPositionBucket: vi.fn(() => Promise.resolve({ position: true })),
  };
  const rank = Object.assign(Object.create(LiveRankIndexDO.prototype), {
    controlState: state,
    engine,
  }) as Pick<InstanceType<typeof LiveRankIndexDO>, 'fetch'>;
  const post = (path: string, body: unknown) =>
    rank.fetch(
      new Request(`https://rank.internal/internal/${path}`, {
        method: 'POST',
        body: JSON.stringify(body),
      })
    );

  for (const [path, body] of [
    ['standings', { eventId: 'event', control: {} }],
    ['positions', { eventId: 'event', bucket: 'a01', version: 0, control: {} }],
    ['positions', { eventId: 'event', control }],
    ['control-state', {}],
  ] as const) {
    const response = await post(path, body);
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ code: 'QUIZ_INVALID_INPUT' });
    expect(state.isAttemptBlocked('event', 'blocked', 'customer')).toBe(true);
  }
  expect(engine.getSharedStandings).not.toHaveBeenCalled();
  expect(engine.getPositionBucket).not.toHaveBeenCalled();

  expect((await post('standings', { eventId: 'event', control })).status).toBe(
    200
  );
  expect(engine.getSharedStandings).toHaveBeenCalledExactlyOnceWith('event');
  expect(
    (
      await post('positions', {
        eventId: 'event',
        bucket: 'a01',
        version: 0,
        control,
      })
    ).status
  ).toBe(200);
  expect(engine.getPositionBucket).toHaveBeenCalledExactlyOnceWith(
    'event',
    'a01',
    0
  );
  expect((await post('control-state', { ...control, version: 1 })).status).toBe(
    200
  );
  expect(state.getVersion()).toBe(1);
});
