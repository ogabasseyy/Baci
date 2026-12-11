import 'server-only';

import {
  getQuizEdgeWorkerUrl,
  getQuizInternalCoordinatorSecret,
} from './quiz-edge-config';

type Reader =
  | {
      kind: 'active';
      eventId: string;
      userId: string;
      customerId: string;
      merchantId: string;
    }
  | {
      kind: 'answer-breakdown';
      attemptId: string;
      eventId: string;
      userId: string;
      customerId: string;
      roomId: string;
    }
  | { kind: 'result'; attemptId: string; userId: string }
  // The legacy Worker rejects this kind instead of reading without the event.
  | {
      kind: 'result-scoped';
      attemptId: string;
      eventId: string;
      userId: string;
    }
  | {
      kind: 'cancelled-result';
      attemptId: string;
      eventId: string;
      userId: string;
      customerId: string;
      merchantId: string;
      roomId: string;
    };

export async function readQuizManifestAttempt(
  reader: Reader
): Promise<unknown> {
  const worker = getQuizEdgeWorkerUrl();
  const secret = getQuizInternalCoordinatorSecret();
  if (!worker || !secret) {
    if (reader.kind === 'answer-breakdown')
      throw new Error('Quiz Edge breakdown is unavailable');
    return null;
  }

  try {
    const response = await fetch(`${worker}/api/quiz/admin/manifest-attempt`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${secret}`,
      },
      body: JSON.stringify(reader),
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.timeout(4000),
    });
    if (!response.ok) {
      if (reader.kind === 'answer-breakdown')
        throw new Error('Quiz Edge breakdown read failed');
      return null;
    }
    return await response.json();
  } catch (error) {
    if (reader.kind === 'answer-breakdown') throw error;
    return null;
  }
}
