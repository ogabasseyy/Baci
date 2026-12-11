import { randomBytes } from 'node:crypto';
import { request } from 'node:http';
import type { BuilderIdentity } from '@/lib/builder-connector/types';
import { requireExperienceOwner } from '@/lib/experience/authorization';
import type { ExperienceBuildDependencies } from '@/lib/experience/local-build-supervisor-types';
import type { createPrivateExperienceCapture } from '@/lib/experience/private-capture-service';
import { productionOrigin } from '@/lib/experience/production-origins';
import { buildMessage } from '@/schemas/build-message';
import { captureMessage } from '@/schemas/capture-message';
import { captureResult } from '@/schemas/capture-result';
import { captureSelection } from '@/schemas/capture-selection';
import { verifierReceipt } from '@/schemas/verifier-receipt';
import { getLinkedUser } from '../../builder-auth/user-client';
import {
  type createRunnerExecutor,
  runnerEndpoint,
} from '../../experience-runner/runner-transport';
import { createTransientOutputStore } from '../../experience-runner/transient-output-store';
import { loadOwnerPreviewBootstrap } from './bootstrap';
import { pilotVerifierDeadlines } from './verifier-deadlines';
import { isValidPort } from './verifier-port';
import {
  type VerifierKind,
  verifierHost,
  verifierSignature,
  verifierSignatureHeader,
} from './verifier-wire';

