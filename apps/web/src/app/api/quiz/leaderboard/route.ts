import { type NextRequest, NextResponse } from 'next/server';
import {
  invalidInputResponse,
  quizRpcClientErrorResponse,
  requireQuizUser,
  rpcErrorResponse,
} from '@/app/api/quiz/_shared/route-auth';
import { logger } from '@/lib/logger';
import { mapQuizLeaderboardRows } from '@/lib/quiz/map-quiz-leaderboard-rows';
import { readQuizManifestLeaderboard } from '@/lib/quiz/read-quiz-manifest-leaderboard';
import {
  quizLeaderboardProjectionSchema,
  quizLeaderboardQuerySchema,
  quizManifestLeaderboardReaderSchema,
} from '@/schemas/quiz-leaderboard';

export async function GET(request: NextRequest) {
  // Auth first. get_quiz_leaderboard_public is granted to `authenticated` and
  // refuses anyone who is not a customer of the event's merchant (QZ031) — this
  // is not a public board.
  const auth = await requireQuizUser(request);
  if (auth.response) return auth.response;

  const parsed = quizLeaderboardQuerySchema.safeParse({
    eventId: request.nextUrl.searchParams.get('eventId') ?? undefined,
  });
  if (!parsed.success) {
    return invalidInputResponse(parsed.error.flatten().fieldErrors);
  }

  let { data, error } = await auth.supabase.rpc(
    'get_quiz_leaderboard_public_v2',
    {
      p_event_id: parsed.data.eventId,
    }
  );

  if (error) {
    const clientErrorResponse = quizRpcClientErrorResponse(error);
    if (clientErrorResponse) return clientErrorResponse;

    logger.error({
      error,
      event: 'get_quiz_leaderboard',
      eventId: parsed.data.eventId,
      message: 'get_quiz_leaderboard RPC failed',
      userId: auth.user.id,
    });
    return rpcErrorResponse();
  }

  if (data && typeof data === 'object' && 'manifest_reader' in data) {
    const reader = quizManifestLeaderboardReaderSchema.safeParse(
      data.manifest_reader
    );
    if (!reader.success) return rpcErrorResponse();

    const board = await readQuizManifestLeaderboard({
      ...reader.data,
      eventId: parsed.data.eventId,
      userId: auth.user.id,
    });
    return board
      ? NextResponse.json(board, {
          headers: { 'Cache-Control': 'private, no-store' },
        })
      : NextResponse.json(
          {
            code: 'QUIZ_LEADERBOARD_PENDING',
            error: 'The leaderboard is temporarily unavailable',
          },
          {
            status: 503,
            headers: {
              'Cache-Control': 'private, no-store',
              'Retry-After': '5',
            },
          }
        );
  }

  // Keep this endpoint as the compatibility path for existing storefronts.
  // Published events use the immutable final projection; active events use
  // the bounded live projection instead of waiting for finalization.
  if (
    data &&
    typeof data === 'object' &&
    data !== null &&
    'status' in data &&
    data.status === 'live_hidden'
  ) {
    const live = await auth.supabase.rpc(
      'get_quiz_live_leaderboard_public_v2',
      {
        p_event_id: parsed.data.eventId,
      }
    );
    if (live.error) {
      const clientErrorResponse = quizRpcClientErrorResponse(live.error);
      if (clientErrorResponse) return clientErrorResponse;
      logger.error({
        error: live.error,
        event: 'get_quiz_live_leaderboard',
        eventId: parsed.data.eventId,
        message: 'get_quiz_live_leaderboard RPC failed',
        userId: auth.user.id,
      });
      return rpcErrorResponse();
    }
    data = live.data;
  }

  const projection = quizLeaderboardProjectionSchema.safeParse(data);
  if (!projection.success) {
    logger.error({
      error: projection.error.flatten(),
      event: 'get_quiz_leaderboard',
      eventId: parsed.data.eventId,
      message: 'get_quiz_leaderboard returned an unexpected shape',
      userId: auth.user.id,
    });
    return rpcErrorResponse();
  }

  const currentPlayer = projection.data.current_player
    ? (mapQuizLeaderboardRows([projection.data.current_player])[0] ?? null)
    : null;

  // The live projection already carries the count from its shared snapshot.
  let participantCount = projection.data.participant_count;
  if (participantCount === undefined) {
    const countResponse = await auth.supabase.rpc(
      'get_quiz_participant_count_public_v2',
      { p_event_id: parsed.data.eventId }
    );
    if (countResponse.error) {
      logger.warn({
        error: countResponse.error,
        event: 'get_quiz_participant_count',
        eventId: parsed.data.eventId,
        message:
          'participant count unavailable; returning leaderboard without it',
        userId: auth.user.id,
      });
    }
    participantCount =
      typeof countResponse.data === 'number' &&
      Number.isInteger(countResponse.data) &&
      countResponse.data >= 0
        ? countResponse.data
        : null;
  }

  return NextResponse.json({
    currentPlayer,
    entries: mapQuizLeaderboardRows(projection.data.entries),
    participantCount,
    status: projection.data.status,
  });
}
