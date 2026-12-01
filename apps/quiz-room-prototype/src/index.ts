/// <reference path="../.wrangler-types/worker-configuration.d.ts" />
import { DurableObject } from 'cloudflare:workers';
import type {
  QuizAdmissionTicket,
  QuizAttemptBundle,
  QuizControlStateSnapshot,
  QuizEventConfig,
  QuizIntegrityTier,
  QuizLiveRankSubmission,
  QuizPackedQueueMessage,
  QuizPlatform,
  QuizRoomSealMode,
} from './contracts';
import { QuizRoomError } from './contracts';
import {
  createEmptyControlState,
  QuizControlStateStore,
} from './control-state';
import { EventCoordinatorEngine } from './coordinator';
import {
  CoordinatorAlarmController,
  type CoordinatorAlarmStorageLike,
} from './coordinator-alarm-controller';
import { handleDemoWorkerRoute } from './demo-routes';
import {
  type DemoRoundState,
  DemoStateEngine,
  type DemoTelemetryInput,
} from './demo-state';
import {
  issueEdgeAttestationChallenge,
  verifyEdgeAttestationChallenge,
} from './edge-attestation';
import {
  isEventsSnapshotFresh,
  parseEventsSnapshotPayload,
  projectEventsSnapshotAtTime,
  type QuizEventsSnapshot,
} from './events-edge-cache';
import { orchestrateInitRooms } from './init-rooms-orchestrator';
import { parseInitRoomsPayload } from './init-rooms-validation';
import { LiveRankIndexEngine } from './live-rank';
import {
  orchestrateMaterializeShards,
  parseMaterializeShardsPayload,
} from './materialize-shards-orchestrator';
import {
  handleQuizQueueBatch,
  type QuizQueueBatchLike,
} from './queue-consumer';
import { authenticateResultShardReader } from './result-read-auth';
import {
  computeResultShardIndex,
  type OriginWinnerAwardPayload,
  ResultShardEngine,
} from './result-shard';
import { QuizRoomEngine } from './room-do';
import {
  type CloudflareDoStorageLike,
  CloudflareSqlStorageAdapter,
} from './sqlite-adapter';
import { verifySupabaseAccessTokenWithJwks } from './supabase-jwks';
import {
  requireConfiguredSecret,
  verifyAdmissionTicket,
  verifyBearerJwt,
  verifyInternalCoordinatorAuth,
} from './ticket';

export type * from './batch-packer';
export type * from './contracts';
export type * from './control-state';
export type * from './coordinator';
export type * from './demo-config';
export type * from './demo-finalizer';
export type * from './demo-isp';
export type * from './demo-player-routes';
export type * from './demo-routes';
export type * from './demo-state';
export type * from './demo-ui';
export type * from './live-rank';
export type * from './queue-consumer';
export type * from './result-shard';
export type * from './room-do';
export type * from './sqlite-adapter';
export type * from './ticket';

interface WorkerEnv {
  QUIZ_ROOM: DurableObjectNamespace<QuizRoomDO>;
  LIVE_RANK_INDEX: DurableObjectNamespace<LiveRankIndexDO>;
  RESULT_SHARD: DurableObjectNamespace<ResultShardDO>;
  EVENT_COORDINATOR: DurableObjectNamespace<EventCoordinatorDO>;
  DEMO_STATE: DurableObjectNamespace<DemoStateDO>;
  QUIZ_BATCH_QUEUE?: Queue<QuizPackedQueueMessage>;
  QUIZ_TICKET_SECRET?: string;
  QUIZ_JWT_SECRET?: string;
  QUIZ_INTERNAL_COORDINATOR_SECRET?: string;
  QUIZ_DEMO_INVITE_CODE?: string;
  QUIZ_BATCH_WORKER_JWT?: string;
  SUPABASE_URL?: string;
  SUPABASE_ANON_KEY?: string;
  RESULT_SHARD_COUNT?: string;
  ORIGIN_BASE_URL?: string;
  QUIZ_REQUIRE_EDGE_ATTESTATION?: string;
}

const WEUR_LOCATION_HINT = { locationHint: 'weur' } as const;

function getWeurStub<
  T extends {
    idFromName(name: string): unknown;
    get(id: never, options?: { locationHint?: 'weur' }): unknown;
  },
>(ns: T, name: string): ReturnType<T['get']> {
  return ns.get(ns.idFromName(name) as never, WEUR_LOCATION_HINT) as ReturnType<
    T['get']
  >;
}

const DEMO_STATE_DO_NAME = 'demo-state-weur-v2';

function jsonResponse(
  body: unknown,
  status = 200,
  headers?: HeadersInit
): Response {
  const mergedHeaders = new Headers(headers);
  if (!mergedHeaders.has('Content-Type')) {
    mergedHeaders.set('Content-Type', 'application/json; charset=utf-8');
  }
  return new Response(JSON.stringify(body), { status, headers: mergedHeaders });
}

function errorResponse(error: unknown): Response {
  if (error instanceof QuizRoomError) {
    return jsonResponse(
      { error: error.message, code: error.code },
      error.status
    );
  }
  const message =
    error instanceof Error ? error.message : 'Unexpected quiz worker error';
  return jsonResponse({ error: message, code: 'QUIZ_INTERNAL_ERROR' }, 500);
}

async function readJsonBody<T>(request: Request): Promise<T> {
  let parsed: unknown;
  try {
    parsed = await request.json();
  } catch {
    throw new QuizRoomError('QUIZ_INVALID_JSON', 'Malformed JSON body', 400);
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new QuizRoomError(
      'QUIZ_INVALID_INPUT',
      'Request body must be a JSON object',
      400
    );
  }
  return parsed as T;
}

export class QuizRoomDO extends DurableObject<WorkerEnv> {
  private readonly controlState: QuizControlStateStore;
  private readonly engine: QuizRoomEngine;

  constructor(ctx: DurableObjectState, env: WorkerEnv) {
    super(ctx, env);
    const adapter = new CloudflareSqlStorageAdapter(
      ctx.storage as unknown as CloudflareDoStorageLike
    );
    this.controlState = new QuizControlStateStore();
    this.engine = new QuizRoomEngine({
      roomId: ctx.id.name ?? ctx.id.toString(),
      storage: adapter,
      controlState: this.controlState,
      hooks: {
        onPublishBatches: async (messages) => {
          if (messages.length === 0) return;
          const uuidRe =
            /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
          const sendable = messages.filter((m) =>
            uuidRe.test(m.message.eventId)
          );
          if (sendable.length === 0) return;
          if (
            !env.QUIZ_BATCH_QUEUE ||
            !env.SUPABASE_URL ||
            !env.QUIZ_BATCH_WORKER_JWT
          ) {
            throw new QuizRoomError(
              'QUIZ_QUEUE_NOT_CONFIGURED',
              'Production quiz batch queue delivery is not configured',
              503
            );
          }
          // Enforce Cloudflare Queue sendBatch limits: <= 100 messages AND <= 256 KB total.
          const MAX_BATCH_MESSAGES = 100;
          const MAX_BATCH_BYTES = 240_000;
          let chunk: { body: QuizPackedQueueMessage }[] = [];
          let chunkBytes = 0;
          for (const m of sendable) {
            const msgBytes = Math.max(1, m.byteLength);
            if (
              chunk.length > 0 &&
              (chunk.length >= MAX_BATCH_MESSAGES ||
                chunkBytes + msgBytes > MAX_BATCH_BYTES)
            ) {
              await env.QUIZ_BATCH_QUEUE.sendBatch(chunk);
              chunk = [];
              chunkBytes = 0;
            }
            chunk.push({ body: m.message });
            chunkBytes += msgBytes;
          }
          if (chunk.length > 0) {
            await env.QUIZ_BATCH_QUEUE.sendBatch(chunk);
          }
        },
        onScoreboardTick: async (tick) => {
          if (!env.LIVE_RANK_INDEX || tick.submissions.length === 0) return;
          const rankStub = getWeurStub(env.LIVE_RANK_INDEX, tick.eventId);
          const submissions: QuizLiveRankSubmission[] = tick.submissions.map(
            (s) => ({
              eventId: tick.eventId,
              merchantId: tick.merchantId,
              attemptId: s.attemptId,
              customerId: s.customerId,
              userId: s.userId,
              leaderboardUsername: s.leaderboardUsername,
              score: s.score,
              elapsedMs: s.elapsedMs,
              submittedAtMs: s.submittedAtMs,
              attemptStatus: 'submitted',
            })
          );
          const res = await rankStub.fetch(
            'https://rank.internal/internal/submit-batch',
            {
              method: 'POST',
              body: JSON.stringify({
                eventId: tick.eventId,
                submissions,
                publish: true,
              }),
            }
          );
          if (!res.ok) {
            throw new QuizRoomError(
              'QUIZ_LIVE_RANK_SYNC_FAILED',
              `Live rank batch sync failed (${res.status})`,
              res.status
            );
          }
        },
      },
    });
  }