export function createBuilderPilotRuntimePorts(settings: {
  runner: Pick<
    Parameters<typeof createRunnerExecutor>[0],
    'endpoint' | 'key' | 'toolchainDigest'
  >;
  buildKey: Uint8Array;
  verifierKey: Uint8Array;
  verifierPort: number;
  previewOrigin: string;
  supabase: { url: string; anonKey: string };
  resolveLinkedAccessToken(
    identity: BuilderIdentity,
    minimumValidityMs?: number
  ): Promise<string>;
}) {
  runnerEndpoint(settings.runner.endpoint);
  const previewOrigin = productionOrigin(settings.previewOrigin);
  const keys = [settings.buildKey, settings.verifierKey, settings.runner.key];
  if (
    keys.some((key) => key.byteLength !== 32) ||
    new Set(keys.map((key) => Buffer.from(key).toString('hex'))).size !== 3 ||
    !isValidPort(settings.verifierPort) ||
    !/^[a-f0-9]{64}$/.test(settings.runner.toolchainDigest)
  )
    throw Error('INVALID_PILOT_RUNTIME_CONFIG');

  const key = Uint8Array.from(settings.verifierKey);
  const controller = new AbortController();
  const call = async (
    kind: VerifierKind,
    identity: BuilderIdentity,
    selection: Record<string, unknown>,
    callerSignal?: AbortSignal,
    verifiedAccessToken?: string
  ) => {
    controller.signal.throwIfAborted();
    const accessToken =
      verifiedAccessToken ??
      (await settings.resolveLinkedAccessToken(
        identity,
        pilotVerifierDeadlines[kind].client + 30000
      ));
    const payload = {
      version: 1,
      nonce: randomBytes(32).toString('hex'),
      expiresAt: Date.now() + 30000,
      accessToken,
      actorUserId: identity.actorUserId,
      connectionId: identity.connectionId,
      grantVersion: identity.grantVersion,
      ...selection,
    };
    const body = JSON.stringify(
      (kind === 'build' ? buildMessage : captureMessage).parse(payload)
    );
    const signal = AbortSignal.any([
      controller.signal,
      AbortSignal.timeout(pilotVerifierDeadlines[kind].client),
      ...(callerSignal ? [callerSignal] : []),
    ]);
    return new Promise<string>((resolve, reject) => {
      const req = request(
        {
          host: '127.0.0.1',
          port: settings.verifierPort,
          path: `/v1/${kind}`,
          method: 'POST',
          signal,
          headers: {
            host: verifierHost,
            'content-type': 'application/json',
            'content-length': Buffer.byteLength(body),
            [verifierSignatureHeader]: verifierSignature(key, kind, body),
          },
        },
        (res) => {
          const chunks: Buffer[] = [];
          let bytes = 0;
          res.on('error', reject);
          res.on('data', (chunk: Buffer) => {
            bytes += chunk.length;
            if (bytes > 4096) res.destroy(Error('VERIFIER_UNAVAILABLE'));
            else chunks.push(chunk);
          });
          res.on('end', () => {
            const expected = kind === 'build' ? 204 : 200;
            if (res.statusCode === expected)
              resolve(Buffer.concat(chunks).toString('utf8'));
            else if (res.statusCode === 429) reject(Error('RUNNER_BUSY'));
            else reject(Error('VERIFIER_UNAVAILABLE'));
          });
        }
      );
      req.on('error', reject);
      req.end(body);
    }).catch((error) => {
      if (error instanceof Error && error.message === 'RUNNER_BUSY')
        throw error;
      throw Error('VERIFIER_UNAVAILABLE');
    });
  };

  const recordVerifiedEvidence: ExperienceBuildDependencies['recordVerifiedEvidence'] =
    async (receipt, inputCtx, signal) => {
      const parsed = verifierReceipt.parse(receipt);
      const identity = inputCtx.identity;
      if (!identity || inputCtx.merchantId !== parsed.merchantId)
        throw Error('VERIFIER_UNAVAILABLE');
      const freshOwner = async (minimumValidityMs: number) => {
        const accessToken = await settings.resolveLinkedAccessToken(
          identity,
          minimumValidityMs
        );
        const user = await getLinkedUser(settings.supabase, accessToken);
        if (user.actorUserId !== identity.actorUserId)
          throw Error('VERIFIER_UNAVAILABLE');
        const ctx = await requireExperienceOwner({
          ...inputCtx,
          supabase: user.client,
        });
        return { ctx, accessToken };
      };
      const { ctx, accessToken } = await freshOwner(
        pilotVerifierDeadlines.build.client + 30000
      );
      if (!ctx.identity || ctx.merchantId !== parsed.merchantId)
        throw Error('VERIFIER_UNAVAILABLE');
      await call('build', ctx.identity, parsed, signal, accessToken);
      await freshOwner(30000);
    };

  const remoteCapture: ReturnType<
    typeof createPrivateExperienceCapture
  > = async (inputCtx, input) => {
    const selection = captureSelection.parse(input);
    const ctx = await requireExperienceOwner(inputCtx);
    if (!ctx.identity) throw Error('VERIFIER_UNAVAILABLE');
    const result = captureResult.parse(
      JSON.parse(
        await call('capture', ctx.identity, {
          ...selection,
          merchantId: ctx.merchantId,
        })
      )
    );
    const expected = new URL('/builder/experience/preview', previewOrigin);
    expected.search = new URLSearchParams({
      merchant: ctx.merchantId,
      build: selection.buildId,
      routeId: selection.routeId,
    }).toString();
    if (
      result.buildId !== selection.buildId ||
      result.previewUrl !== expected.href
    )
      throw Error('VERIFIER_UNAVAILABLE');
    const renewedToken = await settings.resolveLinkedAccessToken(
      ctx.identity,
      30000
    );
    const renewed = await getLinkedUser(settings.supabase, renewedToken);
    if (renewed.actorUserId !== ctx.identity.actorUserId)
      throw Error('VERIFIER_UNAVAILABLE');
    await requireExperienceOwner({ ...ctx, supabase: renewed.client });
    return result;
  };

  return {
    runner: { ...settings.runner, key: Uint8Array.from(settings.runner.key) },
    build: {
      key: Uint8Array.from(settings.buildKey),
      toolchainDigest: settings.runner.toolchainDigest,
      transient: createTransientOutputStore(),
      recordVerifiedEvidence,
    },
    bootstrap: loadOwnerPreviewBootstrap,
    remoteCapture,
    close() {
      controller.abort();
      return Promise.resolve();
    },
  };
}
