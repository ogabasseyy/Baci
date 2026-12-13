import { type QuizControlStateSnapshot, QuizRoomError } from './contracts';
import type { RankProjectionNamespace } from './published-rank-projection';
import {
  buildQuizPacingHeaders,
  resolveQuizPacingProfile,
} from './quiz-pacing';
import {
  assertReadSourceFresh,
  edgeReadCache,
  type PlayerBucket,
  readLiveFanout,
  type SharedStandings,
} from './read-fanout';
import { readPublishedRank } from './read-published-rank';
import { type ReplicaRead, readViaReplica } from './read-replica';
import {
  requireConfiguredSecret,
  verifyAdmissionTicket,
  verifyBearerJwt,
} from './ticket';

type ReadEnv = Parameters<typeof readViaReplica>[0] & {
  QUIZ_JWT_SECRET?: string;
  QUIZ_PUBLISHED_RANK_REPLICA?: RankProjectionNamespace;
  QUIZ_PUBLISHED_RANK_READS_ENABLED?: string;
  QUIZ_TICKET_SECRET?: string;
};

function jsonResponse(body: unknown, status: number, headers: HeadersInit) {
  const responseHeaders = new Headers(headers);
  responseHeaders.set('Content-Type', 'application/json; charset=utf-8');
  return Response.json(body, { status, headers: responseHeaders });
}

async function readFanoutControl(
  env: ReadEnv,
  eventId: string
): Promise<QuizControlStateSnapshot> {
  const res = await readViaReplica(env, { kind: 'control', eventId });
  if (!res.ok)
    throw new QuizRoomError(
      'QUIZ_STATUS_UNAVAILABLE',
      'Coordinator status unavailable',
      503
    );
  return (await res.json()) as QuizControlStateSnapshot;
}

type RankReplicaResult = {
  standings: SharedStandings;
  positions: PlayerBucket;
};

async function readFanoutRank<K extends keyof RankReplicaResult>(
  env: ReadEnv,
  kind: K,
  query: Omit<ReplicaRead, 'kind'>
): Promise<RankReplicaResult[K]> {
  const response = await readViaReplica(env, { ...query, kind });
  if (!response.ok)
    throw new QuizRoomError(
      'QUIZ_RANK_UNAVAILABLE',
      'Live standings unavailable',
      503
    );
  return response.json<RankReplicaResult[K]>();
}

export async function handleReadFanoutRoute(
  request: Request,
  url: URL,
  env: ReadEnv
): Promise<Response | null> {
  if (request.method !== 'GET') return null;
  const path = url.pathname;
  if (path === '/api/quiz/leaderboard/live') {
    const eventId = url.searchParams.get('eventId');
    if (!eventId) {
      throw new QuizRoomError(
        'QUIZ_INVALID_INPUT',
        'eventId query parameter is required',
        400
      );
    }
    const ticketHeader = request.headers.get('X-Baci-Quiz-Ticket');
    let merchantId: string;
    let customerId: string;
    let userId: string;
    if (ticketHeader) {
      const ticketSecret = requireConfiguredSecret(
        env.QUIZ_TICKET_SECRET,
        'QUIZ_TICKET_SECRET'
      );
      const ticket = await verifyAdmissionTicket(ticketHeader, {
        secret: ticketSecret,
        expectedEventId: eventId,
        nowMs: Date.now(),
      });
      merchantId = ticket.merchantId;
      customerId = ticket.customerId;
      userId = ticket.userId;
    } else {
      const jwtSecret = requireConfiguredSecret(
        env.QUIZ_JWT_SECRET,
        'QUIZ_JWT_SECRET'
      );
      const user = await verifyBearerJwt(request.headers.get('Authorization'), {
        secret: jwtSecret,
        nowMs: Date.now(),
      });
      if (user.eventId && user.eventId !== eventId) {
        throw new QuizRoomError('QZ031', 'not_authorized', 403);
      }
      if (!user.merchantId || !user.customerId) {
        throw new QuizRoomError(
          'QUIZ_JWT_CLAIMS_MISSING',
          'Bearer JWT missing required merchantId or customerId claims',
          403
        );
      }
      merchantId = user.merchantId;
      customerId = user.customerId;
      userId = user.userId;
    }
    const cached = edgeReadCache(url.origin);
    const control = await cached(`control:${eventId}`, () =>
      readFanoutControl(env, eventId)
    );
    const input = { eventId, merchantId, customerId, userId, control, cached };
    const replicas =
      env.QUIZ_PUBLISHED_RANK_READS_ENABLED === 'true'
        ? env.QUIZ_PUBLISHED_RANK_REPLICA
        : undefined;
    const board = replicas
      ? await readPublishedRank({
          ...input,
          namespace: replicas,
        })
      : await readLiveFanout({
          ...input,
          loadStandings: () =>
            readFanoutRank(env, 'standings', { eventId, control }),
          loadPositions: (bucket, version) =>
            readFanoutRank(env, 'positions', {
              eventId,
              control,
              bucket,
              version,
            }),
        });
    const pacing = resolveQuizPacingProfile(board.participantCount);
    return jsonResponse(board, 200, {
      'Cache-Control': 'private, no-store',
      ...buildQuizPacingHeaders(pacing, 'live'),
    });
  }

  const statusMatch = /^\/api\/quiz\/events\/([^/]+)\/status$/.exec(path);
  if (statusMatch?.[1]) {
    const eventId = statusMatch[1];
    const snapshot = await edgeReadCache(url.origin)(`control:${eventId}`, () =>
      readFanoutControl(env, eventId)
    );
    const pub = snapshot?.publishedEvents?.[eventId];
    const cancelled =
      Boolean(snapshot?.cancelledEvents?.[eventId]) ||
      pub?.eventStatus === 'cancelled';
    if (!pub && !cancelled) assertReadSourceFresh(snapshot, Date.now());
    return jsonResponse(
      {
        eventId,
        status: cancelled ? 'cancelled' : pub ? 'completed' : 'active',
        resultsPublishedAt:
          !cancelled && pub ? new Date(pub.publishedAtMs).toISOString() : null,
      },
      200,
      { 'Cache-Control': 'public, max-age=3' }
    );
  }
  return null;
}
