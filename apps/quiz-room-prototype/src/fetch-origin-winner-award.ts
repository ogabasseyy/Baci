import { QuizRoomError } from './contracts';
import type { OriginWinnerAwardPayload } from './result-shard';

export async function fetchOriginWinnerAward(
  originBaseUrl: string | undefined,
  {
    attemptId,
    eventId,
    authorizationHeader,
  }: {
    attemptId: string;
    eventId: string;
    authorizationHeader?: string;
  }
): Promise<OriginWinnerAwardPayload> {
  if (!originBaseUrl || !authorizationHeader) {
    throw new QuizRoomError(
      'QUIZ_WINNER_ORIGIN_REQUIRED',
      'Winner award lookup requires ORIGIN_BASE_URL and Authorization',
      503
    );
  }
  const res = await fetch(
    `${originBaseUrl.replace(/\/$/, '')}/api/quiz/attempts/${encodeURIComponent(attemptId)}/result?eventId=${encodeURIComponent(eventId)}`,
    {
      method: 'GET',
      headers: {
        Authorization: authorizationHeader,
        'X-Baci-Quiz-Contract': '2',
      },
    }
  );
  if (!res.ok) {
    throw new QuizRoomError(
      'QUIZ_WINNER_ORIGIN_FAILED',
      `Origin winner award lookup returned ${res.status}`,
      res.status
    );
  }
  const payload = (await res.json()) as {
    availability?: string;
    claim?: OriginWinnerAwardPayload['claim'];
    prizeClaim?: OriginWinnerAwardPayload['prizeClaim'];
  };
  if (payload.availability && payload.availability !== 'final') {
    throw new QuizRoomError(
      'QUIZ_WINNER_ORIGIN_NOT_FINAL',
      `Origin winner award lookup returned ${payload.availability}`,
      503
    );
  }
  return {
    ...(payload.claim ? { claim: payload.claim } : {}),
    ...(payload.prizeClaim ? { prizeClaim: payload.prizeClaim } : {}),
  };
}