  private async refreshControlStateIfStale(
    eventId: string,
    nowMs: number
  ): Promise<void> {
    if (this.controlState.isFresh(nowMs) || !this.env.EVENT_COORDINATOR) {
      return;
    }
    const coordStub = getWeurStub(this.env.EVENT_COORDINATOR, eventId);
    const csRes = await coordStub.fetch(
      `https://coord.internal/internal/control-state?eventId=${encodeURIComponent(eventId)}`
    );
    if (!csRes.ok) {
      if (!this.controlState.isFresh(Date.now())) {
        throw new QuizRoomError(
          'QUIZ_CONTROL_STATE_UNAVAILABLE',
          `Failed to refresh control state for event ${eventId} (${csRes.status})`,
          503
        );
      }
      return;
    }
    const snapshot = (await csRes.json()) as QuizControlStateSnapshot;
    this.controlState.applySnapshot(snapshot);
  }

  async alarm(): Promise<void> {
    await this.engine.onAlarm(Date.now());
  }

  async fetch(request: Request): Promise<Response> {
    try {
      const url = new URL(request.url);
      if (request.method === 'POST' && url.pathname === '/internal/init') {
        const config = await readJsonBody<QuizEventConfig>(request);
        const epochHeader = request.headers.get('X-Quiz-Provisioning-Epoch');
        let provisioningEpoch: number | undefined;
        if (epochHeader !== null) {
          const parsedEpoch = Number(epochHeader);
          if (!Number.isInteger(parsedEpoch) || parsedEpoch <= 0) {
            throw new QuizRoomError(
              'QUIZ_INVALID_INPUT',
              'X-Quiz-Provisioning-Epoch must be a positive integer',
              400
            );
          }
          provisioningEpoch = parsedEpoch;
        }
        this.engine.initialize(config, provisioningEpoch);
        if (this.env.EVENT_COORDINATOR) {
          await this.refreshControlStateIfStale(config.eventId, Date.now());
        }
        if (this.controlState.getVersion() === 0) {
          this.controlState.applySnapshot(
            createEmptyControlState(Date.now(), 1)
          );
        }
        return jsonResponse({ ok: true, roomId: this.engine.roomId });
      }
      if (
        request.method === 'POST' &&
        url.pathname === '/internal/control-state'
      ) {
        const snapshot = await readJsonBody<QuizControlStateSnapshot>(request);
        const applied = this.controlState.applySnapshot(snapshot);
        return jsonResponse({
          ok: true,
          applied,
          version: this.controlState.getVersion(),
        });
      }
      if (request.method === 'POST' && url.pathname === '/internal/start') {
        const body = await readJsonBody<{
          ticket: QuizAdmissionTicket;
          integrityTier: QuizIntegrityTier;
          acceptedRulesVersion: string;
          termsAccepted: boolean;
          startRequestId: string;
          appVersion: string;
          platform: QuizPlatform;
        }>(request);
        await this.refreshControlStateIfStale(body.ticket.eventId, Date.now());
        return jsonResponse(
          this.engine.startAttempt({ ...body, nowMs: Date.now() })
        );
      }
      if (request.method === 'POST' && url.pathname === '/internal/answer') {
        const body = await readJsonBody<{
          ticket: QuizAdmissionTicket;
          attemptId: string;
          questionId: string;
          answer: string;
        }>(request);
        const nowMs = Date.now();
        await this.refreshControlStateIfStale(body.ticket.eventId, nowMs);
        return jsonResponse(
          await this.engine.submitAnswer({
            ...body,
            receivedAtMs: nowMs,
          })
        );
      }
      if (request.method === 'POST' && url.pathname === '/internal/resume') {
        const body = await readJsonBody<{ ticket: QuizAdmissionTicket }>(
          request
        );
        await this.refreshControlStateIfStale(body.ticket.eventId, Date.now());
        return jsonResponse(this.engine.resumeAttempt(body.ticket, Date.now()));
      }
      if (request.method === 'POST' && url.pathname === '/internal/seal') {
        const body = await readJsonBody<{
          persistedCloseAtMs: number;
          mode: QuizRoomSealMode;
          eventId: string;
          endsAtMs: number;
        }>(request);
        if (this.env.EVENT_COORDINATOR) {
          const coordStub = getWeurStub(
            this.env.EVENT_COORDINATOR,
            body.eventId
          );
          const csRes = await coordStub.fetch(
            `https://coord.internal/internal/control-state?eventId=${encodeURIComponent(body.eventId)}`
          );
          if (!csRes.ok) {
            throw new QuizRoomError(
              'QUIZ_CONTROL_STATE_UNAVAILABLE',
              `Failed to refresh control state for event ${body.eventId} (${csRes.status})`,
              503
            );
          }
          const snapshot = (await csRes.json()) as QuizControlStateSnapshot;
          this.controlState.applySnapshot(snapshot);
        }
        return jsonResponse(
          await this.engine.seal(body.persistedCloseAtMs, body.mode, {
            eventId: body.eventId,
            endsAtMs: body.endsAtMs,
          })
        );
      }
      if (
        request.method === 'POST' &&
        url.pathname === '/internal/replay-batches'
      ) {
        const body = await readJsonBody<{
          batchIds?: readonly string[];
        }>(request);
        return jsonResponse(
          await this.engine.replayJournaledBatches(body.batchIds)
        );
      }
      if (
        url.pathname === '/internal/batches' ||
        url.pathname === '/internal/bundles'
      ) {
        const bundles = await this.engine.exportCompletedBundles();
        return jsonResponse({ bundles });
      }
      return jsonResponse({ error: 'Not found', code: 'NOT_FOUND' }, 404);
    } catch (error) {
      return errorResponse(error);
    }
  }
}

export class LiveRankIndexDO extends DurableObject<WorkerEnv> {
  private readonly controlState: QuizControlStateStore;
  private readonly engine: LiveRankIndexEngine;

  constructor(ctx: DurableObjectState, env: WorkerEnv) {
    super(ctx, env);
    const adapter = new CloudflareSqlStorageAdapter(
      ctx.storage as unknown as CloudflareDoStorageLike
    );
    this.controlState = new QuizControlStateStore();
    this.engine = new LiveRankIndexEngine({
      storage: adapter,
      controlState: this.controlState,
    });
  }

  private async refreshControlState(eventId: string): Promise<void> {
    if (!this.env.EVENT_COORDINATOR) {
      return;
    }
    const coordStub = getWeurStub(this.env.EVENT_COORDINATOR, eventId);
    const csRes = await coordStub.fetch(
      `https://coord.internal/internal/control-state?eventId=${encodeURIComponent(eventId)}`
    );
    if (!csRes.ok) {
      if (!this.controlState.isFresh(Date.now())) {
        throw new QuizRoomError(
          'QUIZ_CONTROL_STATE_UNAVAILABLE',
          `Failed to refresh control state for event ${eventId} (${csRes.status})`,
          503
        );
      }
      return;
    }
    const snapshot = (await csRes.json()) as QuizControlStateSnapshot;
    this.controlState.applySnapshot(snapshot);
  }

  async fetch(request: Request): Promise<Response> {
    try {
      const url = new URL(request.url);
      if (
        request.method === 'POST' &&
        url.pathname === '/internal/control-state'
      ) {
        const snapshot = await readJsonBody<QuizControlStateSnapshot>(request);
        const applied = this.controlState.applySnapshot(snapshot);
        return jsonResponse({
          ok: true,
          applied,
          version: this.controlState.getVersion(),
        });
      }
      if (
        request.method === 'POST' &&
        url.pathname === '/internal/submit-batch'
      ) {
        const body = await readJsonBody<{
          eventId?: string;
          submissions: readonly QuizLiveRankSubmission[];
          publish?: boolean;
        }>(request);
        const publishNowMs = body.publish === false ? undefined : Date.now();
        return jsonResponse(
          this.engine.recordSubmissionsBatch(body.submissions, publishNowMs)
        );
      }
      if (request.method === 'POST' && url.pathname === '/internal/submit') {
        const body = await readJsonBody<QuizLiveRankSubmission>(request);
        return jsonResponse(this.engine.recordSubmission(body));
      }
      if (request.method === 'POST' && url.pathname === '/internal/publish') {
        const body = await readJsonBody<{ eventId: string }>(request);
        return jsonResponse(
          this.engine.publishSnapshot(body.eventId, Date.now())
        );
      }
      if (
        request.method === 'POST' &&
        url.pathname === '/internal/leaderboard'
      ) {
        const body = await readJsonBody<{
          eventId: string;
          merchantId: string;
          callerCustomerId: string;
          callerUserId: string;
          isTestEvent?: boolean;
        }>(request);
        await this.refreshControlState(body.eventId);
        return jsonResponse(await this.engine.getLiveLeaderboard(body));
      }
      return jsonResponse({ error: 'Not found', code: 'NOT_FOUND' }, 404);
    } catch (error) {
      return errorResponse(error);
    }
  }
}

