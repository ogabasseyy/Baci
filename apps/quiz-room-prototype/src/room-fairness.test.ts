import { expect, it } from 'vitest';
import {
  createEmptyControlState,
  QuizControlStateStore,
} from './control-state';
import { NodeSqliteAdapter } from './node-sqlite-adapter';
import { QuizRoomEngine } from './room-do';
import { buildEventConfig, makeTicket } from './room-gameplay.test-support';

async function setup(duringTick?: () => Promise<void>) {
  const config = await buildEventConfig({
    questionCount: 1,
    scoreboardTickMs: 1000,
    flushTickMs: duringTick ? 30000 : 1000,
    maxAttempts: 2,
  });
  const storage = new NodeSqliteAdapter(':memory:');
  const submitted: string[] = [];
  const room = new QuizRoomEngine({
    roomId: 'room-001',
    storage,
    controlState: new QuizControlStateStore(
      createEmptyControlState(config.endsAtMs - 30000, 1)
    ),
    hooks: {
      onScoreboardTick(tick) {
        submitted.push(...tick.submissions.map((s) => s.customerId));
        return duringTick?.();
      },
    },
  });
  room.initialize(config);
  const start = (
    customerId: string,
    remaining: number,
    startRequestId = customerId
  ) =>
    room.startAttempt({
      ticket: makeTicket({ customerId }),
      integrityTier: 'device',
      acceptedRulesVersion: config.rulesVersion,
      termsAccepted: true,
      startRequestId,
      appVersion: '1',
      platform: 'ios',
      nowMs: config.endsAtMs - remaining,
    });
  return { config, room, storage, submitted, start };
}
it('requires one question window only for new attempts, including a second attempt', async () => {
  const { config, room, storage, start } = await setup();
  try {
    const a = start('a', 10000);
    expect(start('a', 9999, 'resume').attemptId).toBe(a.attemptId);
    await room.submitAnswer({
      ticket: makeTicket({ customerId: 'a' }),
      attemptId: a.attemptId,
      questionId: a.question?.id ?? '',
      answer: 'opt-b',
      receivedAtMs: config.endsAtMs - 9500,
      nowMs: config.endsAtMs - 9500,
    });
    expect(start('a', 9000).attemptId).toBe(a.attemptId);
    expect(() => start('b', 9999)).toThrow('quiz_event_not_open');
    expect(() => start('a', 9000, 'new')).toThrow('quiz_event_not_open');
  } finally {
    storage.close();
  }
});
it('keeps a timely wrong answer on the live board and drains timeout-only submissions', async () => {
  const { config, room, storage, submitted, start } = await setup();
  try {
    start('idle', 30000);
    const a = start('wrong', 30000);
    await room.submitAnswer({
      ticket: makeTicket({ customerId: 'wrong' }),
      attemptId: a.attemptId,
      questionId: a.question?.id ?? '',
      answer: 'opt-b',
      receivedAtMs: config.endsAtMs - 29000,
      nowMs: config.endsAtMs - 29000,
    });
    start('idle', 20000);
    await room.onAlarm(config.endsAtMs - 18000);
    expect(submitted).toEqual(['wrong']);
    expect(storage.exec('SELECT * FROM room_scoreboard_outbox').rows).toEqual(
      []
    );
  } finally {
    storage.close();
  }
});

it('reschedules a timeout recovered while another submission is being published', async () => {
  let recover: (() => Promise<void>) | undefined;
  const { config, room, storage, submitted, start } = await setup(async () => {
    await recover?.();
    recover = undefined;
  });
  try {
    const idle = start('idle', 30000);
    const played = start('played', 30000);
    const tick = config.endsAtMs - 18000;
    await room.submitAnswer({
      ticket: makeTicket({ customerId: 'played' }),
      attemptId: played.attemptId,
      questionId: played.question?.id ?? '',
      answer: 'opt-b',
      receivedAtMs: tick - 11000,
      nowMs: tick - 11000,
    });
    start('idle', 20000);
    recover = async () => {
      await room.submitAnswer({
        ticket: makeTicket({ customerId: 'idle' }),
        attemptId: idle.attemptId,
        questionId: idle.question?.id ?? '',
        answer: 'opt-b',
        receivedAtMs: tick - 2500,
        nowMs: tick + 1,
      });
    };
    await room.onAlarm(tick);
    expect(submitted).toEqual(['played']);
    expect(storage.exec('SELECT * FROM room_scoreboard_outbox').rows).toEqual([
      { attempt_id: idle.attemptId },
    ]);
    expect(storage.getAlarm()).toBe(tick + 1000);
    await room.onAlarm(tick + 1000);
    expect(submitted).toEqual(['played', 'idle']);
    expect(storage.exec('SELECT * FROM room_scoreboard_outbox').rows).toEqual(
      []
    );
  } finally {
    storage.close();
  }
});
