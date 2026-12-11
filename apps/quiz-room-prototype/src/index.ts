/// <reference path="../.wrangler-types/worker-configuration.d.ts" />
import { DurableObject } from 'cloudflare:workers';
import { RoomAdmissionControlRefresh } from './admission-control-refresh';
import { type ArchiveRetry, resumeArchiveActivation } from './archive-alarm';
import { ArchiveSettlement } from './archive-settlement';
import { archiveWorkerServices } from './archive-worker-services';
import { assertAdmissionEligible } from './assert-admission-eligible';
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
import {
  handleCoordinatorEdgeInternalRoute,
  propagatePrivacyUpdateToResultShards,
} from './coordinator-edge-internal';
import { CoordinatorEventsSnapshotWriter } from './coordinator-events-snapshot';
import { LIFECYCLE_BATCH_CONTINUE_DELAY_MS } from './coordinator-lifecycle';
import { handleDemoWorkerRoute } from './demo-routes';
import {
  type DemoRoundState,
  DemoStateEngine,
  type DemoTelemetryInput,
} from './demo-state';
import type { AdmissionBindings } from './edge-admission';
import { verifyEdgeAttestationChallenge } from './edge-attestation';
import { handleEdgeOffloadRoute } from './edge-offload-routes';
import { getEventsKvConfig, type QuizEventsKvEnv } from './events-kv-store';
import { fetchOriginWinnerAward } from './fetch-origin-winner-award';
import { handleManifestArchiveRead } from './handle-manifest-archive-read';
import { orchestrateInitRooms } from './init-rooms-orchestrator';
import { parseInitRoomsPayload } from './init-rooms-validation';
import { LiveRankIndexEngine } from './live-rank';
import {
  orchestrateMaterializeShards,
  parseMaterializeShardsPayload,
} from './materialize-shards-orchestrator';
import { parseResultEventScope } from './parse-result-event-scope';
import { persistRoomArchiveReceipt } from './persist-room-archive-receipt';
import {
  deferPausedRankProjection,
  PublishedRankAlarm,
} from './published-rank-alarm';
import { PublishedRankPublisher } from './published-rank-publisher';
import type { PublishedRankReplicaDO } from './published-rank-replica';
import {
  handleQuizQueueBatch,
  type QuizQueueBatchLike,
} from './queue-consumer';
import { readArchiveResultRetention } from './read-archive-result-retention';
import { handleReadFanoutRoute } from './read-fanout-routes';
import type { QuizReadReplicaDO } from './read-replica';
import { readSourceControl } from './read-source-control';
import { authenticateResultShardReader } from './result-read-auth';
import { computeResultShardIndex, ResultShardEngine } from './result-shard';
import { archiveRoomSealCheckpoint } from './room-archive-checkpoint';
import { QuizRoomEngine } from './room-do';
import { routeAdminControlState } from './route-admin-control-state';
import { routeEdgePlayerCheckIn } from './route-edge-player-check-in';
import { routePlayerPassTokenClaim } from './route-player-pass-token-claim';
import { runCoordinatorArchiveAlarm } from './run-coordinator-archive-alarm';
import { quizControlStateSchema } from './schemas/quiz-control-state';
import { rankProjectionStartSchema } from './schemas/rank-projection-start';
import { rankSourceReadSchema } from './schemas/rank-source-read';
import {
  type CloudflareDoStorageLike,
  CloudflareSqlStorageAdapter,
} from './sqlite-adapter';
import {
  requireConfiguredSecret,
  verifyAdmissionTicket,
  verifyInternalCoordinatorAuth,
} from './ticket';

export { AppCheckJtiDO } from './app-check-jti';
export type * from './batch-packer';
export type * from './contracts';
export type * from './control-state';
export type * from './coordinator';
export { CustomerAdmissionDO } from './customer-admission';
export type * from './demo-config';
export type * from './demo-finalizer';
export type * from './demo-isp';
export type * from './demo-player-routes';
export type * from './demo-routes';
export type * from './demo-state';
export type * from './demo-ui';
export { DeviceCapDO } from './device-cap';
export { EmailAdmissionDO } from './email-admission';
export type * from './live-rank';
export { PublishedRankReplicaDO } from './published-rank-replica';
export type * from './queue-consumer';
export { QuizReadReplicaDO } from './read-replica';
export type * from './result-shard';
export type * from './room-do';
export { RoomSlotDO } from './room-slot';
export { SlotAllocatorDO } from './slot-allocator';
export type * from './sqlite-adapter';
export type * from './ticket';