export class ResultShardDO extends DurableObject<WorkerEnv> {
  private readonly adapter: CloudflareSqlStorageAdapter;
  private readonly defaultControlState: QuizControlStateStore;
  private readonly defaultEngine: ResultShardEngine;
  private readonly eventShards = new Map<
    string,
    { controlState: QuizControlStateStore; engine: ResultShardEngine }
  >();

  constructor(ctx: DurableObjectState, env: WorkerEnv) {
    super(ctx, env);
    this.adapter = new CloudflareSqlStorageAdapter(
      ctx.storage as unknown as CloudflareDoStorageLike
    );
    this.defaultControlState = new QuizControlStateStore();
    this.defaultEngine = this.createEngine(this.defaultControlState);
  }

  private createEngine(controlState: QuizControlStateStore): ResultShardEngine {
    const env = this.env;
    return new ResultShardEngine({
      shardIndex: 0,
      storage: this.adapter,
      controlState,
      hooks: {
        fetchWinnerAwardFromOrigin: async ({
          attemptId,
          authorizationHeader,
        }) => {
          if (!env.ORIGIN_BASE_URL || !authorizationHeader) {
            throw new QuizRoomError(
              'QUIZ_WINNER_ORIGIN_REQUIRED',
              'Winner award lookup requires ORIGIN_BASE_URL and Authorization',
              503
            );
          }
          const res = await fetch(
            `${env.ORIGIN_BASE_URL.replace(/\/$/, '')}/api/quiz/attempts/${encodeURIComponent(attemptId)}/result`,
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
        },
      },
    });
  }

  private getEventShard(eventId: string): {
    controlState: QuizControlStateStore;
    engine: ResultShardEngine;
  } {
    let entry = this.eventShards.get(eventId);
    if (!entry) {
      const controlState = new QuizControlStateStore();
      entry = { controlState, engine: this.createEngine(controlState) };
      this.eventShards.set(eventId, entry);
    }
    return entry;
  }

  private async refreshControlStateIfStale(
    eventId: string,
    nowMs: number
  ): Promise<{
    controlState: QuizControlStateStore;
    engine: ResultShardEngine;
  }> {
    const shard = this.getEventShard(eventId);
    if (shard.controlState.isFresh(nowMs) || !this.env.EVENT_COORDINATOR) {
      return shard;
    }
    const coordStub = getWeurStub(this.env.EVENT_COORDINATOR, eventId);
    const csRes = await coordStub.fetch(
      `https://coord.internal/internal/control-state?eventId=${encodeURIComponent(eventId)}`
    );
    if (csRes.ok) {
      const snapshot = (await csRes.json()) as QuizControlStateSnapshot;
      shard.controlState.applySnapshot(snapshot);
    }
    return shard;
  }

  async fetch(request: Request): Promise<Response> {
    try {
      const url = new URL(request.url);
      if (
        request.method === 'POST' &&
        url.pathname === '/internal/control-state'
      ) {
        const snapshot = await readJsonBody<
          QuizControlStateSnapshot & { eventId?: string }
        >(request);
        const eventId =
          snapshot.eventId ?? url.searchParams.get('eventId') ?? undefined;
        if (eventId) {
          const shard = this.getEventShard(eventId);
          const applied = shard.controlState.applySnapshot(snapshot);
          return jsonResponse({
            ok: true,
            applied,
            version: shard.controlState.getVersion(),
          });
        }
        const applied = this.defaultControlState.applySnapshot(snapshot);
        for (const shard of this.eventShards.values()) {
          shard.controlState.applySnapshot(snapshot);
        }
        return jsonResponse({
          ok: true,
          applied,
          version: this.defaultControlState.getVersion(),
        });
      }
      if (
        request.method === 'GET' &&
        url.pathname === '/internal/is-materialized'
      ) {
        const eventId = url.searchParams.get('eventId')?.trim() ?? '';
        if (!eventId) {
          throw new QuizRoomError(
            'QUIZ_INVALID_INPUT',
            'eventId query parameter is required',
            400
          );
        }
        return jsonResponse(this.defaultEngine.isEventMaterialized(eventId));
      }
      if (
        request.method === 'POST' &&
        url.pathname === '/internal/mark-materialized'
      ) {
        const body = await readJsonBody<{
          eventId?: string;
          nextOffset?: number;
          completed?: boolean;
          completedAtMs?: number;
        }>(request);
        if (
          typeof body.eventId !== 'string' ||
          body.eventId.trim().length === 0
        ) {
          throw new QuizRoomError(
            'QUIZ_INVALID_INPUT',
            'eventId is required',
            400
          );
        }
        this.defaultEngine.recordMaterializationProgress(
          body.eventId.trim(),
          typeof body.nextOffset === 'number' ? body.nextOffset : 0,
          body.completed !== false,
          typeof body.completedAtMs === 'number'
            ? body.completedAtMs
            : Date.now()
        );
        return jsonResponse({ ok: true });
      }
      if (
        request.method === 'POST' &&
        url.pathname === '/internal/materialize'
      ) {
        const rawBody = await readJsonBody<unknown>(request);
        const validated = parseMaterializeShardsPayload(rawBody);
        this.defaultEngine.materializeResultsBatch(
          validated.eventMeta,
          validated.records,
          { publishMetadata: validated.publishMetadata }
        );
        return jsonResponse({ ok: true });
      }
      if (request.method === 'POST' && url.pathname === '/internal/result') {
        const body = await readJsonBody<{
          attemptId: string;
          callerUserId: string;
          expectedEventId?: string;
          authorizationHeader?: string;
        }>(request);
        const eventId = this.defaultEngine.getEventIdForAttempt(body.attemptId);
        const engine = eventId
          ? (await this.refreshControlStateIfStale(eventId, Date.now())).engine
          : this.defaultEngine;
        return jsonResponse(
          await engine.getAttemptResult({
            ...body,
            nowMs: Date.now(),
          })
        );
      }
      if (
        request.method === 'POST' &&
        url.pathname === '/internal/leaderboard'
      ) {
        const body = await readJsonBody<{
          eventId: string;
          callerUserId: string;
          callerCustomerId?: string;
          callerMerchantId?: string;
        }>(request);
        const { engine } = await this.refreshControlStateIfStale(
          body.eventId,
          Date.now()
        );
        return jsonResponse(await engine.getPublishedLeaderboard(body));
      }
      return jsonResponse({ error: 'Not found', code: 'NOT_FOUND' }, 404);
    } catch (error) {
      return errorResponse(error);
    }
  }
}

export class EventCoordinatorDO extends DurableObject<WorkerEnv> {
  private readonly engine: EventCoordinatorEngine;
  private readonly alarmController: CoordinatorAlarmController;

