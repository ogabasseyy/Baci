import { type NextRequest, NextResponse } from 'next/server';
import {
  requireQuizV2Contract,
  requireQuizV2Runtime,
} from '@/app/api/quiz/_shared/quiz-v2-contract';
import {
  parseQuizV2ActiveAttempt,
  parseQuizV2PublicResult,
  parseQuizV2RawResult,
} from '@/app/api/quiz/_shared/quiz-v2-projection';
import {
  invalidInputResponse,
  requireQuizUser,
  rpcErrorResponse,
} from '@/app/api/quiz/_shared/route-auth';
import { logger } from '@/lib/logger';
import { createQuizResultClaimToken } from '@/lib/quiz/quiz-result-claim';
import { readQuizManifestAttempt } from '@/lib/quiz/read-quiz-manifest-attempt';
import { QuizVoucherTokenConfigError } from '@/lib/quiz-voucher-token';
import {
  quizActiveAttemptQuerySchema,
  quizAttemptParamsSchema,
} from '@/schemas/quiz';
import { quizManifestLeaderboardReaderSchema } from '@/schemas/quiz-leaderboard';
import { getAttemptPrizeAwardClaim } from '../answers/submit-answer-helpers';
import {
  addSignedPrizeClaim,
  voucherTokenConfigResponse,
} from '../answers/submit-answer-voucher';

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ attemptId: string }> }
) {
  const auth = await requireQuizUser(request);
  if (auth.response) return auth.response;
  const contractResponse = requireQuizV2Contract(request);
  if (contractResponse) return contractResponse;

  const parsedParams = quizAttemptParamsSchema.safeParse(await context.params);
  if (!parsedParams.success) {
    return invalidInputResponse(parsedParams.error.flatten().fieldErrors);
  }
  const eventHint = request.nextUrl.searchParams.get('eventId');
  const event =
    eventHint === null
      ? null
      : quizActiveAttemptQuerySchema.safeParse({ eventId: eventHint });
  if (event && !event.success)
    return invalidInputResponse(event.error.flatten().fieldErrors);
  const eventId = event?.data.eventId;

  const runtimeResponse = await requireQuizV2Runtime(auth.supabase);
  if (runtimeResponse) return runtimeResponse;

  const { data, error } = await auth.supabase.rpc(
    'get_quiz_attempt_result_v2',
    {
      p_attempt_id: parsedParams.data.attemptId,
      ...(eventId ? { p_event_id: eventId } : {}),
    }
  );
  if (error) return rpcErrorResponse();
  const raw = parseQuizV2RawResult(data);
  if (!raw.success) return rpcErrorResponse();

  if (
    raw.data.availability === 'unavailable' &&
    raw.data.reason === 'not_found'
  ) {
    const fromEdge = parseQuizV2PublicResult(
      await readQuizManifestAttempt({
        ...(eventId ? { kind: 'result-scoped', eventId } : { kind: 'result' }),
        attemptId: parsedParams.data.attemptId,
        userId: auth.user.id,
      })
    );
    const missed =
      !fromEdge.success ||
      (fromEdge.data.availability === 'unavailable' &&
        fromEdge.data.reason === 'not_found');
    if (missed && eventId) {
      const { data: scope, error: scopeError } = await auth.supabase.rpc(
        'get_quiz_manifest_result_recovery_scope_v2',
        { p_event_id: eventId }
      );
      if (scopeError) return rpcErrorResponse();
      const reader = quizManifestLeaderboardReaderSchema.safeParse(scope);
      if (reader.success) {
        const terminal = parseQuizV2ActiveAttempt(
          await readQuizManifestAttempt({
            ...reader.data,
            kind: 'active',
            eventId,
            userId: auth.user.id,
          })
        );
        const headers = { 'Cache-Control': 'private, no-store' };
        // The shard can be awaiting publication or unreachable. Without a
        // valid response neither the attempt nor its state is confirmed.
        if (!terminal.success)
          return NextResponse.json(
            {
              code: 'QUIZ_MANIFEST_RESULT_RETRY',
              error: 'Quiz result recovery is temporarily unavailable',
            },
            { status: 503, headers: { ...headers, 'Retry-After': '5' } }
          );
        // The event's publication may have committed between shard reads.
        if (
          terminal.data.availability === 'pending_results' &&
          terminal.data.attemptId === parsedParams.data.attemptId
        )
          return NextResponse.json(
            {
              attemptId: parsedParams.data.attemptId,
              availability: 'pending',
              availableAt: null,
            },
            { headers }
          );
      }
    }
    if (
      fromEdge.success &&
      fromEdge.data.attemptId === parsedParams.data.attemptId &&
      (fromEdge.data.availability !== 'final' ||
        (!fromEdge.data.claim && !fromEdge.data.prizeClaim))
    )
      return NextResponse.json(fromEdge.data, {
        headers: { 'Cache-Control': 'private, no-store' },
      });
  }

  const { claimMetadata, ...publicResult } = raw.data;
  let claim: { expiresAt: string; token: string } | undefined;
  let prizeClaim: unknown;
  if (raw.data.availability === 'final' && claimMetadata) {
    try {
      const token = createQuizResultClaimToken({
        awardId: claimMetadata.awardId,
        expiresAt: claimMetadata.expiresAt,
        userId: auth.user.id,
      });
      if (token) claim = { expiresAt: claimMetadata.expiresAt, token };
    } catch {
      logger.error({
        attemptId: parsedParams.data.attemptId,
        event: 'quiz_result_claim_signing_failed',
        message: 'Quiz result claim signing failed',
        userId: auth.user.id,
      });
      return rpcErrorResponse();
    }

    const award = await getAttemptPrizeAwardClaim(
      auth.supabase,
      parsedParams.data.attemptId,
      auth.user.id
    );
    if (award.error || !award.claim) {
      logger.error({
        attemptId: parsedParams.data.attemptId,
        event: 'quiz_result_prize_claim_lookup_failed',
        message: 'Quiz result prize claim lookup failed',
        userId: auth.user.id,
      });
      return rpcErrorResponse();
    }
    if (award.claim.awardId !== claimMetadata.awardId) {
      logger.error({
        attemptId: parsedParams.data.attemptId,
        event: 'quiz_result_prize_claim_mismatch',
        message: 'Quiz result prize claim did not match the persisted award',
        userId: auth.user.id,
      });
      return rpcErrorResponse();
    }
    try {
      const signedPrize = addSignedPrizeClaim(
        { prizeClaim: award.claim },
        auth.user.id,
        claimMetadata.expiresAt
      );
      if (
        !signedPrize ||
        typeof signedPrize !== 'object' ||
        !('prizeClaim' in signedPrize)
      ) {
        return rpcErrorResponse();
      }
      prizeClaim = signedPrize.prizeClaim;
    } catch (error) {
      if (error instanceof QuizVoucherTokenConfigError) {
        return voucherTokenConfigResponse();
      }
      throw error;
    }
  }

  const projection = parseQuizV2PublicResult({
    ...publicResult,
    ...(claim ? { claim } : {}),
    ...(prizeClaim ? { prizeClaim } : {}),
  });
  if (!projection.success) {
    logger.error({
      attemptId: parsedParams.data.attemptId,
      event: 'quiz_result_v2_invalid_projection',
      issues: projection.error.issues,
      message: 'get_quiz_attempt_result_v2 returned an invalid projection',
      userId: auth.user.id,
    });
    return rpcErrorResponse();
  }
  return NextResponse.json(projection.data);
}
