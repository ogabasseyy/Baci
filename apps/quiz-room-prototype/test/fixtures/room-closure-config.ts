import type { QuizEventConfig } from '../../src/contracts';
import { quizAnswerKeyHash } from '../../src/crypto';

export async function buildConfig(endsAtMs: number): Promise<QuizEventConfig> {
  const correctHash = await quizAnswerKeyHash('opt-a');
  const slots = Array.from({ length: 10 }, (_, idx) => {
    const slotNum = idx + 1;
    const slotId = `00000000-0000-4000-8000-${String(slotNum).padStart(12, '0')}`;
    return {
      id: slotId,
      slotIndex: slotNum,
      active: true,
      variants: [
        {
          id: `10000000-0000-4000-8000-${String(slotNum).padStart(12, '0')}`,
          slotId,
          prompt: `Q${slotNum}?`,
          options: [
            { id: 'opt-a', label: 'A' },
            { id: 'opt-b', label: 'B' },
          ],
          answerKeyHash: correctHash,
          active: true,
        },
      ],
    };
  });

  return {
    eventId: 'evt-closure-001',
    merchantId: 'merch-ogabassey',
    mode: 'live',
    contractVersion: 2,
    rulesVersion: 'live-v1',
    questionCount: 10,
    timePerQuestionSeconds: 10,
    maxAttempts: 1,
    startsAtMs: endsAtMs - 120_000,
    endsAtMs,
    status: 'active',
    slots,
  };
}
