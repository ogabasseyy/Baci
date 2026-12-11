import {
  parseQuizPacingHeaders,
  type QuizPacingHints,
} from '@baci/shared/lib/quiz-pacing';
import { fetch as expoFetch } from 'expo/fetch';
import { supabase } from '@/lib/supabase';
import { quizV2ResultResponseSchema } from '@/schemas/quiz-schemas';
import { getConfiguredQuizEdgeBaseUrl } from './get-configured-quiz-edge-base-url';
import { requestQuizV2 } from './quiz';
import {
  type QuizEdgeCheckInSession,
  resolveQuizEdgeSessionForAttempt,
} from './quiz-edge-session';
import { QUIZ_EDGE_READ_TIMEOUT_MS } from './quiz-request';
import type { QuizServiceOptions, QuizV2Result } from './quiz-types';

export interface QuizResultPacingUpdate extends QuizPacingHints {
  edgeEndsAt: string | null;
}

export interface FetchQuizResultInput extends QuizServiceOptions {
  attemptId: string;
  expectedUserId: string;
  eventId?: string | null;
  onPacingUpdate?: (update: QuizResultPacingUpdate) => void;
}

async function fetchQuizResultFromEdge(
  {
    attemptId,
    expectedUserId,
    onPacingUpdate,
    onResponseHeaders,
  }: FetchQuizResultInput,
  edgeSession: QuizEdgeCheckInSession,
  resultPath: string
): Promise<QuizV2Result | null> {
  const pinnedEdgeBaseUrl = getConfiguredQuizEdgeBaseUrl(
    edgeSession.edgeBaseUrl
  );
  const edgeBaseUrl =
    pinnedEdgeBaseUrl ??
    getConfiguredQuizEdgeBaseUrl(edgeSession.edgeBaseUrl, {
      allowUnconfiguredLegacy: edgeSession.requiresWorkerPin !== true,
    });
  if (!edgeBaseUrl || !edgeSession.ticket) return null;
  // The Worker owns result expiry, including any longer retained archive deadline.

  const headers: Record<string, string> = {
    Accept: 'application/json',
    'X-Baci-Quiz-Contract': '2',
    'X-Baci-Quiz-Ticket': edgeSession.ticket,
  };
  try {
    const { data } = await supabase.auth.getSession();
    const sessionUserId = data.session?.user?.id;
    if (sessionUserId && sessionUserId !== expectedUserId) {
      return null;
    }
    // A legacy origin-issued destination only receives its own scoped ticket.
    if (
      pinnedEdgeBaseUrl &&
      data.session?.access_token &&
      sessionUserId === expectedUserId
    ) {
      headers.Authorization = `Bearer ${data.session.access_token}`;
    }
  } catch {
    // Ticket auth alone suffices for all non-winner edge shard reads.
  }

  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, QUIZ_EDGE_READ_TIMEOUT_MS);
  try {
    const response = await expoFetch(`${edgeBaseUrl}${resultPath}`, {
      method: 'GET',
      redirect: 'error',
      credentials: 'omit',
      headers,
      signal: controller.signal,
    });
    if (!response.ok) {
      if (response.status !== 404) {
        console.warn('[quiz-edge] result read fallback', {
          attemptId,
          status: response.status,
        });
      }
      return null;
    }
    const payload = await response.json().catch(() => null);
    const parsed = quizV2ResultResponseSchema.safeParse(payload);
    if (!parsed.success) {
      console.warn('[quiz-edge] result read invalid payload', { attemptId });
      return null;
    }
    // Only treat finalized edge results as a hit; unmaterialized/pending/
    // unavailable shard responses fall back to the authoritative origin.
    if (parsed.data.availability !== 'final') {
      return null;
    }
    onResponseHeaders?.(response.headers);
    onPacingUpdate?.({
      ...parseQuizPacingHeaders(response.headers),
      edgeEndsAt: edgeSession.endsAt ?? null,
    });
    return parsed.data;
  } catch {
    console.warn('[quiz-edge] result read failed', {
      attemptId,
      reason: timedOut ? 'timeout' : 'network_error',
    });
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchQuizResult(
  input: FetchQuizResultInput
): Promise<QuizV2Result> {
  const { attemptId, baseUrl, eventId, expectedUserId } = input;
  const storedSession = await resolveQuizEdgeSessionForAttempt(
    attemptId,
    expectedUserId
  );
  const ownedSession =
    storedSession?.expectedUserId === expectedUserId
      ? storedSession
      : undefined;
  const scopedEventId = eventId || ownedSession?.eventId;
  const eventQuery = scopedEventId
    ? `?eventId=${encodeURIComponent(scopedEventId)}`
    : '';
  const resultPath = `/api/quiz/attempts/${encodeURIComponent(attemptId)}/result${eventQuery}`;
  if (ownedSession && ownedSession.eventId === scopedEventId) {
    const edgeResult = await fetchQuizResultFromEdge(
      input,
      ownedSession,
      resultPath
    );
    if (edgeResult) return edgeResult;
  }

  const shouldReadHeaders = Boolean(
    input.onResponseHeaders || input.onPacingUpdate
  );
  return requestQuizV2(
    resultPath,
    { method: 'GET' },
    quizV2ResultResponseSchema,
    {
      baseUrl,
      expectedUserId,
      ...(shouldReadHeaders
        ? {
            onResponseHeaders: (headers: Headers) => {
              input.onResponseHeaders?.(headers);
              input.onPacingUpdate?.({
                ...parseQuizPacingHeaders(headers),
                edgeEndsAt: ownedSession?.endsAt ?? null,
              });
            },
          }
        : {}),
    }
  );
}
