import 'server-only';

import {
  getQuizEdgeWorkerUrl,
  getQuizInternalCoordinatorSecret,
} from '@/lib/quiz/quiz-edge-config';
import { quizLeaderboardResponseSchema } from '@/schemas/quiz-leaderboard';

export async function readQuizManifestLeaderboard(reader: {
  eventId: string;
  userId: string;
  customerId: string;
  merchantId: string;
}) {
  const url = getQuizEdgeWorkerUrl();
  const secret = getQuizInternalCoordinatorSecret();
  if (!url || !secret) return null;

  try {
    const response = await fetch(`${url}/api/quiz/admin/manifest-leaderboard`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${secret}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(reader),
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.timeout(4000),
    });
    if (!response.ok) return null;
    const result = quizLeaderboardResponseSchema.safeParse(
      await response.json()
    );
    if (
      !result.success ||
      (result.data.status !== 'published' &&
        result.data.status !== 'unavailable')
    )
      return null;
    return result.data;
  } catch {
    return null;
  }
}
