import { expect, it } from 'vitest';
import type { QuizControlStateSnapshot } from '../contracts';
import { createEmptyControlState } from '../control-state';
import { quizControlStateSchema } from './quiz-control-state';

const base = createEmptyControlState(0, 0);

it('preserves both baseline and complete control wire fields', () => {
  const enriched = {
    ...base,
    sourceConfirmedAtMs: 30,
    sourceControlRequired: true,
    admissionClosed: false,
    admissionAgeBlockedCustomerIds: [],
    admissionEmailRevisionByCustomer: { customer: 2 },
    privacyRevision: 4,
    archiveModeration: {
      eventId: 'event',
      revision: 2,
      blockedAttemptIds: ['attempt'],
      blockedCustomerIds: ['customer'],
    },
    publishedEvents: {
      event: {
        publishedAtMs: 45,
        eventStatus: 'completed',
        manifestChecksumSha256: 'checksum',
        publicationVersion: 'version',
      },
    },
    cancelledEvents: { other: { cancelledAtMs: 12, reason: 'Cancelled' } },
  } satisfies QuizControlStateSnapshot;
  expect(quizControlStateSchema.parse(base)).toEqual(base);
  expect(quizControlStateSchema.parse(enriched)).toEqual(enriched);
});

it.each([
  { blockedAttemptIds: 'attempt' },
  { cancelledEvents: { event: { cancelledAtMs: -1 } } },
  { publishedEvents: { event: { publishedAtMs: 1, eventStatus: 'active' } } },
  { archiveModeration: { eventId: 'event', revision: 2 } },
  { admissionEmailRevisionByCustomer: { customer: '3' } },
  { version: 0.5 },
])('rejects malformed control fields %j', (invalid) => {
  expect(
    quizControlStateSchema.safeParse({ ...base, ...invalid }).success
  ).toBe(false);
});
