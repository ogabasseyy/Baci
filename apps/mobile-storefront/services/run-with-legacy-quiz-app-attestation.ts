import { getQuizAttestationHeaders } from './quiz-app-attestation';
import { QuizServiceError } from './quiz-types';

export async function runWithLegacyQuizAppAttestation<T>(
  input: {
    eventId: string;
    mode: 'live' | 'test';
    baseUrl?: string;
    expectedUserId: string;
  },
  request: (headers: Record<string, string> | null) => Promise<T>
): Promise<T> {
  try {
    return await request(null);
  } catch (error) {
    if (
      input.mode !== 'live' ||
      !(error instanceof QuizServiceError) ||
      error.code !== 'QUIZ_APP_ATTESTATION_REQUIRED'
    ) {
      throw error;
    }
    const headers = await getQuizAttestationHeaders(input.eventId, {
      baseUrl: input.baseUrl,
      expectedUserId: input.expectedUserId,
    });
    if (!headers) throw error;
    return request(headers);
  }
}
