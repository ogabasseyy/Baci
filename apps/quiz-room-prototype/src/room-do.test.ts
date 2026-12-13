import { expect, it } from 'vitest';
import { buildConfig } from '../test/fixtures/room-closure-config';
import {
  createEmptyControlState,
  QuizControlStateStore,
} from './control-state';
import { NodeSqliteAdapter } from './node-sqlite-adapter';
import { QuizRoomEngine } from './room-do';
import { buildEventConfig, makeTicket } from './room-gameplay.test-support';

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

    admissionAgeBlockedCustomerIds: [],
    admissionEmailRevisionByCustomer: {},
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
  const reader = {
    eventId: config.eventId,
    customerId: ticket.customerId,
    userId: ticket.userId,
    attemptId: attempt.attemptId,
  };
  expect(room.getManifestAnswerBreakdown(reader)).toBeNull();
  const seal = await room.seal(endsAtMs);
  expect(seal.batchCount).toBe(0);
  await expect(room.getManifestAnswerBreakdown(reader)).resolves.toMatchObject({
    breakdown: [
      { isCorrect: true },
      { isCorrect: false, selectedOptionLabel: null },
    ],
  });
  expect(
    room.getManifestAnswerBreakdown({ ...reader, userId: 'other' })
  ).toBeNull();
  expect(
    room.getManifestAnswerBreakdown({ ...reader, customerId: 'other' })
  ).toBeNull();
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

it('refuses a previously admitted player at room start after source expiry or customer revocation', async () => {
  const config = await buildEventConfig({
    admissionSettlementVersion: 'v2_edge_manifest',
    edgeAdmissionEnabled: true,
    expectedRoomIds: ['room-001'],
    deviceCap: 1,
    maxEntrants: 2,
  });
  const storage = new NodeSqliteAdapter(':memory:');
  const nowMs = config.startsAtMs + 1000;
  const controlState = new QuizControlStateStore({
    ...createEmptyControlState(nowMs, 1),
    sourceConfirmedAtMs: nowMs - 60001,

    admissionAgeBlockedCustomerIds: [],
    admissionEmailRevisionByCustomer: {},
  });
  const ticket = makeTicket();
  const room = new QuizRoomEngine({
    roomId: ticket.roomId,
    storage,
    controlState,
  });
  try {
    room.initialize(config);
    const start = (expiresAtMs = ticket.expiresAtMs) =>
      room.startAttempt({
        ticket: { ...ticket, expiresAtMs },
        integrityTier: 'device',
        termsAccepted: true,
        acceptedRulesVersion: config.rulesVersion,
        startRequestId: 'request',
        appVersion: '1',
        platform: 'ios',
        nowMs,
      });
    expect(start).toThrow('source is stale');
    controlState.applySnapshot({
      ...createEmptyControlState(nowMs, 2),
      sourceConfirmedAtMs: nowMs,

      admissionAgeBlockedCustomerIds: [],
      admissionEmailRevisionByCustomer: {},
      blockedCustomerKeys: [`${config.eventId}:${ticket.customerId}`],
    });
    expect(start).toThrow('Admission unavailable');
    controlState.applySnapshot({
      ...createEmptyControlState(nowMs + 1000, 3),
      sourceConfirmedAtMs: nowMs + 1000,

      admissionAgeBlockedCustomerIds: [],
      admissionEmailRevisionByCustomer: {},
    });
    expect(() => start(config.endsAtMs - 1)).toThrow(
      'Refresh your quiz player pass'
    );
    expect(start(config.endsAtMs).status).toBe('in_progress');
  } finally {
    storage.close();
  }
});
