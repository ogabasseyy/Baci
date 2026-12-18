import { expect } from 'vitest';
import { QuizRoomError } from '../../src/contracts';
import { parseInitRoomsPayload } from '../../src/init-rooms-validation';

export const VALID_HASH = 'a'.repeat(64);

export function makeValidPayload(overrides?: {
  roomIds?: unknown;
  config?: Record<string, unknown>;
}) {
  const nowMs = 1_700_000_000_000;
  return {
    roomIds: overrides?.roomIds ?? ['evt-1:room-0000', 'evt-1:room-0001'],
    config: {
      eventId: 'evt-1',
      merchantId: 'merch-1',
      mode: 'live',
      contractVersion: 2,
      rulesVersion: 'live-v1',
      questionCount: 1,
      timePerQuestionSeconds: 15,
      maxAttempts: 1,
      startsAtMs: nowMs,
      endsAtMs: nowMs + 60_000,
      status: 'active',
      slots: [
        {
          id: 'slot-1',
          slotIndex: 0,
          active: true,
          variants: [
            {
              id: 'var-1',
              slotId: 'slot-1',
              prompt: 'What is 2 + 2?',
              options: [
                { id: 'opt-a', label: '4' },
                { id: 'opt-b', label: '5' },
              ],
              answerKeyHash: VALID_HASH,
              active: true,
            },
          ],
        },
      ],
      ...overrides?.config,
    },
  };
}

export function expectInvalid(payload: unknown, messagePattern: RegExp) {
  try {
    parseInitRoomsPayload(payload);
    throw new Error('Expected parseInitRoomsPayload to throw');
  } catch (error) {
    if (!(error instanceof QuizRoomError)) throw error;
    expect(error.status).toBe(400);
    expect(error.code).toBe('QUIZ_INVALID_INPUT');
    expect(error.message).toMatch(messagePattern);
  }
}
