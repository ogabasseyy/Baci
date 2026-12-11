import { describe, expect, it } from 'vitest';
import { quizManifestResultRecoverySchema } from './quiz-manifest-result-recovery';

const customerId = '11111111-1111-4111-8111-111111111111';
const merchantId = '22222222-2222-4222-8222-222222222222';
const cancelledRoomId = '33333333-3333-4333-8333-333333333333:room-0000';

describe('quizManifestResultRecoverySchema', () => {
  it('accepts an ordinary scoped reader and a pinned cancelled room', () => {
    const reader = { customerId, merchantId };
    expect(quizManifestResultRecoverySchema.parse(reader)).toEqual(reader);
    expect(
      quizManifestResultRecoverySchema.parse({ ...reader, cancelledRoomId })
    ).toEqual({ ...reader, cancelledRoomId });
  });

  it.each([
    { merchantId },
    { customerId: 'not-a-uuid', merchantId },
    { customerId, merchantId: 42 },
    { customerId, merchantId, cancelledRoomId: null },
    { customerId, merchantId, cancelledRoomId: '' },
    { customerId, merchantId, cancelledRoomId: 'invalid-room' },
    { customerId, merchantId, cancelledRoomId: `${cancelledRoomId}1` },
  ])('rejects malformed scope %j', (input) => {
    expect(quizManifestResultRecoverySchema.safeParse(input).success).toBe(
      false
    );
  });
});
