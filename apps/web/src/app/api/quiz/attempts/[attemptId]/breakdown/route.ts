import { quizAnswerBreakdownSchema } from '@baci/shared/schemas/quiz-answer-breakdown';
import { type NextRequest, NextResponse } from 'next/server';
import { requireQuizV2Contract } from '@/app/api/quiz/_shared/quiz-v2-contract';
import {
  invalidInputResponse,
  requireQuizUser,
  rpcErrorResponse,
} from '@/app/api/quiz/_shared/route-auth';
import { readQuizManifestAttempt } from '@/lib/quiz/read-quiz-manifest-attempt';
import {
  quizActiveAttemptQuerySchema,
  quizAttemptParamsSchema,
} from '@/schemas/quiz';
import { quizAnswerBreakdownScopeSchema } from '@/schemas/quiz-answer-breakdown-scope';

const headers = { 'Cache-Control': 'private, no-store' };

function unavailable() {
  return NextResponse.json(
    { error: 'Quiz answer breakdown is unavailable' },
    { status: 404, headers }
  );
}

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ attemptId: string }> }
) {
  const auth = await requireQuizUser(request);
  if (auth.response) return auth.response;
  const contract = requireQuizV2Contract(request);
  if (contract) return contract;

  const attempt = quizAttemptParamsSchema.safeParse(await context.params);
  if (!attempt.success) {
    return invalidInputResponse(attempt.error.flatten().fieldErrors);
  }
  const event = quizActiveAttemptQuerySchema.safeParse({
    eventId: request.nextUrl.searchParams.get('eventId'),
  });
  if (!event.success) {
    return invalidInputResponse(event.error.flatten().fieldErrors);
  }
  const attemptId = attempt.data.attemptId.toLowerCase();
  const eventId = event.data.eventId.toLowerCase();
  const { data, error } = await auth.supabase.rpc(
    'get_quiz_attempt_answer_breakdown_v2',
    {
      p_attempt_id: attemptId,
      p_event_id: eventId,
    }
  );
  if (error) return rpcErrorResponse();
  if (data === null) return unavailable();
  const scope = quizAnswerBreakdownScopeSchema.safeParse(data);
  if (!scope.success) return rpcErrorResponse();

  if (scope.data.kind === 'postgres') {
    return NextResponse.json({ breakdown: scope.data.breakdown }, { headers });
  }
  const { customerId, roomId } = scope.data;
  if (!roomId.startsWith(`${eventId}:room-`)) return unavailable();
  let edgeResult: unknown;
  try {
    edgeResult = await readQuizManifestAttempt({
      kind: 'answer-breakdown',
      eventId,
      attemptId,
      userId: auth.user.id,
      customerId,
      roomId,
    });
  } catch {
    return NextResponse.json(
      { error: 'Quiz answer breakdown is temporarily unavailable' },
      { status: 503, headers }
    );
  }
  if (edgeResult === null) return unavailable();
  const result = quizAnswerBreakdownSchema.safeParse(edgeResult);
  return result.success
    ? NextResponse.json(result.data, { headers })
    : rpcErrorResponse();
}
