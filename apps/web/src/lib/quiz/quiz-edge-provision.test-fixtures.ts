import { vi } from 'vitest';

export function configureQuizEdge(
  url = 'https://quiz-edge.example.com',
  secret = 'coord-secret-xyz'
) {
  vi.stubEnv('QUIZ_EDGE_WORKER_URL', url);
  vi.stubEnv('QUIZ_INTERNAL_COORDINATOR_SECRET', secret);
}

export const validPayload = {
  roomIds: ['evt-1:room-0000', 'evt-1:room-0001'],
  config: {
    eventId: 'evt-1',
    merchantId: 'merch-1',
    mode: 'test' as const,
    contractVersion: 2 as const,
    rulesVersion: 'v2-test',
    questionCount: 1,
    timePerQuestionSeconds: 15,
    maxAttempts: 1,
    startsAtMs: 1_760_000_000_000,
    endsAtMs: 1_760_000_300_000,
    status: 'active' as const,
    slots: [
      {
        id: 'slot-1',
        slotIndex: 1,
        active: true,
        variants: [
          {
            id: 'var-1',
            slotId: 'slot-1',
            prompt: 'What is 2+2?',
            options: [
              { id: 'a', label: '4' },
              { id: 'b', label: '5' },
            ],
            answerKeyHash: 'abc123',
            active: true,
          },
        ],
      },
    ],
  },
};
