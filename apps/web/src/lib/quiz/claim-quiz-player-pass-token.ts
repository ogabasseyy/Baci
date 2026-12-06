import 'server-only';
import { getQuizInternalCoordinatorSecret } from './quiz-edge-config';

interface QuizPlayerPassTokenClaim {
  eventId: string;
  userId: string;
  deviceHash: string;
  checkInRequestId: string;
}

export async function claimQuizPlayerPassToken(
  edgeBaseUrl: string,
  token: string | null,
  claim: QuizPlayerPassTokenClaim
): Promise<'accepted' | 'denied' | 'unavailable'> {
  if (!token?.trim()) return 'denied';
  const secret = getQuizInternalCoordinatorSecret();
  if (!secret) return 'unavailable';

  try {
    const response = await fetch(
      `${edgeBaseUrl}/api/quiz/admin/player-pass-token-claim`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${secret}`,
          'Content-Type': 'application/json',
          'X-Firebase-AppCheck': token.trim(),
        },
        body: JSON.stringify(claim),
        cache: 'no-store',
        redirect: 'error',
        signal: AbortSignal.timeout(3_500),
      }
    );
    if (response.status === 204) return 'accepted';
    if (response.status === 401) return 'denied';
    return 'unavailable';
  } catch {
    return 'unavailable';
  }
}
