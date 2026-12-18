import type { QuizAdmissionTicket, QuizEventConfig } from './contracts';
import { quizAnswerKeyHash } from './crypto';

export async function buildEventConfig(
  overrides?: Partial<QuizEventConfig>
): Promise<QuizEventConfig> {
  const correctHash = await quizAnswerKeyHash('opt-a');
  const slots = Array.from({ length: 10 }, (_, idx) => {
    const slotNum = idx + 1;
    const slotId = `00000000-0000-4000-8000-${String(slotNum).padStart(12, '0')}`;
    return {
      id: slotId,
      slotIndex: slotNum,
      active: true,
      variants: [1, 2, 3].map((vNum) => ({
        id: `10000000-0000-4000-8000-${String(slotNum * 10 + vNum).padStart(12, '0')}`,
        slotId,
        prompt: `Question ${slotNum} variant ${vNum}?`,
        options: [
          { id: 'opt-a', label: 'Option A' },
          { id: 'opt-b', label: 'Option B' },
          { id: 'opt-c', label: 'Option C' },
          { id: 'opt-d', label: 'Option D' },
        ],
        answerKeyHash: correctHash,
        active: true,
      })),
    };
  });

  return {
    eventId: 'evt-stage1-001',
    merchantId: 'merch-ogabassey',
    mode: 'live',
    contractVersion: 2,
    rulesVersion: 'live-v1',
    questionCount: 10,
    timePerQuestionSeconds: 10,
    maxAttempts: 1,
    startsAtMs: 1_700_000_000_000,
    endsAtMs: 1_700_000_120_000,
    status: 'active',
    slots,
    retentionPeriodMs: 60_000,
    ...overrides,
  };
}

export function makeTicket(
  overrides?: Partial<QuizAdmissionTicket>
): QuizAdmissionTicket {
  return {
    userId: 'user-1',
    customerId: 'cust-1',
    merchantId: 'merch-ogabassey',
    eventId: 'evt-stage1-001',
    roomId: 'room-001',
    deviceHash: 'a'.repeat(64),
    leaderboardUsername: 'AdaLovelace',
    expiresAtMs: 1_700_000_200_000,
    admissionId: 'adm-1',
    mode: 'live',
    ...overrides,
  };
}
