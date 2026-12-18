import { timingSafeEqual, X509Certificate } from 'node:crypto';
import { Pool } from 'pg';
import type { BuilderIdentity } from '@/lib/builder-connector/types';
import {
  type OwnerRequestContext,
  requireExperienceOwner,
} from '@/lib/experience/authorization';
import { createPrivateExperienceCapture } from '@/lib/experience/private-capture-service';
import { productionDeliveryOrigins } from '@/lib/experience/production-origins';
import { buildMessage } from '@/schemas/build-message';
import { captureMessage } from '@/schemas/capture-message';
import { captureResult } from '@/schemas/capture-result';
import { getLinkedUser } from '../../builder-auth/user-client';
import { captureExperience } from '../../experience-runner/capture-route';
import { createRunnerExecutor } from '../../experience-runner/runner-transport';
import { loadOwnerPreviewBootstrap } from './bootstrap';
import { createIndependentBuildVerifier } from './build-verifier';
import { createVerifierCaptureRecorder } from './capture-recorder';
import { startPilotLoopback } from './loopback';
import { verifierDatabaseDeadlines } from './verifier-database-deadlines';
import { initializeVerifierDatabaseSession } from './verifier-database-session';
import { pilotVerifierDeadlines } from './verifier-deadlines';
import { isValidPort } from './verifier-port';
import { createVerifierTargetMatcher } from './verifier-target';
import {
  verifierHost,
  verifierSignature,
  verifierSignatureHeader,
} from './verifier-wire';