interface WorkerEnv extends AdmissionBindings, QuizEventsKvEnv {
  QUIZ_READ_REPLICA?: DurableObjectNamespace<QuizReadReplicaDO>;
  QUIZ_PUBLISHED_RANK_REPLICA?: DurableObjectNamespace<PublishedRankReplicaDO>;
  QUIZ_PUBLISHED_RANK_READS_ENABLED?: string;
  QUIZ_EDGE_ADMISSION_ENABLED?: string;
  QUIZ_APP_CHECK_PROJECT_NUMBER?: string;
  QUIZ_APP_CHECK_APP_IDS?: string;
  QUIZ_ROOM: DurableObjectNamespace<QuizRoomDO>;
  LIVE_RANK_INDEX: DurableObjectNamespace<LiveRankIndexDO>;
  RESULT_SHARD: DurableObjectNamespace<ResultShardDO>;
  EVENT_COORDINATOR: DurableObjectNamespace<EventCoordinatorDO>;
  DEMO_STATE: DurableObjectNamespace<DemoStateDO>;
  QUIZ_ARCHIVE_SIGNING_SECRET?: string;
  QUIZ_ARCHIVE_R2?: R2Bucket;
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

function withPublicationRetryGuidance(
  response: Response,
  retryAfter = '60'
): Response {
  if (response.status !== 503) return response;
  const headers = new Headers(response.headers);
  headers.set('Cache-Control', 'no-store');
  if (!headers.has('Retry-After')) headers.set('Retry-After', retryAfter);
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

function errorResponse(error: unknown): Response {
  if (error instanceof QuizRoomError) {
    return jsonResponse(
      { error: error.message, code: error.code },
      error.status,
      error.code === 'QUIZ_ADMISSION_COMMIT_PENDING'
        ? { 'Cache-Control': 'private, no-store', 'Retry-After': '2' }
        : undefined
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
  private readonly admissionRefresh = new RoomAdmissionControlRefresh();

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

  private refreshAdmissionControl(eventId: string) {
    return this.admissionRefresh.refresh(this.controlState, () =>
      getWeurStub(this.env.EVENT_COORDINATOR, eventId).fetch(
        `https://coord.internal/internal/control-state?eventId=${encodeURIComponent(eventId)}`
      )
    );
  }

  async alarm(): Promise<void> {
    await this.engine.onAlarm(Date.now());
  }

  async fetch(request: Request): Promise<Response> {
    try {
      const url = new URL(request.url);
      if (
        request.method === 'POST' &&
        url.pathname === '/internal/admission-context'
      ) {
        const config = this.engine.getAdmissionConfig();
        const subject = await readJsonBody<{
          eventId: string;
          customerId: string;
          userId: string;
          emailIdentityRevision?: number;
        }>(request);
        await this.refreshAdmissionControl(config.eventId);
        assertAdmissionEligible(this.controlState, subject, Date.now());
        return jsonResponse(config);
      }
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
        if (this.engine.usesEdgeAdmissions())
          await this.refreshAdmissionControl(body.ticket.eventId);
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
      if (
        request.method === 'POST' &&
        url.pathname === '/internal/answer-breakdown'
      ) {
        const reader =
          await readJsonBody<
            Parameters<QuizRoomEngine['getManifestAnswerBreakdown']>[0]
          >(request);
        return jsonResponse(
          await this.engine.getManifestAnswerBreakdown(reader)
        );
      }
      if (
        request.method === 'POST' &&
        url.pathname === '/internal/manifest-attempt-ownership'
      ) {
        const reader =
          await readJsonBody<
            Parameters<QuizRoomEngine['ownsManifestAttempt']>[0]
          >(request);
        return jsonResponse(this.engine.ownsManifestAttempt(reader));
      }
      if (
        request.method === 'POST' &&
        url.pathname === '/internal/manifest-result-pending'
      ) {
        const reader =
          await readJsonBody<
            Parameters<QuizRoomEngine['getManifestAttemptPendingAt']>[0]
          >(request);
        return jsonResponse(this.engine.getManifestAttemptPendingAt(reader));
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
        const manifest = await this.engine.seal(
          body.persistedCloseAtMs,
          body.mode,
          {
            eventId: body.eventId,
            endsAtMs: body.endsAtMs,
          }
        );
        const archive = await archiveRoomSealCheckpoint(
          manifest,
          this.engine,
          this.env.QUIZ_ARCHIVE_R2,
          this.env.QUIZ_ARCHIVE_SIGNING_SECRET
        );
        return jsonResponse(archive.body, archive.status);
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
  private readonly projection?: PublishedRankAlarm;

  constructor(ctx: DurableObjectState, env: WorkerEnv) {
    super(ctx, env);
    const adapter = new CloudflareSqlStorageAdapter(
      ctx.storage as unknown as CloudflareDoStorageLike
    );
    this.controlState = new QuizControlStateStore();
    const replicas =
      env.QUIZ_PUBLISHED_RANK_READS_ENABLED === 'true'
        ? env.QUIZ_PUBLISHED_RANK_REPLICA
        : undefined;
    this.engine = new LiveRankIndexEngine({
      storage: adapter,
      controlState: this.controlState,
      projectionEnabled: replicas !== undefined,
    });
    if (replicas)
      this.projection = new PublishedRankAlarm(
        ctx.storage,
        new PublishedRankPublisher(adapter, replicas),
        this.engine,
        this.controlState,
        (eventId) => this.refreshControlState(eventId)
      );
  }

  async alarm(): Promise<void> {
    if (this.projection) await this.projection.run();
    else await deferPausedRankProjection(this.ctx.storage);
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
        url.pathname === '/internal/start-projection'
      ) {
        const parsed = rankProjectionStartSchema.safeParse(
          await readJsonBody<unknown>(request)
        );
        if (!parsed.success)
          throw new QuizRoomError(
            'QUIZ_INVALID_INPUT',
            'Invalid rank projection initialization',
            400
          );
        const body = parsed.data;
        this.engine.initializeEventTenant(body.eventId, body.merchantId);
        await this.projection?.schedule(body.eventId, body);
        return jsonResponse({ ok: true });
      }
      if (
        request.method === 'POST' &&
        url.pathname === '/internal/control-state'
      ) {
        const parsed = quizControlStateSchema.safeParse(
          await readJsonBody<unknown>(request)
        );
        if (!parsed.success)
          throw new QuizRoomError(
            'QUIZ_INVALID_INPUT',
            'Invalid rank control state',
            400
          );
        const applied = this.controlState.applySnapshot(parsed.data);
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
        const eventId = body.submissions[0]?.eventId;
        // Arm the durable projection before committing the rank write.
        if (eventId && body.publish !== false)
          await this.projection?.schedule(eventId);
        return jsonResponse(
          this.engine.recordSubmissionsBatch(
            body.submissions,
            body.publish === false ? undefined : Date.now()
          )
        );
      }
      if (request.method === 'POST' && url.pathname === '/internal/submit') {
        const body = await readJsonBody<QuizLiveRankSubmission>(request);
        return jsonResponse(this.engine.recordSubmission(body));
      }
      if (request.method === 'POST' && url.pathname === '/internal/publish') {
        const body = await readJsonBody<{ eventId: string }>(request);
        await this.projection?.schedule(body.eventId);
        return jsonResponse(
          this.engine.publishSnapshot(body.eventId, Date.now())
        );
      }
      if (
        request.method === 'POST' &&
        (url.pathname === '/internal/standings' ||
          url.pathname === '/internal/positions')
      ) {
        const raw = await readJsonBody<Record<string, unknown>>(request);
        const parsed = rankSourceReadSchema.safeParse({
          ...raw,
          kind:
            url.pathname === '/internal/standings' ? 'standings' : 'positions',
        });
        if (!parsed.success)
          throw new QuizRoomError(
            'QUIZ_INVALID_INPUT',
            'Invalid rank source read',
            400
          );
        const body = parsed.data;
        this.controlState.applySnapshot(body.control);
        return jsonResponse(
          body.kind === 'standings'
            ? await this.engine.getSharedStandings(body.eventId)
            : await this.engine.getPositionBucket(
                body.eventId,
                body.bucket,
                body.version
              )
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
        fetchWinnerAwardFromOrigin: (request) =>
          fetchOriginWinnerAward(env.ORIGIN_BASE_URL, request),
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

  private async scheduleRetentionAlarm(
    retentionExpiresAtMs: number
  ): Promise<void> {
    if (!Number.isFinite(retentionExpiresAtMs)) return;
    const currentAlarm = await this.ctx.storage.getAlarm();
    if (currentAlarm === null || retentionExpiresAtMs < currentAlarm) {
      await this.ctx.storage.setAlarm(retentionExpiresAtMs);
    }
  }

  async alarm(): Promise<void> {
    const { nextRetentionMs } = this.defaultEngine.purgeExpiredEvents(
      Date.now()
    );
    if (nextRetentionMs !== null) {
      await this.ctx.storage.setAlarm(nextRetentionMs);
    }
  }

  private readonly lastPublicationCheckMs = new Map<string, number>();

  private async refreshControlStateIfStale(
    eventId: string,
    nowMs: number
  ): Promise<{
    controlState: QuizControlStateStore;
    engine: ResultShardEngine;
  }> {
    const shard = this.getEventShard(eventId);
    if (!this.env.EVENT_COORDINATOR) {
      return shard;
    }
    // Archive settlement commits privacy and publication at the event
    // coordinator. Readers pull its exact version without shard-wide fanout.
    const canCheckPublication =
      nowMs - (this.lastPublicationCheckMs.get(eventId) ?? 0) >= 2_000;
    if (canCheckPublication) this.lastPublicationCheckMs.set(eventId, nowMs);
    if (
      shard.controlState.isFresh(nowMs) &&
      (!canCheckPublication ||
        shard.engine.hasCurrentPublicationMarker(eventId))
    ) {
      return shard;
    }
    const coordStub = getWeurStub(this.env.EVENT_COORDINATOR, eventId);
    const csRes = await coordStub.fetch(
      `https://coord.internal/internal/control-state?eventId=${encodeURIComponent(eventId)}`
    );
    if (!csRes.ok) {
      if (csRes.status === 404) {
        return shard;
      }
      throw new QuizRoomError(
        'QUIZ_CONTROL_STATE_UNAVAILABLE',
        'Unable to verify latest privacy/control state for quiz event',
        503
      );
    }
    const snapshot = (await csRes.json()) as QuizControlStateSnapshot;
    shard.controlState.applySnapshot(snapshot);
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
          body.completed === true,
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
        await this.scheduleRetentionAlarm(
          validated.eventMeta.retentionExpiresAtMs
        );
        return jsonResponse({ ok: true });
      }
      if (
        request.method === 'POST' &&
        url.pathname === '/internal/manifest-active'
      ) {
        const reader =
          await readJsonBody<
            Parameters<ResultShardEngine['recoverManifestAttempt']>[0]
          >(request);
        const { engine } = await this.refreshControlStateIfStale(
          reader.eventId,
          Date.now()
        );
        return jsonResponse(engine.recoverManifestAttempt(reader));
      }
      if (
        request.method === 'POST' &&
        url.pathname === '/internal/answer-breakdown'
      ) {
        const reader = await readJsonBody<{
          eventId: string;
          attemptId: string;
          userId: string;
          customerId: string;
          roomId: string;
        }>(request);
        const query = {
          attemptId: reader.attemptId,
          expectedEventId: reader.eventId,
          callerUserId: reader.userId,
        };
        const eventId = this.defaultEngine.getEventIdForAttempt(
          reader.attemptId,
          query
        );
        if (!eventId) return jsonResponse(null);
        const { engine } = await this.refreshControlStateIfStale(
          eventId,
          Date.now()
        );
        const result = await engine.getAttemptResult(query, false);
        if (result.availability !== 'final') return jsonResponse(null);

        return getWeurStub(this.env.QUIZ_ROOM, reader.roomId).fetch(
          'https://room.internal/internal/answer-breakdown',
          { method: 'POST', body: JSON.stringify(reader) }
        );
      }
      if (request.method === 'POST' && url.pathname === '/internal/result') {
        const body = await readJsonBody<{
          attemptId: string;
          callerUserId: string;
          expectedEventId?: string;
          manifestFallback?: boolean;
          authorizationHeader?: string;
          ticketRoomId?: string;
          ticketCustomerId?: string;
        }>(request);
        const eventId = this.defaultEngine.getEventIdForAttempt(
          body.attemptId,
          body
        );
        if (
          !eventId &&
          body.expectedEventId &&
          body.ticketRoomId &&
          body.ticketCustomerId &&
          this.env.EVENT_COORDINATOR
        ) {
          const { controlState } = await this.refreshControlStateIfStale(
            body.expectedEventId,
            Date.now()
          );
          if (
            !controlState.getPublishedEvent(body.expectedEventId) &&
            !controlState.isEventCancelled(body.expectedEventId) &&
            !controlState.isCustomerDeleted(body.ticketCustomerId) &&
            !controlState.isAttemptBlocked(
              body.expectedEventId,
              body.attemptId,
              body.ticketCustomerId
            ) &&
            !controlState.isAttemptDisqualified(body.attemptId)
          ) {
            const room = getWeurStub(this.env.QUIZ_ROOM, body.ticketRoomId);
            const probe = await room.fetch(
              'https://room.internal/internal/manifest-result-pending',
              {
                method: 'POST',
                body: JSON.stringify({
                  eventId: body.expectedEventId,
                  attemptId: body.attemptId,
                  userId: body.callerUserId,
                  customerId: body.ticketCustomerId,
                }),
              }
            );
            const endsAtMs = probe.ok ? await probe.json() : null;
            if (typeof endsAtMs === 'number' && Number.isFinite(endsAtMs))
              return jsonResponse({
                attemptId: body.attemptId,
                availability: 'pending',
                availableAt: new Date(endsAtMs).toISOString(),
              });
          }
        }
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
          callerAuthorizedEventId?: string;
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
  private readonly archive: ArchiveSettlement;
  private readonly engine: EventCoordinatorEngine;
  private readonly alarmController: CoordinatorAlarmController;
  private readonly eventsSnapshotWriter: CoordinatorEventsSnapshotWriter;

  constructor(ctx: DurableObjectState, env: WorkerEnv) {
    super(ctx, env);
    const adapter = new CloudflareSqlStorageAdapter(
      ctx.storage as unknown as CloudflareDoStorageLike
    );
    this.archive = new ArchiveSettlement(adapter);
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
          if (res.status === 202) {
            const pending =
              (await res.json()) as import('./coordinator').RoomArchivePending;
            if (pending?.archiveInProgress !== true)
              throw new Error('Invalid archive continuation');
            return pending;
          }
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
            await persistRoomArchiveReceipt({
              sealUrl,
              workerJwt: env.QUIZ_BATCH_WORKER_JWT,
              gatewayKey: env.SUPABASE_ANON_KEY,
              eventId,
              roomId,
              manifest,
            });
          }
          if (manifest.archive) {
            this.archive.record(manifest);
            await this.alarmController.scheduleEarlier(
              Date.now() + LIFECYCLE_BATCH_CONTINUE_DELAY_MS
            );
          }
          return manifest;
        },
      },
    });
    this.eventsSnapshotWriter = new CoordinatorEventsSnapshotWriter(
      ctx.storage,
      ctx.id.name,
      () => getEventsKvConfig(this.env).mirrorKv
    );
    this.alarmController = new CoordinatorAlarmController(
      ctx.storage as unknown as CoordinatorAlarmStorageLike,
      this.engine
    );
  }

  private async confirmAdmissionSource(eventId: string): Promise<void> {
    this.engine.recordSourceControl(
      eventId,
      await readSourceControl(this.env, eventId)
    );
  }

  async alarm(): Promise<void> {
    const sourceEvent = await this.ctx.storage.get<string>(
      'source-control-event'
    );
    if (
      sourceEvent &&
      this.engine.isActiveUnsealedEvent(sourceEvent, Date.now())
    ) {
      try {
        await this.confirmAdmissionSource(sourceEvent);
      } catch {
        console.warn(
          '[EventCoordinatorDO] quiz source confirmation unavailable'
        );
      }
    }
    await this.alarmController.runAlarm();
    await runCoordinatorArchiveAlarm({
      archive: this.archive,
      coordinator: this.engine,
      sourceEvent,
      confirmSource: (eventId) => this.confirmAdmissionSource(eventId),
      storage: this.ctx.storage,
      schedule: (at) => this.alarmController.scheduleEarlier(at),
      getServices: () =>
        archiveWorkerServices(this.env, getShardCount(this.env), (name) =>
          getWeurStub(this.env.RESULT_SHARD, name)
        ),
    });
    const { nextExpiryMs } = this.engine.purgeExpiredPrivacyState(Date.now());
    if (nextExpiryMs !== null) {
      const currentAlarm = await this.ctx.storage.getAlarm();
      if (currentAlarm === null || nextExpiryMs < currentAlarm) {
        await this.ctx.storage.setAlarm(nextExpiryMs);
      }
    }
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
          sourceControlRequired?: boolean;
          attemptId: string;
          nowMs?: number;
        }>(request);
        this.engine.commitInitProvisioning({
          ...body,
          nowMs: body.nowMs ?? Date.now(),
        });
        if (body.sourceControlRequired) {
          await this.ctx.storage.put('source-control-event', body.eventId);
        }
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
        const current =
          await this.alarmController.readControlStateWithSelfHeal(eventId);
        if (!current) {
          return jsonResponse(
            { error: 'Control state not initialized', code: 'NOT_FOUND' },
            404
          );
        }
        const sourceControlRequired =
          (await this.ctx.storage.get<string>('source-control-event')) ===
          eventId;
        const snapshot = { ...current, sourceControlRequired };
        return jsonResponse(snapshot);
      }
      if (
        request.method === 'POST' &&
        url.pathname === '/internal/control-state'
      ) {
        const body = await readJsonBody<{
          eventId: string;
          snapshot: QuizControlStateSnapshot;
          retryArchiveActivation?: boolean;
        }>(request);
        const result = this.engine.setControlState(body.eventId, body.snapshot);
        const cancelled = result.snapshot.cancelledEvents[body.eventId];
        if (
          this.archive.pendingEvent() === body.eventId &&
          (body.retryArchiveActivation === true || cancelled)
        ) {
          await resumeArchiveActivation(
            {
              clock: Date.now,
              loadRetry: () =>
                this.ctx.storage.get<ArchiveRetry>('archive-retry'),
              saveRetry: async () => {
                await this.ctx.storage.delete('archive-retry');
              },
              schedule: (at) => this.alarmController.scheduleEarlier(at),
            },
            cancelled ? 'cancelled' : 'operator'
          );
        }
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
          refreshAdmissionSource?: boolean;
        }>(request);
        await this.alarmController.ensureForEvent(body.eventId);
        if (
          body.refreshAdmissionSource === true &&
          (await this.ctx.storage.get<string>('source-control-event')) ===
            body.eventId
        ) {
          try {
            await this.confirmAdmissionSource(body.eventId);
          } catch {
            await this.alarmController.scheduleEarlier(Date.now() + 2000);
            throw new QuizRoomError(
              'QUIZ_CONTROL_STATE_UNAVAILABLE',
              'Quiz admission source confirmation unavailable',
              503
            );
          }
        }
        return jsonResponse(
          this.engine.refreshControlStateFreshness(
            body.eventId,
            body.updatedAtMs ?? Date.now()
          )
        );
      }
      const edgeInternalRes = await handleCoordinatorEdgeInternalRoute(
        request,
        url,
        {
          storage: this.ctx.storage,
          eventsSnapshotWriter: this.eventsSnapshotWriter,
          engine: this.engine,
          ensureAlarmForEvent: (eventId) =>
            this.alarmController.ensureForEvent(eventId),
          onPrivacyStateUpdated: async (eventId, snapshot) => {
            if (!this.env.RESULT_SHARD) return;
            await propagatePrivacyUpdateToResultShards({
              eventId,
              snapshot,
              shardCount: getShardCount(this.env),
              getShardStub: (name) => getWeurStub(this.env.RESULT_SHARD, name),
            });
          },
          readJsonBody,
          jsonResponse,
        }
      );
      if (edgeInternalRes) return edgeInternalRes;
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
    const url = new URL(request.url);
    const path = url.pathname;
    const isSchedulePublication =
      request.method === 'POST' && path === '/api/quiz/admin/events-snapshot';
    try {
      const passClaim = await routePlayerPassTokenClaim(request, url, env);
      if (passClaim) return passClaim;
      const checkIn = await routeEdgePlayerCheckIn(
        request,
        path,
        env,
        (roomId) => getWeurStub(env.QUIZ_ROOM, roomId)
      );
      if (checkIn) return checkIn;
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
        publishEventCommitMarker: async (eventId, publishedAtMs) => {
          const coordStub = getWeurStub(env.EVENT_COORDINATOR, eventId);
          const res = await coordStub.fetch(
            'https://coord.internal/internal/privacy-state',
            {
              method: 'POST',
              body: JSON.stringify({
                eventId,
                suppressedAttemptIds: [],
                deletedCustomerIds: [],
                mode: 'append',
                publishedStatus: 'completed',
                publishedAtMs,
              }),
            }
          );
          if (!res.ok) {
            throw new QuizRoomError(
              'QUIZ_DEMO_COMMIT_FAILED',
              `Failed to publish demo commit marker for ${eventId}`,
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
        const result = await orchestrateInitRooms({
          roomIds,
          config,
          getCoordinatorStub: (eventId) =>
            getWeurStub(env.EVENT_COORDINATOR, eventId),
          getRoomStub: (roomId) => getWeurStub(env.QUIZ_ROOM, roomId),
        });
        const rank = getWeurStub(env.LIVE_RANK_INDEX, config.eventId);
        const started = await rank
          .fetch('https://rank.internal/internal/start-projection', {
            method: 'POST',
            body: JSON.stringify({
              eventId: config.eventId,
              merchantId: config.merchantId,
              startsAtMs: config.startsAtMs,
              endsAtMs: config.endsAtMs,
            }),
          })
          .catch(() => null);
        if (!started?.ok) {
          console.warn('[quiz] Rank initialization awaiting retry', {
            eventId: config.eventId,
            stage: 'initialize-rank',
            ...(started
              ? { status: started.status }
              : { failure: 'transport' }),
          });
          return withPublicationRetryGuidance(
            jsonResponse(
              {
                code: 'QUIZ_RANK_PROJECTION_PENDING',
                error: 'Unable to initialize quiz rankings',
              },
              503
            ),
            '5'
          );
        }
        return jsonResponse(result);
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
        if (body.markComplete || typeof body.nextOffset === 'number') {
          const shard0 = getWeurStub(
            env.RESULT_SHARD,
            `${body.eventMeta.eventId}:shard:0`
          );
          const completeRes = await shard0.fetch(
            'https://shard.internal/internal/mark-materialized',
            {
              method: 'POST',
              body: JSON.stringify({
                eventId: body.eventMeta.eventId,
                nextOffset:
                  typeof body.nextOffset === 'number' ? body.nextOffset : 0,
                completed: body.markComplete === true,
                completedAtMs: body.eventMeta.publishedAtMs ?? Date.now(),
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

      const adminControlState = await routeAdminControlState(request, path, {
        secret: env.QUIZ_INTERNAL_COORDINATOR_SECRET,
        getCoordinator: (eventId) =>
          getWeurStub(env.EVENT_COORDINATOR, eventId),
        readJsonBody,
      });
      if (adminControlState) return adminControlState;

      if (request.method === 'POST' && path === '/api/quiz/admin/heartbeat') {
        verifyInternalCoordinatorAuth(
          request.headers.get('Authorization'),
          env.QUIZ_INTERNAL_COORDINATOR_SECRET
        );
        const body = await readJsonBody<{
          eventId: string;
          updatedAtMs?: number;
          refreshAdmissionSource?: boolean;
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
              ...(body.refreshAdmissionSource === true && {
                refreshAdmissionSource: true,
              }),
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

      const eventsKvConfig = getEventsKvConfig(env);
      const offloadRes = await handleEdgeOffloadRoute(request, url, {
        getCoordinatorStub: (name) => getWeurStub(env.EVENT_COORDINATOR, name),
        getResultShardStub: (name) => getWeurStub(env.RESULT_SHARD, name),
        readJsonBody,
        jsonResponse,
        coordinatorSecret: env.QUIZ_INTERNAL_COORDINATOR_SECRET,
        eventsKv: eventsKvConfig.readKv,
        requireEventsKvMirror: eventsKvConfig.mirrorEnabled,
        supabaseUrl: env.SUPABASE_URL,
        ticketSecret: env.QUIZ_TICKET_SECRET,
      });
      if (offloadRes) {
        return isSchedulePublication
          ? withPublicationRetryGuidance(offloadRes)
          : offloadRes;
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
        const expectedEventId = parseResultEventScope(url);
        // A result bearer may only carry a user identity. The shard checks
        // ownership and the requested event on the exact attempt.
        const user = await authenticateResultShardReader(request, env, {
          expectedEventId,
          requireCustomerScope: false,
          readArchiveResultRetentionUntil: (archivedEventId) =>
            readArchiveResultRetention(archivedEventId, (id) =>
              getWeurStub(env.EVENT_COORDINATOR, id)
            ),
        });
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
            expectedEventId: user.eventId ?? expectedEventId,
            ticketRoomId: user.resultRoomId,
            ticketCustomerId: user.resultRoomId ? user.customerId : undefined,
            authorizationHeader:
              request.headers.get('Authorization') ?? undefined,
          }),
        });
      }

      const manifestRead = handleManifestArchiveRead(request, path, {
        secret: env.QUIZ_INTERNAL_COORDINATOR_SECRET,
        countShards: () => getShardCount(env),
        getShard: (name) => getWeurStub(env.RESULT_SHARD, name),
        getRoom: (name) => getWeurStub(env.QUIZ_ROOM, name),
      });
      if (manifestRead) return await manifestRead;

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
          readArchiveResultRetentionUntil: (archivedEventId) =>
            readArchiveResultRetention(archivedEventId, (id) =>
              getWeurStub(env.EVENT_COORDINATOR, id)
            ),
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
            callerAuthorizedEventId: user.resultRoomId
              ? user.eventId
              : undefined,
          }),
        });
      }

      try {
        const fanoutResponse = await handleReadFanoutRoute(request, url, env);
        if (fanoutResponse) return fanoutResponse;
      } catch (error) {
        if (!(error instanceof QuizRoomError))
          return jsonResponse(
            {
              error: 'Unexpected quiz worker error',
              code: 'QUIZ_INTERNAL_ERROR',
            },
            500,
            { 'Cache-Control': 'no-store' }
          );
        return withPublicationRetryGuidance(errorResponse(error), '5');
      }

      return jsonResponse({ error: 'Not found', code: 'NOT_FOUND' }, 404);
    } catch (error) {
      const response = errorResponse(error);
      return isSchedulePublication
        ? withPublicationRetryGuidance(response)
        : response;
    }
  },

  async queue(batch: MessageBatch<unknown>, env: WorkerEnv): Promise<void> {
    await handleQuizQueueBatch(batch as QuizQueueBatchLike, env);
  },
};
