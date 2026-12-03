import { expect, it } from 'vitest';
import { buildConfig } from '../test/fixtures/room-closure-config';
import {
  createEmptyControlState,
  QuizControlStateStore,
} from './control-state';
import { NodeSqliteAdapter } from './node-sqlite-adapter';
import { QuizRoomEngine } from './room-do';

it('archives the v2 answer transcript while skipping the legacy queue', async () => {
  const endsAtMs = Date.now() + 30000;
  const config = {
    ...(await buildConfig(endsAtMs)),
    admissionSettlementVersion: 'v2_edge_manifest' as const,
  };
  const storage = new NodeSqliteAdapter(':memory:');
  const control = new QuizControlStateStore({
    ...createEmptyControlState(endsAtMs - 30000, 1),
    sourceConfirmedAtMs: endsAtMs - 30000,
  });
  const room = new QuizRoomEngine({
    roomId: 'r',
    storage,
    controlState: control,
    hooks: {
      onPublishBatches: () => {
        throw new Error('Legacy queue used');
      },
    },
  });
  room.initialize(config);
  const ticket = {
    userId: 'u',
    customerId: 'c',
    merchantId: config.merchantId,
    eventId: config.eventId,
    roomId: 'r',
    deviceHash: 'a'.repeat(64),
    leaderboardUsername: 'P',
    expiresAtMs: endsAtMs + 1000,
  };
  const attempt = room.startAttempt({
    ticket,
    integrityTier: 'strong',
    acceptedRulesVersion: config.rulesVersion,
    termsAccepted: true,
    startRequestId: 'req',
    appVersion: '2',
    platform: 'ios',
    nowMs: endsAtMs - 10000,
  });
  await room.submitAnswer({
    ticket,
    attemptId: attempt.attemptId,
    questionId: attempt.question?.id ?? '',
    answer: 'opt-a',
    receivedAtMs: endsAtMs - 9000,
  });
  const seal = await room.seal(endsAtMs);
  expect(seal.batchCount).toBe(0);
  const reader = {
    eventId: config.eventId,
    customerId: ticket.customerId,
    userId: ticket.userId,
    attemptId: attempt.attemptId,
  };
  expect(room.getManifestAttemptPendingAt(reader)).toBe(endsAtMs);
  expect(
    room.getManifestAttemptPendingAt({ ...reader, attemptId: 'absent' })
  ).toBeNull();
  expect(
    room.getManifestAttemptPendingAt({ ...reader, userId: 'other' })
  ).toBeNull();
  expect(
    room.getManifestAttemptPendingAt({ ...reader, customerId: 'other' })
  ).toBeNull();
  expect(
    room.getManifestAttemptPendingAt({ ...reader, eventId: 'other' })
  ).toBeNull();
  control.applySnapshot({
    ...createEmptyControlState(endsAtMs + 1, 2),
    blockedAttemptIds: [attempt.attemptId],
  });
  await expect(room.seal(endsAtMs)).resolves.toEqual(seal);
  await expect(room.seal(endsAtMs + 1)).rejects.toMatchObject({
    code: 'QUIZ_SEAL_CONFLICT',
  });
  const [row] = (await room.getSealedArchivePage('')) ?? [];
  expect(row).toMatchObject({
    attemptId: attempt.attemptId,
    blocked: false,
    bundle: { answers: [expect.objectContaining({ rawAnswer: 'opt-a' })] },
  });
  storage.close();
});
