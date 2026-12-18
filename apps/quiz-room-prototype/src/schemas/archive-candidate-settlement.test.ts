import { expect, it } from 'vitest';
import { archiveCandidateSettlementSchema } from './archive-candidate-settlement';

const committed = {
  committed: true,
  nextCursor: null,
  excludedAttemptIds: [],
  awardAttemptIds: ['winner'],
};

it('accepts the complete candidate settlement response', () => {
  expect(archiveCandidateSettlementSchema.parse(committed)).toEqual(committed);
});

it.each([
  ['missing commit decision', { ...committed, committed: undefined }],
  ['nonboolean commit decision', { ...committed, committed: 'false' }],
  ['string cursor', { ...committed, nextCursor: '0' }],
  [
    'oversized exclusion list',
    { ...committed, excludedAttemptIds: Array(501).fill('attempt') },
  ],
  ['too many prize attempts', { ...committed, awardAttemptIds: ['a', 'b'] }],
])('rejects a %s', (_label, response) => {
  expect(archiveCandidateSettlementSchema.safeParse(response).success).toBe(
    false
  );
});