export async function startBuilderPilotVerifier(settings: {
  port: number;
  key: Uint8Array;
  databaseUrl: string;
  databaseCa: string;
  ownerId: string;
  merchantId: string;
  enrollmentId?: string;
  selfService?: boolean;
  supabase: { url: string; anonKey: string };
  runner: Parameters<typeof createRunnerExecutor>[0];
  canonicalBase(slug: string): string;
  previewOrigin: string;
  executionOrigin: string;
}) {
  if (!isValidPort(settings.port) || settings.key.byteLength !== 32)
    throw Error('INVALID_VERIFIER_CONFIG');
  const key = Uint8Array.from(settings.key);
  const database = new URL(settings.databaseUrl);
  const supabase = new URL(settings.supabase.url);
  const projectRef = /^([a-z0-9]+)\.supabase\.co$/.exec(supabase.hostname)?.[1];
  const login = 'baci_experience_verifier_login';
  const direct =
    database.hostname === `db.${projectRef}.supabase.co` &&
    database.username === login;
  const sessionPooler =
    /^[a-z0-9-]+\.pooler\.supabase\.com$/.test(database.hostname) &&
    database.username === `${login}.${projectRef}`;
  if (
    database.protocol !== 'postgresql:' ||
    !projectRef ||
    (!direct && !sessionPooler) ||
    (database.port !== '' && database.port !== '5432') ||
    !database.password ||
    database.pathname !== '/postgres' ||
    database.search ||
    database.hash ||
    supabase.protocol !== 'https:' ||
    supabase.origin !== settings.supabase.url ||
    !/^sb_publishable_[A-Za-z0-9_-]+$/.test(settings.supabase.anonKey)
  )
    throw Error('INVALID_VERIFIER_CONFIG');
  if (!new X509Certificate(settings.databaseCa).ca)
    throw Error('INVALID_VERIFIER_CA');

  productionDeliveryOrigins({
    executionOrigin: settings.executionOrigin,
    hostOrigins: [
      settings.previewOrigin,
      new URL(settings.canonicalBase('synthetic-merchant')).origin,
    ],
  });
  const execute = createRunnerExecutor({ ...settings.runner, lane: 'owner' });
  const pool = new Pool({
    connectionString: settings.databaseUrl,
    ssl: { rejectUnauthorized: true, ca: settings.databaseCa },
    max: 2,
    ...verifierDatabaseDeadlines,
    onConnect: initializeVerifierDatabaseSession,
  });
  pool.on('error', () => {
    // pg drops failed idle connections and initializes their replacements.
  });
  try {
    const matchesTarget = createVerifierTargetMatcher(pool, settings);
    const recordCapture = await createVerifierCaptureRecorder(pool);
    const verify = createIndependentBuildVerifier({
      execute,
      bootstrap: loadOwnerPreviewBootstrap,
      canonicalBase: settings.canonicalBase,
      previewOrigin: settings.previewOrigin,
      executionOrigin: settings.executionOrigin,
      record: async (receipt) => {
        await pool.query(
          'INSERT INTO public.experience_evidence(merchant_id,job_id,attempt_nonce,build_digest,receipt_digest,host_origin,worker_build_digest) VALUES($1,$2,$3,$4,$5,$6,$7)',
          [
            receipt.merchantId,
            receipt.jobId,
            receipt.attemptNonce,
            receipt.buildDigest,
            receipt.receiptDigest,
            receipt.hostOrigin,
            receipt.workerBuildDigest,
          ]
        );
      },
    });
    const captureWorkers = new Map<
      string,
      ReturnType<typeof createPrivateExperienceCapture>
    >();
    const capture = async (
      ctx: OwnerRequestContext,
      input: Parameters<ReturnType<typeof createPrivateExperienceCapture>>[1]
    ) => {
      const authorized = await requireExperienceOwner(ctx);
      const merchant = await authorized.supabase
        .from('merchants')
        .select('slug')
        .eq('id', authorized.merchantId)
        .maybeSingle();
      if (merchant.error || typeof merchant.data?.slug !== 'string')
        throw Error('VERIFIER_UNAVAILABLE');
      const hostOrigin = new URL(settings.canonicalBase(merchant.data.slug))
        .origin;
      productionDeliveryOrigins({
        executionOrigin: settings.executionOrigin,
        hostOrigins: [hostOrigin, settings.previewOrigin],
      });
      let worker = captureWorkers.get(hostOrigin);
      if (!worker) {
        if (captureWorkers.size >= 32) throw Error('VERIFIER_BUSY');
        worker = createPrivateExperienceCapture({
          profile: 'production',
          hostOrigin,
          previewOrigin: settings.previewOrigin,
          bootstrap: loadOwnerPreviewBootstrap,
          record: recordCapture,
          capture: (input) =>
            captureExperience(input, (kind, payload) => execute(kind, payload)),
        });
        captureWorkers.set(hostOrigin, worker);
      }
      return worker(authorized, input);
    };
    // Restart with all previously accepted signed envelopes expired.
    await new Promise((resolve) => setTimeout(resolve, 31000));
    const nonces = new Map<string, number>();
    const listener = await startPilotLoopback({
      port: settings.port,
      paths: ['/v1/build', '/v1/capture'],
      inputLimit: 16384,
      deadlineMs: (path) =>
        pilotVerifierDeadlines[path === '/v1/build' ? 'build' : 'capture']
          .server,
      maxConcurrent: 4,
      async handle(request, raw) {
        const reply = (status: number) => new Response(null, { status });
        if (request.headers.get('host') !== verifierHost) return reply(404);
        const kind =
          new URL(request.url).pathname === '/v1/build' ? 'build' : 'capture';
        const signature = request.headers.get(verifierSignatureHeader);
        const expected = verifierSignature(key, kind, raw);
        if (
          !signature ||
          !/^[a-f0-9]{64}$/.test(signature) ||
          !timingSafeEqual(
            Buffer.from(signature, 'hex'),
            Buffer.from(expected, 'hex')
          )
        )
          return reply(401);
        const now = Date.now();
        let payload: unknown;
        try {
          payload = JSON.parse(raw);
        } catch {
          return reply(400);
        }
        const decoded = (
          kind === 'build' ? buildMessage : captureMessage
        ).safeParse(payload);
        if (!decoded.success) return reply(400);
        const parsed = decoded.data;
        for (const [nonce, expiry] of nonces)
          if (expiry <= now) nonces.delete(nonce);
        if (
          parsed.expiresAt <= now ||
          parsed.expiresAt > now + 30000 ||
          nonces.has(parsed.nonce)
        )
          return reply(409);
        if (nonces.size >= 4096) return reply(429);
        nonces.set(parsed.nonce, parsed.expiresAt);
        if (!(await matchesTarget(parsed.actorUserId, parsed.merchantId)))
          return reply(403);
        const user = await getLinkedUser(
          {
            ...settings.supabase,
            fetchImpl: (input, init) =>
              fetch(input, {
                ...init,
                signal: AbortSignal.any([
                  request.signal,
                  ...(init?.signal ? [init.signal] : []),
                ]),
              }),
          },
          parsed.accessToken
        );
        if (user.actorUserId !== parsed.actorUserId) return reply(403);
        const identity: BuilderIdentity = {
          actorUserId: parsed.actorUserId,
          connectionId: parsed.connectionId,
          grantVersion: parsed.grantVersion,
          scopes: new Set(['storefront.read', 'storefront.write']),
          allowedMerchantIds: [parsed.merchantId],
          allowCreateStore: false,
        };
        const ctx = {
          merchantId: parsed.merchantId,
          identity,
          supabase: user.client,
        };
        request.signal.throwIfAborted();
        try {
          if (kind === 'build') {
            const {
              merchantId,
              jobId,
              attemptNonce,
              buildDigest,
              receiptDigest,
              hostOrigin,
              workerBuildDigest,
            } = buildMessage.parse(payload);
            await verify(
              ctx,
              {
                merchantId,
                jobId,
                attemptNonce,
                buildDigest,
                receiptDigest,
                hostOrigin,
                workerBuildDigest,
              },
              request.signal
            );
            return reply(204);
          }
          const { buildId, routeId, idempotencyKey } =
            captureMessage.parse(payload);
          return Response.json(
            captureResult.parse(
              await capture(ctx, { buildId, routeId, idempotencyKey })
            )
          );
        } catch (error) {
          if (error instanceof Error && error.message === 'RUNNER_BUSY')
            return reply(429);
          throw error;
        }
      },
    });
    return {
      async close() {
        try {
          await listener.close();
        } finally {
          await pool.end();
        }
      },
    };
  } catch {
    await pool.end();
    throw Error('VERIFIER_STARTUP_FAILED');
  }
}
