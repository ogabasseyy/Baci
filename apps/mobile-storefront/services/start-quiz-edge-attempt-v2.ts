import { getQuizApiBaseUrl } from './quiz';
import { clearQuizEdgeSession } from './quiz-edge-session';
import {
  checkInQuizEdgeEvent,
  getQuizEdgeSession,
  type QuizEdgeCheckInSession,
  startQuizEdgeAttempt,
} from './quiz-edge-transport';
import { QuizServiceError, type StartQuizAttemptV2Input } from './quiz-types';

export async function startQuizEdgeAttemptV2(input: StartQuizAttemptV2Input) {
  const {
    acceptedRulesVersion,
    baseUrl,
    deviceFingerprint,
    eventId,
    expectedUserId,
    integrityTier,
    mode,
    startRequestId,
    termsAccepted,
  } = input;
  const getMatchingSession = () => {
    const session = getQuizEdgeSession(eventId, expectedUserId);
    const matchesOrigin = session?.apiOrigin
      ? session.apiOrigin === getQuizApiBaseUrl(baseUrl)
      : baseUrl === undefined;
    return matchesOrigin ? session : undefined;
  };
  const isRejectedTicket = (error: unknown) =>
    error instanceof QuizServiceError &&
    error.status === 401 &&
    (error.code === 'QUIZ_PASS_INVALID' ||
      error.code === 'QUIZ_TICKET_EXPIRED');
  const startWithTicket = async (session: QuizEdgeCheckInSession) => {
    try {
      return await startQuizEdgeAttempt(session, {
        acceptedRulesVersion,
        eventId,
        integrityTier,
        startRequestId,
        termsAccepted,
      });
    } catch (error) {
      if (isRejectedTicket(error))
        await clearQuizEdgeSession(eventId, expectedUserId, session.ticket);
      throw error;
    }
  };

  const cached = getMatchingSession();
  if (!cached)
    return startWithTicket(
      await checkInQuizEdgeEvent({
        ...input,
        checkInRequestId: startRequestId,
      })
    );

  try {
    return await startWithTicket(cached);
  } catch (error) {
    if (
      !isRejectedTicket(error) ||
      mode !== 'live' ||
      (!cached.requiresWorkerPin && input.edgeAdmissionEnabled !== true) ||
      !deviceFingerprint ||
      !expectedUserId ||
      cached.expectedUserId !== expectedUserId ||
      cached.eventId !== eventId ||
      cached.rulesVersion !== acceptedRulesVersion
    )
      throw error;
  }

  // The Worker checks ticket validity before creating an attempt. Keep the
  // original request identity and retry only once after fresh admission.
  const reusable = getMatchingSession();
  const renewed =
    reusable &&
    reusable.ticket !== cached.ticket &&
    reusable.rulesVersion === acceptedRulesVersion
      ? reusable
      : await checkInQuizEdgeEvent(
          {
            ...input,
            edgeAdmissionEnabled: true,
            checkInRequestId: startRequestId,
          },
          { refreshPlayerPass: true }
        );
  return startWithTicket(renewed);
}