  constructor(ctx: DurableObjectState, env: WorkerEnv) {
    super(ctx, env);
    const adapter = new CloudflareSqlStorageAdapter(
      ctx.storage as unknown as CloudflareDoStorageLike
    );
    this.engine = new EventCoordinatorEngine({
      storage: adapter,
      roomClient: {
        sealRoom: async ({
          eventId,
          roomId,
          persistedCloseAtMs,
          mode,
          endsAtMs,
        }) => {
          const stub = getWeurStub(env.QUIZ_ROOM, roomId);
          const res = await stub.fetch('https://room.internal/internal/seal', {
            method: 'POST',
            body: JSON.stringify({
              eventId,
              persistedCloseAtMs,
              mode,
              endsAtMs,
            }),
          });
          if (!res.ok) {
            throw new QuizRoomError(
              'QUIZ_ROOM_SEAL_FAILED',
              `Room ${roomId} returned ${res.status}`,
              res.status
            );
          }
          const manifest = (await res.json()) as ReturnType<
            QuizRoomEngine['seal']
          > extends Promise<infer R>
            ? R
            : never;
          const uuidRe =
            /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
          if (uuidRe.test(eventId)) {
            if (
              !env.SUPABASE_URL?.startsWith('https://') ||
              !env.QUIZ_BATCH_WORKER_JWT
            ) {
              throw new QuizRoomError(
                'QUIZ_CONFIG_MISSING',
                'HTTPS SUPABASE_URL and QUIZ_BATCH_WORKER_JWT are required to persist room seal',
                503
              );
            }
            const sealUrl = `${env.SUPABASE_URL.replace(/\/$/, '')}/rest/v1/rpc/record_quiz_edge_room_seal_v2`;
            const sealRes = await fetch(sealUrl, {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${env.QUIZ_BATCH_WORKER_JWT}`,
                apikey: env.SUPABASE_ANON_KEY ?? env.QUIZ_BATCH_WORKER_JWT,
              },
              body: JSON.stringify({
                p_event_id: manifest.eventId,
                p_room_id: manifest.roomId,
                p_persisted_close_at: new Date(
                  manifest.persistedCloseAtMs
                ).toISOString(),
                p_event_status: manifest.eventStatus,
                p_attempt_count: manifest.attemptCount,
                p_answer_count: manifest.answerCount,
                p_batch_ids: manifest.batchIds,
                p_batch_count: manifest.batchCount,
                p_room_checksum_sha256: manifest.roomChecksumSha256,
              }),
            });
            if (!sealRes.ok) {
              throw new QuizRoomError(
                'QUIZ_SEAL_PERSIST_FAILED',
                `Failed to persist room seal ${manifest.roomId} to Supabase (${sealRes.status})`,
                502
              );
            }
          }
          return manifest;
        },
      },
    });
    this.alarmController = new CoordinatorAlarmController(
      ctx.storage as unknown as CoordinatorAlarmStorageLike,
      this.engine
    );
  }

  async alarm(): Promise<void> {
    await this.alarmController.runAlarm();
  }

  async fetch(request: Request): Promise<Response> {
    try {
      const url = new URL(request.url);
      if (request.method === 'POST' && url.pathname === '/internal/freeze') {
        const body = await readJsonBody<{
          eventId: string;
          endsAtMs: number;
          expectedRoomIds: readonly string[];
        }>(request);
        this.engine.freezeExpectedRooms(body);
        await this.alarmController.scheduleForEndsAt(body.endsAtMs);
        return jsonResponse({ ok: true });
      }
      if (
        request.method === 'POST' &&
        url.pathname === '/internal/init-rooms/begin'
      ) {
        const body = await readJsonBody<{
          eventId: string;
          endsAtMs: number;
          expectedRoomIds: readonly string[];
          configDigest: string;
          attemptId: string;
          nowMs?: number;
        }>(request);
        const nowMs = body.nowMs ?? Date.now();
        const result = this.engine.beginInitProvisioning({
          ...body,
          nowMs,
        });
        if (result.status === 'already_frozen') {
          await this.alarmController.ensureForEvent(body.eventId, nowMs);
        }
        return jsonResponse({ ok: true, ...result });
      }
      if (
        request.method === 'POST' &&
        url.pathname === '/internal/init-rooms/renew'
      ) {
        const body = await readJsonBody<{
          eventId: string;
          attemptId: string;
          nowMs?: number;
        }>(request);
        this.engine.renewInitProvisioning({
          ...body,
          nowMs: body.nowMs ?? Date.now(),
        });
        return jsonResponse({ ok: true });
      }
      if (
        request.method === 'POST' &&
        url.pathname === '/internal/init-rooms/commit'
      ) {
        const body = await readJsonBody<{
          eventId: string;
          endsAtMs: number;
          expectedRoomIds: readonly string[];
          configDigest: string;
          attemptId: string;
          nowMs?: number;
        }>(request);
        this.engine.commitInitProvisioning({
          ...body,
          nowMs: body.nowMs ?? Date.now(),
        });
        await this.alarmController.scheduleForEndsAt(body.endsAtMs);
        return jsonResponse({ ok: true });
      }
      if (
        request.method === 'POST' &&
        url.pathname === '/internal/init-rooms/release'
      ) {
        const body = await readJsonBody<{
          eventId: string;
          attemptId: string;
        }>(request);
        this.engine.releaseInitProvisioning(body);
        return jsonResponse({ ok: true });
      }
      if (request.method === 'POST' && url.pathname === '/internal/sweep') {
        const body = await readJsonBody<{
          eventId: string;
          mode?: QuizRoomSealMode;
          maxRoomsPerSweep?: number;
        }>(request);
        const snapshot = await this.alarmController.runManualSweep(() =>
          this.engine.sweepClose({
            ...body,
            nowMs: Date.now(),
          })
        );
        return jsonResponse(snapshot);
      }
      if (
        request.method === 'GET' &&
        url.pathname === '/internal/control-state'
      ) {
        const eventId = url.searchParams.get('eventId');
        if (!eventId) {
          throw new QuizRoomError(
            'QUIZ_INVALID_INPUT',
            'eventId query parameter is required',
            400
          );
        }
        const snapshot =
          await this.alarmController.readControlStateWithSelfHeal(eventId);
        if (!snapshot) {
          return jsonResponse(
            { error: 'Control state not initialized', code: 'NOT_FOUND' },
            404
          );
        }
        return jsonResponse(snapshot);
      }
      if (
        request.method === 'POST' &&
        url.pathname === '/internal/control-state'
      ) {
        const body = await readJsonBody<{
          eventId: string;
          snapshot: QuizControlStateSnapshot;
        }>(request);
        const result = this.engine.setControlState(body.eventId, body.snapshot);
        await this.alarmController.ensureForEvent(body.eventId);
        return jsonResponse(result);
      }
      if (
        request.method === 'POST' &&
        url.pathname === '/internal/control-state/refresh'
      ) {
        const body = await readJsonBody<{
          eventId: string;
          updatedAtMs?: number;
        }>(request);
        await this.alarmController.ensureForEvent(body.eventId);
        return jsonResponse(
          this.engine.refreshControlStateFreshness(
            body.eventId,
            body.updatedAtMs ?? Date.now()
          )
        );
      }
      if (
        request.method === 'POST' &&
        url.pathname === '/internal/events-snapshot'
      ) {
        const snapshot = parseEventsSnapshotPayload(
          await readJsonBody(request),
          Date.now()
        );
        await this.ctx.storage.put('events_snapshot', snapshot);
        return jsonResponse({
          ok: true,
          merchantId: snapshot.merchantId,
          eventCount: snapshot.events.length,
          updatedAtMs: snapshot.updatedAtMs,
        });
      }
      if (
        request.method === 'GET' &&
        url.pathname === '/internal/events-snapshot'
      ) {
        const nowMs = Date.now();
        const snapshot =
          await this.ctx.storage.get<QuizEventsSnapshot>('events_snapshot');
        if (!isEventsSnapshotFresh(snapshot, nowMs)) {
          return jsonResponse(
            {
              error: 'No fresh cached quiz events snapshot',
              code: snapshot
                ? 'QUIZ_SNAPSHOT_STALE'
                : 'QUIZ_SNAPSHOT_NOT_FOUND',
            },
            404
          );
        }
        const limitParam = url.searchParams.get('limit');
        const offsetParam = url.searchParams.get('offset');
        const limit =
          limitParam !== null ? Number.parseInt(limitParam, 10) : undefined;
        const offset =
          offsetParam !== null ? Number.parseInt(offsetParam, 10) : undefined;
        const headers: Record<string, string> = {
          'Cache-Control': 'public, max-age=2',
        };
        if (snapshot.hasActiveTestEvents) {
          headers['X-Baci-Quiz-Has-Test-Events'] = '1';
        }
        return jsonResponse(
          projectEventsSnapshotAtTime(snapshot, nowMs, { limit, offset }),
          200,
          headers
        );
      }
      return jsonResponse({ error: 'Not found', code: 'NOT_FOUND' }, 404);
    } catch (error) {
      return errorResponse(error);
    }
  }
}

export class DemoStateDO extends DurableObject<WorkerEnv> {
  private readonly engine: DemoStateEngine;

  constructor(ctx: DurableObjectState, env: WorkerEnv) {
    super(ctx, env);
    const adapter = new CloudflareSqlStorageAdapter(
      ctx.storage as unknown as CloudflareDoStorageLike
    );
    this.engine = new DemoStateEngine(adapter);
  }

  async fetch(request: Request): Promise<Response> {
    try {
      const url = new URL(request.url);
      if (url.pathname === '/internal/demo/setup-round') {
        const state = await readJsonBody<DemoRoundState>(request);
        this.engine.setActiveRound(state);
        return jsonResponse({ ok: true, ...state });
      }
      if (url.pathname === '/internal/demo/active') {
        return jsonResponse(this.engine.getActiveRound());
      }
      if (url.pathname === '/internal/demo/reconciled') {
        const body = await readJsonBody<{
          eventId: string;
          publishedAtMs: number;
        }>(request);
        this.engine.markRoundReconciled(body.eventId, body.publishedAtMs);
        return jsonResponse({ ok: true });
      }
      if (url.pathname === '/internal/demo/check-in') {
        const body = await readJsonBody<{ roomId?: string }>(request);
        return jsonResponse(this.engine.allocateCheckIn(body.roomId));
      }
      if (url.pathname === '/internal/demo/telemetry') {
        const body = await readJsonBody<DemoTelemetryInput>(request);
        const result = this.engine.recordTelemetry(body, Date.now());
        return jsonResponse({ ok: true, ...result });
      }
      if (url.pathname === '/internal/demo/report') {
        return jsonResponse(this.engine.buildReport(Date.now()));
      }
      return jsonResponse({ error: 'Not found', code: 'NOT_FOUND' }, 404);
    } catch (error) {
      return errorResponse(error);
    }
  }
}

function getShardCount(env: WorkerEnv): number {
  const parsed = Number.parseInt(env.RESULT_SHARD_COUNT ?? '16', 10);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : 16;
}

export default {
  async fetch(request: Request, env: WorkerEnv): Promise<Response> {
    try {
      const url = new URL(request.url);
      const path = url.pathname;

      const demoRes = await handleDemoWorkerRoute(request, url, {
        QUIZ_TICKET_SECRET: env.QUIZ_TICKET_SECRET,
        QUIZ_JWT_SECRET: env.QUIZ_JWT_SECRET,
        QUIZ_INTERNAL_COORDINATOR_SECRET: env.QUIZ_INTERNAL_COORDINATOR_SECRET,
        QUIZ_DEMO_INVITE_CODE: env.QUIZ_DEMO_INVITE_CODE,
        RESULT_SHARD_COUNT: env.RESULT_SHARD_COUNT,
        callDemoDo: (internalPath, body) => {
          const stub = getWeurStub(env.DEMO_STATE, DEMO_STATE_DO_NAME);
          return stub.fetch(`https://demo.internal${internalPath}`, {
            method: 'POST',
            ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
          });
        },
        initRoom: async (roomId, config) => {
          const stub = getWeurStub(env.QUIZ_ROOM, roomId);
          const res = await stub.fetch('https://room.internal/internal/init', {
            method: 'POST',
            body: JSON.stringify(config),
          });
          if (!res.ok) {
            throw new QuizRoomError(
              'QUIZ_ROOM_INIT_FAILED',
              `Failed to init room ${roomId}`,
              res.status
            );
          }
        },
        freezeCoordinator: async (params) => {
          const stub = getWeurStub(env.EVENT_COORDINATOR, params.eventId);
          const res = await stub.fetch(
            'https://coord.internal/internal/freeze',
            {
              method: 'POST',
              body: JSON.stringify(params),
            }
          );
          if (!res.ok) {
            throw new QuizRoomError(
              'QUIZ_COORDINATOR_FREEZE_FAILED',
              `Failed to freeze coordinator for ${params.eventId}`,
              res.status
            );
          }
        },
        refreshControlState: async (eventId, updatedAtMs) => {
          const stub = getWeurStub(env.EVENT_COORDINATOR, eventId);
          const res = await stub.fetch(
            'https://coord.internal/internal/control-state/refresh',
            {
              method: 'POST',
              body: JSON.stringify({ eventId, updatedAtMs }),
            }
          );
          if (!res.ok) {
            throw new QuizRoomError(
              'QUIZ_COORDINATOR_CS_FAILED',
              `Failed to refresh control state for ${eventId}`,
              res.status
            );
          }
        },
        freezeAndSweepCoordinator: async ({
          eventId,
          endsAtMs,
          roomIds,
          nowMs,
        }) => {
          const stub = getWeurStub(env.EVENT_COORDINATOR, eventId);
          const freezeRes = await stub.fetch(
            'https://coord.internal/internal/freeze',
            {
              method: 'POST',
              body: JSON.stringify({
                eventId,
                endsAtMs,
                expectedRoomIds: roomIds,
              }),
            }
          );
          if (!freezeRes.ok) {
            throw new QuizRoomError(
              'QUIZ_COORDINATOR_FREEZE_FAILED',
              `Failed to freeze coordinator for ${eventId}`,
              freezeRes.status
            );
          }
          const sweepRes = await stub.fetch(
            'https://coord.internal/internal/sweep',
            {
              method: 'POST',
              body: JSON.stringify({ eventId, nowMs }),
            }
          );
          if (!sweepRes.ok) {
            throw new QuizRoomError(
              'QUIZ_COORDINATOR_SWEEP_FAILED',
              `Failed to sweep coordinator for ${eventId}`,
              sweepRes.status
            );
          }
          return (await sweepRes.json()) as {
            persistedCloseAtMs: number | null;
            allRoomsSealed: boolean;
          };
        },
        fetchRoomBundles: async (roomId) => {
          const stub = getWeurStub(env.QUIZ_ROOM, roomId);
          const res = await stub.fetch(
            'https://room.internal/internal/batches',
            {
              method: 'POST',
            }
          );
          if (!res.ok) {
            throw new QuizRoomError(
              'QUIZ_ROOM_BUNDLES_FAILED',
              `Failed to read bundles for room ${roomId}`,
              res.status
            );
          }
          const data = (await res.json()) as { bundles?: QuizAttemptBundle[] };
          return data.bundles ?? [];
        },
        materializeShard: async (shardName, eventMeta, records) => {
          const stub = getWeurStub(env.RESULT_SHARD, shardName);
          const res = await stub.fetch(
            'https://shard.internal/internal/materialize',
            {
              method: 'POST',
              body: JSON.stringify({ eventMeta, records }),
            }
          );
          if (!res.ok) {
            throw new QuizRoomError(
              'QUIZ_SHARD_MATERIALIZE_FAILED',
              `Failed to materialize shard ${shardName}`,
              res.status
            );
          }
        },
        markRoundReconciled: async (eventId, publishedAtMs) => {
          const stub = getWeurStub(env.DEMO_STATE, DEMO_STATE_DO_NAME);
          await stub.fetch('https://demo.internal/internal/demo/reconciled', {
            method: 'POST',
            body: JSON.stringify({ eventId, publishedAtMs }),
          });
        },
      });
      if (demoRes) return demoRes;

      if (request.method === 'POST' && path === '/api/quiz/admin/init-rooms') {
        verifyInternalCoordinatorAuth(
          request.headers.get('Authorization'),
          env.QUIZ_INTERNAL_COORDINATOR_SECRET
        );
        const rawBody = await readJsonBody<unknown>(request);
        const { roomIds, config } = parseInitRoomsPayload(rawBody);
        return jsonResponse(
          await orchestrateInitRooms({
            roomIds,
            config,
            getCoordinatorStub: (eventId) =>
              getWeurStub(env.EVENT_COORDINATOR, eventId),
            getRoomStub: (roomId) => getWeurStub(env.QUIZ_ROOM, roomId),
          })
        );
      }

      if (
        request.method === 'POST' &&
        path === '/api/quiz/admin/materialize-shards'
      ) {
        verifyInternalCoordinatorAuth(
          request.headers.get('Authorization'),
          env.QUIZ_INTERNAL_COORDINATOR_SECRET
        );
        const body = parseMaterializeShardsPayload(await readJsonBody(request));
        const shardCount = getShardCount(env);
        const result = await orchestrateMaterializeShards(body, {
          shardCount,
          materializeShard: async (
            shardName,
            eventMeta,
            records,
            publishMetadata
          ) => {
            const stub = getWeurStub(env.RESULT_SHARD, shardName);
            const res = await stub.fetch(
              'https://shard.internal/internal/materialize',
              {
                method: 'POST',
                body: JSON.stringify({ eventMeta, records, publishMetadata }),
              }
            );
            if (!res.ok) {
              throw new QuizRoomError(
                'QUIZ_SHARD_MATERIALIZE_FAILED',
                `Failed to materialize shard ${shardName}`,
                res.status
              );
            }
          },
        });
        return jsonResponse(result);
      }

      if (request.method === 'POST' && path === '/api/quiz/admin/seal-room') {
        verifyInternalCoordinatorAuth(
          request.headers.get('Authorization'),
          env.QUIZ_INTERNAL_COORDINATOR_SECRET
        );
        const body = await readJsonBody<{
          roomId: string;
          eventId: string;
          endsAtMs: number;
          persistedCloseAtMs: number;
          mode?: QuizRoomSealMode;
        }>(request);
        const roomStub = getWeurStub(env.QUIZ_ROOM, body.roomId);
        return roomStub.fetch('https://room.internal/internal/seal', {
          method: 'POST',
          body: JSON.stringify({
            eventId: body.eventId,
            endsAtMs: body.endsAtMs,
            persistedCloseAtMs: body.persistedCloseAtMs,
            mode: body.mode ?? 'persisted_close',
          }),
        });
      }

      if (
        request.method === 'POST' &&
        path === '/api/quiz/admin/control-state'
      ) {
        verifyInternalCoordinatorAuth(
          request.headers.get('Authorization'),
          env.QUIZ_INTERNAL_COORDINATOR_SECRET
        );
        const body = await readJsonBody<{
          eventId: string;
          snapshot: QuizControlStateSnapshot;
        }>(request);
        const coordStub = getWeurStub(env.EVENT_COORDINATOR, body.eventId);
        return coordStub.fetch(
          'https://coord.internal/internal/control-state',
          {
            method: 'POST',
            body: JSON.stringify(body),
          }
        );
      }

      if (request.method === 'POST' && path === '/api/quiz/admin/heartbeat') {
        verifyInternalCoordinatorAuth(
          request.headers.get('Authorization'),
          env.QUIZ_INTERNAL_COORDINATOR_SECRET
        );
        const body = await readJsonBody<{
          eventId: string;
          updatedAtMs?: number;
        }>(request);
        if (
          typeof body.eventId !== 'string' ||
          body.eventId.trim().length === 0
        ) {
          throw new QuizRoomError(
            'INVALID_EVENT_ID',
            'eventId must be a non-empty string',
            400
          );
        }
        const nowMs = Date.now();
        const updatedAtMs =
          typeof body.updatedAtMs === 'number' &&
          Number.isFinite(body.updatedAtMs)
            ? Math.min(body.updatedAtMs, nowMs)
            : nowMs;
        const coordStub = getWeurStub(env.EVENT_COORDINATOR, body.eventId);
        const refreshRes = await coordStub.fetch(
          'https://coord.internal/internal/control-state/refresh',
          {
            method: 'POST',
            body: JSON.stringify({
              eventId: body.eventId,
              updatedAtMs,
            }),
          }
        );
        if (!refreshRes.ok) {
          throw new QuizRoomError(
            'QUIZ_CONTROL_STATE_REFRESH_FAILED',
            `Failed to refresh coordinator control state for ${body.eventId}`,
            refreshRes.status
          );
        }
        const snapshot = (await refreshRes.json()) as QuizControlStateSnapshot;
        return jsonResponse({
          ok: true,
          eventId: body.eventId,
          updatedAtMs: snapshot.updatedAtMs,
          snapshot,
        });
      }

      if (
        request.method === 'POST' &&
        path === '/api/quiz/admin/events-snapshot'
      ) {
        verifyInternalCoordinatorAuth(
          request.headers.get('Authorization'),
          env.QUIZ_INTERNAL_COORDINATOR_SECRET
        );
        const snapshot = parseEventsSnapshotPayload(
          await readJsonBody(request),
          Date.now()
        );
        const writes: Promise<Response>[] = [
          getWeurStub(
            env.EVENT_COORDINATOR,
            `events-snapshot:id:${snapshot.merchantId}`
          ).fetch('https://coord.internal/internal/events-snapshot', {
            method: 'POST',
            body: JSON.stringify(snapshot),
          }),
        ];
        if (snapshot.merchantSlug) {
          writes.push(
            getWeurStub(
              env.EVENT_COORDINATOR,
              `events-snapshot:slug:${snapshot.merchantSlug}`
            ).fetch('https://coord.internal/internal/events-snapshot', {
              method: 'POST',
              body: JSON.stringify(snapshot),
            })
          );
        }
        const results = await Promise.all(writes);
        const failed = results.find((res) => !res.ok);
        if (failed) {
          return failed;
        }
        return jsonResponse({
          ok: true,
          merchantId: snapshot.merchantId,
          eventCount: snapshot.events.length,
          updatedAtMs: snapshot.updatedAtMs,
        });
      }

      if (request.method === 'GET' && path === '/api/quiz/events') {
        const merchantId = url.searchParams.get('merchantId')?.trim();
        const merchantSlug = url.searchParams
          .get('merchantSlug')
          ?.trim()
          .toLowerCase();
        if (!merchantId && !merchantSlug) {
          throw new QuizRoomError(
            'QUIZ_INVALID_INPUT',
            'merchantId or merchantSlug query parameter is required',
            400
          );
        }
        const UUID_RE =
          /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
        const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;
        if (merchantId && !UUID_RE.test(merchantId)) {
          throw new QuizRoomError(
            'QUIZ_INVALID_INPUT',
            'merchantId must be a valid UUID',
            400
          );
        }
        if (merchantSlug && !SLUG_RE.test(merchantSlug)) {
          throw new QuizRoomError(
            'QUIZ_INVALID_INPUT',
            'merchantSlug must be a valid store slug',
            400
          );
        }
        const stubKey = merchantId
          ? `events-snapshot:id:${merchantId}`
          : `events-snapshot:slug:${merchantSlug}`;
        const forwardParams = new URLSearchParams();
        const limit = url.searchParams.get('limit');
        const offset = url.searchParams.get('offset');
        if (limit !== null) forwardParams.set('limit', limit);
        if (offset !== null) forwardParams.set('offset', offset);
        const qs = forwardParams.toString();

        const edgeCache =
          typeof caches !== 'undefined' && 'default' in caches
            ? (caches as unknown as { default: Cache }).default
            : null;
        const cacheKey = new Request(url.toString(), { method: 'GET' });
        if (edgeCache) {
          const cached = await edgeCache.match(cacheKey);
          if (cached) return cached;
        }

        const coordStub = getWeurStub(env.EVENT_COORDINATOR, stubKey);
        const res = await coordStub.fetch(
          `https://coord.internal/internal/events-snapshot${qs ? `?${qs}` : ''}`,
          { method: 'GET' }
        );
        if (
          edgeCache &&
          res.ok &&
          res.headers.get('X-Baci-Quiz-Has-Test-Events') !== '1'
        ) {
          await edgeCache.put(cacheKey, res.clone()).catch(() => undefined);
        }
        return res;
      }

      if (
        request.method === 'GET' &&
        path === '/api/quiz/admin/materialize-shards'
      ) {
        verifyInternalCoordinatorAuth(
          request.headers.get('Authorization'),
          env.QUIZ_INTERNAL_COORDINATOR_SECRET
        );
        const eventId = url.searchParams.get('eventId')?.trim() ?? '';
        if (!eventId) {
          throw new QuizRoomError(
            'QUIZ_INVALID_INPUT',
            'eventId query parameter is required',
            400
          );
        }
        const shard0 = getWeurStub(env.RESULT_SHARD, `${eventId}:shard:0`);
        return shard0.fetch(
          `https://shard.internal/internal/is-materialized?eventId=${encodeURIComponent(eventId)}`,
          { method: 'GET' }
        );
      }

      if (
        request.method === 'POST' &&
        path === '/api/quiz/admin/materialize-shards'
      ) {
        verifyInternalCoordinatorAuth(
          request.headers.get('Authorization'),
          env.QUIZ_INTERNAL_COORDINATOR_SECRET
        );
        const body = await readJsonBody<{
          eventMeta?: PublishedShardEventMetadata;
          records?: QuizPrivateResultRecord[];
          initializeEmptyShards?: boolean;
          nextOffset?: number;
          markComplete?: boolean;
        }>(request);
        if (
          !body.eventMeta ||
          typeof body.eventMeta !== 'object' ||
          typeof body.eventMeta.eventId !== 'string' ||
          body.eventMeta.eventId.trim().length === 0 ||
          !Array.isArray(body.records)
        ) {
          throw new QuizRoomError(
            'QUIZ_INVALID_INPUT',
            'eventMeta with eventId and records array are required',
            400
          );
        }
        const eventMeta = body.eventMeta;
        const shardCount = getShardCount(env);
        const recordsByShard = new Map<string, QuizPrivateResultRecord[]>();
        const pushToShard = (
          shardName: string,
          rec: QuizPrivateResultRecord
        ) => {
          let list = recordsByShard.get(shardName);
          if (!list) {
            list = [];
            recordsByShard.set(shardName, list);
          }
          list.push(rec);
        };

        for (const rec of body.records) {
          const [attemptShard, eventShard] = await Promise.all([
            computeResultShardIndex(rec.attemptId, rec.userId, shardCount),
            computeResultShardIndex(eventMeta.eventId, rec.userId, shardCount),
          ]);
          pushToShard(`attempt-shard:${attemptShard}`, rec);
          pushToShard(`${eventMeta.eventId}:shard:${eventShard}`, rec);
        }

        if (body.initializeEmptyShards) {
          for (let s = 0; s < shardCount; s += 1) {
            const eventShardName = `${eventMeta.eventId}:shard:${s}`;
            if (!recordsByShard.has(eventShardName)) {
              recordsByShard.set(eventShardName, []);
            }
          }
        }

        const results = await Promise.all(
          Array.from(recordsByShard.entries()).map(
            async ([shardName, shardRecords]) => {
              const stub = getWeurStub(env.RESULT_SHARD, shardName);
              const res = await stub.fetch(
                'https://shard.internal/internal/materialize',
                {
                  method: 'POST',
                  body: JSON.stringify({ eventMeta, records: shardRecords }),
                }
              );
              return { ok: res.ok, shardName, status: res.status };
            }
          )
        );
        const failed = results.find((r) => !r.ok);
        if (failed) {
          throw new QuizRoomError(
            'QUIZ_SHARD_MATERIALIZE_FAILED',
            `Failed to materialize shard ${failed.shardName}`,
            failed.status
          );
        }
        if (body.markComplete || typeof body.nextOffset === 'number') {
          const shard0 = getWeurStub(
            env.RESULT_SHARD,
            `${eventMeta.eventId}:shard:0`
          );
          const completeRes = await shard0.fetch(
            'https://shard.internal/internal/mark-materialized',
            {
              method: 'POST',
              body: JSON.stringify({
                eventId: eventMeta.eventId,
                nextOffset:
                  typeof body.nextOffset === 'number' ? body.nextOffset : 0,
                completed: body.markComplete === true,
                completedAtMs: eventMeta.publishedAtMs ?? Date.now(),
              }),
            }
          );
          if (!completeRes.ok) {
            throw new QuizRoomError(
              'QUIZ_SHARD_MATERIALIZE_FAILED',
              'Failed to persist shard materialization progress',
              completeRes.status
            );
          }
        }
        return jsonResponse({
          ok: true,
          eventId: eventMeta.eventId,
          shardsUpdated: recordsByShard.size,
          recordsWritten: body.records.length,
        });
      }

      if (
        request.method === 'POST' &&
        path === '/api/quiz/attestation/challenge'
      ) {
        const supabaseUrl = requireConfiguredSecret(
          env.SUPABASE_URL,
          'SUPABASE_URL'
        );
        const ticketSecret = requireConfiguredSecret(
          env.QUIZ_TICKET_SECRET,
          'QUIZ_TICKET_SECRET'
        );
        const caller = await verifySupabaseAccessTokenWithJwks(
          request.headers.get('Authorization'),
          { supabaseUrl }
        );
        const body = await readJsonBody<{ eventId?: string }>(request);
        if (
          typeof body.eventId !== 'string' ||
          body.eventId.trim().length === 0
        ) {
          throw new QuizRoomError(
            'QUIZ_INVALID_INPUT',
            'eventId is required',
            400
          );
        }
        const challenge = await issueEdgeAttestationChallenge({
          userId: caller.userId,
          eventId: body.eventId.trim(),
          secret: ticketSecret,
        });
        return jsonResponse(challenge);
      }

      if (
        request.method === 'POST' &&
        path === '/api/quiz/admin/replay-batches'
      ) {
        const MAX_ADMIN_REPLAY_ROOMS = 50;
        const MAX_ADMIN_REPLAY_BATCH_IDS = 200;
        const ADMIN_REPLAY_CONCURRENCY = 5;

        verifyInternalCoordinatorAuth(
          request.headers.get('Authorization'),
          env.QUIZ_INTERNAL_COORDINATOR_SECRET
        );
        const body = await readJsonBody<{
          roomIds?: readonly string[];
          roomId?: string;
          batchIds?: readonly string[];
        }>(request);
        const rawRoomIds =
          Array.isArray(body.roomIds) && body.roomIds.length > 0
            ? body.roomIds
            : typeof body.roomId === 'string' && body.roomId.trim().length > 0
              ? [body.roomId]
              : [];
        if (
          rawRoomIds.length === 0 ||
          rawRoomIds.some(
            (id) => typeof id !== 'string' || id.trim().length === 0
          )
        ) {
          throw new QuizRoomError(
            'INVALID_ROOM_IDS',
            'Provide a non-empty roomId or roomIds array',
            400
          );
        }
        const roomIds = Array.from(new Set(rawRoomIds.map((id) => id.trim())));
        if (roomIds.length > MAX_ADMIN_REPLAY_ROOMS) {
          throw new QuizRoomError(
            'INVALID_ROOM_IDS',
            `roomIds may contain at most ${MAX_ADMIN_REPLAY_ROOMS} rooms per request`,
            400
          );
        }
        let validatedBatchIds: readonly string[] | undefined;
        if (body.batchIds !== undefined) {
          if (!Array.isArray(body.batchIds)) {
            throw new QuizRoomError(
              'INVALID_BATCH_IDS',
              'batchIds must be an array of strings',
              400
            );
          }
          if (body.batchIds.length > MAX_ADMIN_REPLAY_BATCH_IDS) {
            throw new QuizRoomError(
              'INVALID_BATCH_IDS',
              `batchIds may contain at most ${MAX_ADMIN_REPLAY_BATCH_IDS} entries`,
              400
            );
          }
          if (body.batchIds.some((id) => typeof id !== 'string')) {
            throw new QuizRoomError(
              'INVALID_BATCH_IDS',
              'Each batchId must be a string',
              400
            );
          }
          validatedBatchIds = body.batchIds;
        }
        const results: {
          roomId: string;
          ok: boolean;
          replayedCount: number;
          batchIds: readonly string[];
          corruptBatchIds?: readonly string[];
          error?: string;
          status?: number;
        }[] = [];
        for (let i = 0; i < roomIds.length; i += ADMIN_REPLAY_CONCURRENCY) {
          const chunk = roomIds.slice(i, i + ADMIN_REPLAY_CONCURRENCY);
          const chunkResults = await Promise.all(
            chunk.map(async (roomId) => {
              try {
                const roomStub = getWeurStub(env.QUIZ_ROOM, roomId);
                const res = await roomStub.fetch(
                  'https://room.internal/internal/replay-batches',
                  {
                    method: 'POST',
                    body: JSON.stringify({
                      ...(validatedBatchIds !== undefined
                        ? { batchIds: validatedBatchIds }
                        : {}),
                    }),
                  }
                );
                if (!res.ok) {
                  return {
                    roomId,
                    ok: false,
                    replayedCount: 0,
                    batchIds: [] as readonly string[],
                    error: `Failed to replay journaled batches for room ${roomId}`,
                    status: res.status,
                  };
                }
                const data = (await res.json()) as {
                  replayedCount: number;
                  batchIds: readonly string[];
                  corruptBatchIds?: readonly string[];
                };
                return {
                  roomId,
                  ok: true,
                  replayedCount: data.replayedCount,
                  batchIds: data.batchIds,
                  ...(data.corruptBatchIds && data.corruptBatchIds.length > 0
                    ? { corruptBatchIds: data.corruptBatchIds }
                    : {}),
                };
              } catch (err) {
                return {
                  roomId,
                  ok: false,
                  replayedCount: 0,
                  batchIds: [] as readonly string[],
                  error:
                    err instanceof Error
                      ? err.message
                      : `Failed to replay journaled batches for room ${roomId}`,
                  status: 500,
                };
              }
            })
          );
          results.push(...chunkResults);
        }
        const totalReplayed = results.reduce(
          (sum, item) => sum + item.replayedCount,
          0
        );
        const failedRooms = results.filter((item) => !item.ok).length;
        return jsonResponse({
          ok: failedRooms === 0,
          totalReplayed,
          failedRooms,
          rooms: results,
        });
      }

      if (request.method === 'POST' && path === '/api/quiz/coordinator/sweep') {
        verifyInternalCoordinatorAuth(
          request.headers.get('Authorization'),
          env.QUIZ_INTERNAL_COORDINATOR_SECRET
        );
        const body = await readJsonBody<{
          eventId: string;
          mode?: QuizRoomSealMode;
          maxRoomsPerSweep?: number;
        }>(request);
        const coordStub = getWeurStub(env.EVENT_COORDINATOR, body.eventId);
        return coordStub.fetch('https://coord.internal/internal/sweep', {
          method: 'POST',
          body: JSON.stringify(body),
        });
      }

      if (
        request.method === 'POST' &&
        path === '/api/quiz/coordinator/freeze'
      ) {
        verifyInternalCoordinatorAuth(
          request.headers.get('Authorization'),
          env.QUIZ_INTERNAL_COORDINATOR_SECRET
        );
        const body = await readJsonBody<{
          eventId: string;
          endsAtMs: number;
          expectedRoomIds: readonly string[];
        }>(request);
        const coordStub = getWeurStub(env.EVENT_COORDINATOR, body.eventId);
        return coordStub.fetch('https://coord.internal/internal/freeze', {
          method: 'POST',
          body: JSON.stringify(body),
        });
      }

      const startMatch = /^\/api\/quiz\/events\/([^/]+)\/start$/.exec(path);
      if (request.method === 'POST' && startMatch?.[1]) {
        const eventId = startMatch[1];
        const ticketSecret = requireConfiguredSecret(
          env.QUIZ_TICKET_SECRET,
          'QUIZ_TICKET_SECRET'
        );
        const ticketHeader = request.headers.get('X-Baci-Quiz-Ticket') ?? '';
        const ticket = await verifyAdmissionTicket(ticketHeader, {
          secret: ticketSecret,
          expectedEventId: eventId,
          nowMs: Date.now(),
        });
        const rawBody = await readJsonBody<Record<string, unknown>>(request);
        const attestationNonce =
          request.headers.get('X-Baci-Quiz-Attestation-Nonce')?.trim() ||
          (typeof rawBody.attestationNonce === 'string'
            ? rawBody.attestationNonce.trim()
            : '');
        if (attestationNonce) {
          await verifyEdgeAttestationChallenge(attestationNonce, {
            secret: ticketSecret,
            expectedUserId: ticket.userId,
            expectedEventId: eventId,
            nowMs: Date.now(),
          });
        } else if (env.QUIZ_REQUIRE_EDGE_ATTESTATION === 'true') {
          throw new QuizRoomError(
            'QUIZ_ATTESTATION_REQUIRED',
            'Attestation challenge nonce is required',
            401
          );
        }
        const startRequestId =
          typeof rawBody.startRequestId === 'string'
            ? rawBody.startRequestId.trim()
            : '';
        const acceptedRulesVersion =
          typeof rawBody.acceptedRulesVersion === 'string'
            ? rawBody.acceptedRulesVersion.trim()
            : '';
        const appVersion =
          typeof rawBody.appVersion === 'string'
            ? rawBody.appVersion.trim()
            : '';
        const integrityTier = rawBody.integrityTier;
        const platform = rawBody.platform;
        const termsAccepted = rawBody.termsAccepted;
        const UUID_RE =
          /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
        if (
          !UUID_RE.test(startRequestId) ||
          !acceptedRulesVersion ||
          acceptedRulesVersion.length > 64 ||
          !appVersion ||
          appVersion.length > 64 ||
          typeof termsAccepted !== 'boolean' ||
          (integrityTier !== 'basic' &&
            integrityTier !== 'device' &&
            integrityTier !== 'strong') ||
          (platform !== 'android' && platform !== 'ios' && platform !== 'web')
        ) {
          throw new QuizRoomError(
            'QUIZ_INVALID_INPUT',
            'Invalid start payload: startRequestId must be a UUID and integrityTier, acceptedRulesVersion, termsAccepted, appVersion, platform must be valid',
            400
          );
        }
        const body: {
          integrityTier: QuizIntegrityTier;
          acceptedRulesVersion: string;
          termsAccepted: boolean;
          startRequestId: string;
          appVersion: string;
          platform: QuizPlatform;
        } = {
          integrityTier,
          acceptedRulesVersion,
          termsAccepted,
          startRequestId,
          appVersion,
          platform,
        };
        const roomStub = getWeurStub(env.QUIZ_ROOM, ticket.roomId);
        return roomStub.fetch('https://room.internal/internal/start', {
          method: 'POST',
          body: JSON.stringify({ ...body, ticket }),
        });
      }

      const answerMatch = /^\/api\/quiz\/attempts\/([^/]+)\/answers$/.exec(
        path
      );
      if (request.method === 'POST' && answerMatch?.[1]) {
        const attemptId = answerMatch[1];
        const ticketSecret = requireConfiguredSecret(
          env.QUIZ_TICKET_SECRET,
          'QUIZ_TICKET_SECRET'
        );
        const ticketHeader = request.headers.get('X-Baci-Quiz-Ticket') ?? '';
        const ticket = await verifyAdmissionTicket(ticketHeader, {
          secret: ticketSecret,
          nowMs: Date.now(),
        });
        const body = await readJsonBody<Record<string, unknown>>(request);
        const questionId =
          typeof body.questionId === 'string' ? body.questionId.trim() : '';
        const answer =
          typeof body.answer === 'string' ? body.answer.trim() : '';
        if (
          !questionId ||
          questionId.length > 128 ||
          questionId.includes('\u0000') ||
          !answer ||
          answer.length > 1024 ||
          answer.includes('\u0000')
        ) {
          throw new QuizRoomError(
            'QUIZ_INVALID_INPUT',
            'questionId (1..128 chars) and answer (1..1024 chars) are required without NUL bytes',
            400
          );
        }
        const roomStub = getWeurStub(env.QUIZ_ROOM, ticket.roomId);
        return roomStub.fetch('https://room.internal/internal/answer', {
          method: 'POST',
          body: JSON.stringify({
            ticket,
            attemptId,
            questionId,
            answer,
          }),
        });
      }

      const activeMatch = /^\/api\/quiz\/attempts\/([^/]+)\/active$/.exec(path);
      if (
        request.method === 'GET' &&
        (path === '/api/quiz/attempts/active' || activeMatch?.[1])
      ) {
        const ticketSecret = requireConfiguredSecret(
          env.QUIZ_TICKET_SECRET,
          'QUIZ_TICKET_SECRET'
        );
        const ticketHeader = request.headers.get('X-Baci-Quiz-Ticket') ?? '';
        const expectedEventId = url.searchParams.get('eventId') ?? undefined;
        const ticket = await verifyAdmissionTicket(ticketHeader, {
          secret: ticketSecret,
          expectedEventId,
          nowMs: Date.now(),
        });
        const roomStub = getWeurStub(env.QUIZ_ROOM, ticket.roomId);
        return roomStub.fetch('https://room.internal/internal/resume', {
          method: 'POST',
          body: JSON.stringify({ ticket }),
        });
      }

      const resultMatch = /^\/api\/quiz\/attempts\/([^/]+)\/result$/.exec(path);
      if (request.method === 'GET' && resultMatch?.[1]) {
        const attemptId = resultMatch[1];
        const user = await authenticateResultShardReader(request, env);
        const shardIdx = await computeResultShardIndex(
          attemptId,
          user.userId,
          getShardCount(env)
        );
        const shardStub = getWeurStub(
          env.RESULT_SHARD,
          `attempt-shard:${shardIdx}`
        );
        return shardStub.fetch('https://shard.internal/internal/result', {
          method: 'POST',
          body: JSON.stringify({
            attemptId,
            callerUserId: user.userId,
            expectedEventId: user.eventId,
            authorizationHeader:
              request.headers.get('Authorization') ?? undefined,
          }),
        });
      }

      if (request.method === 'GET' && path === '/api/quiz/leaderboard') {
        const eventId = url.searchParams.get('eventId');
        if (!eventId) {
          throw new QuizRoomError(
            'QUIZ_INVALID_INPUT',
            'eventId query parameter is required',
            400
          );
        }
        const user = await authenticateResultShardReader(request, env, {
          expectedEventId: eventId,
        });
        if (!user.merchantId || !user.customerId) {
          throw new QuizRoomError(
            'QUIZ_JWT_CLAIMS_MISSING',
            'Caller credentials missing required merchantId or customerId claims',
            403
          );
        }
        const shardIdx = await computeResultShardIndex(
          eventId,
          user.userId,
          getShardCount(env)
        );
        const shardStub = getWeurStub(
          env.RESULT_SHARD,
          `${eventId}:shard:${shardIdx}`
        );
        return shardStub.fetch('https://shard.internal/internal/leaderboard', {
          method: 'POST',
          body: JSON.stringify({
            eventId,
            callerUserId: user.userId,
            callerCustomerId: user.customerId,
            callerMerchantId: user.merchantId,
          }),
        });
      }

      if (request.method === 'GET' && path === '/api/quiz/leaderboard/live') {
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
          const user = await verifyBearerJwt(
            request.headers.get('Authorization'),
            { secret: jwtSecret, nowMs: Date.now() }
          );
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
        const rankStub = getWeurStub(env.LIVE_RANK_INDEX, eventId);
        return rankStub.fetch('https://rank.internal/internal/leaderboard', {
          method: 'POST',
          body: JSON.stringify({
            eventId,
            merchantId,
            callerCustomerId: customerId,
            callerUserId: userId,
          }),
        });
      }

      const statusMatch = /^\/api\/quiz\/events\/([^/]+)\/status$/.exec(path);
      if (request.method === 'GET' && statusMatch?.[1]) {
        const eventId = statusMatch[1];
        const coordStub = getWeurStub(env.EVENT_COORDINATOR, eventId);
        const csRes = await coordStub.fetch(
          `https://coord.internal/internal/control-state?eventId=${encodeURIComponent(eventId)}`
        );
        if (!csRes.ok) {
          return jsonResponse(
            {
              error: 'Coordinator status unavailable',
              code: 'QUIZ_STATUS_UNAVAILABLE',
            },
            503
          );
        }
        const snapshot = (await csRes.json()) as QuizControlStateSnapshot;
        const pub = snapshot?.publishedEvents?.[eventId];
        const cancelled =
          Boolean(snapshot?.cancelledEvents?.[eventId]) ||
          pub?.eventStatus === 'cancelled';
        return jsonResponse(
          {
            eventId,
            status: cancelled ? 'cancelled' : pub ? 'completed' : 'active',
            resultsPublishedAt:
              !cancelled && pub
                ? new Date(pub.publishedAtMs).toISOString()
                : null,
          },
          200,
          { 'Cache-Control': 'public, max-age=3' }
        );
      }

      return jsonResponse({ error: 'Not found', code: 'NOT_FOUND' }, 404);
    } catch (error) {
      return errorResponse(error);
    }
  },

  async queue(batch: MessageBatch<unknown>, env: WorkerEnv): Promise<void> {
    await handleQuizQueueBatch(batch as QuizQueueBatchLike, env);
  },
};
