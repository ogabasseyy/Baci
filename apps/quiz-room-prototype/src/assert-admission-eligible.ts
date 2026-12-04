import { type QuizControlStateSnapshot, QuizRoomError } from './contracts';
import {
  DEFAULT_CONTROL_STATE_MAX_AGE_MS,
  QuizControlStateStore,
} from './control-state';

export function assertAdmissionEligible(
  source: QuizControlStateSnapshot | QuizControlStateStore | null,
  subject: {
    eventId: string;
    customerId: string;
    userId: string;
    emailIdentityRevision?: number;
  },
  nowMs: number
) {
  const state =
    source instanceof QuizControlStateStore ? source.getSnapshot() : source;
  const confirmed = state?.sourceConfirmedAtMs;
  if (
    !state ||
    !Array.isArray(state.admissionAgeBlockedCustomerIds) ||
    !state.admissionEmailRevisionByCustomer ||
    typeof confirmed !== 'number' ||
    !Number.isSafeInteger(confirmed) ||
    confirmed <= 0 ||
    confirmed > nowMs ||
    nowMs - confirmed > DEFAULT_CONTROL_STATE_MAX_AGE_MS
  )
    throw new QuizRoomError(
      'QUIZ_CONTROL_STATE_STALE',
      'Quiz control source is stale',
      503
    );
  const index =
    source instanceof QuizControlStateStore
      ? source
      : new QuizControlStateStore(state);
  if (
    state.admissionClosed ||
    state.admissionAgeBlockedCustomerIds.includes(subject.customerId) ||
    index.isEventCancelled(subject.eventId) ||
    index.getPublishedEvent(subject.eventId) ||
    index.isCustomerDeleted(subject.customerId) ||
    index.isCustomerBlocked(subject.eventId, subject.customerId) ||
    index.isTesterRevoked(subject.eventId, subject.userId)
  )
    throw new QuizRoomError('QUIZ_FORBIDDEN', 'Admission unavailable', 403);
  const observedEmailRevision =
    state.admissionEmailRevisionByCustomer[subject.customerId] ?? 0;
  if ((subject.emailIdentityRevision ?? 0) < observedEmailRevision)
    throw new QuizRoomError(
      'QUIZ_PASS_INVALID',
      'Refresh your quiz player pass',
      401
    );
}
