import { randomBytes } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  type PreviewDeclaredAsset,
  startWorkerPreviewHarness,
} from '../../../tools/experience-runner/worker-preview-harness';
import type { WorkerReleaseArtifacts } from './worker-release-artifacts';

type ActiveWorkerPreviewHarness = Awaited<
  ReturnType<typeof startWorkerPreviewHarness>
>;

export interface WorkerPreviewSessionEntry {
  merchantId: string;
  merchantSlug: string;
  ownerUserId: string;
  buildDigest: string;
  sourceDigest: string;
  harness: ActiveWorkerPreviewHarness;
  previewToken: string;
}

export interface IssueWorkerPreviewSessionInput {
  merchantId: string;
  merchantSlug: string;
  ownerUserId: string;
  buildId: string;
  buildDigest: string;
  sourceDigest: string;
  declaredAssets?: ReadonlyMap<string, PreviewDeclaredAsset>;
  dispatchTimeoutMs?: number;
}

export function createWorkerPreviewSessionRegistry(deps: {
  workerArtifacts: WorkerReleaseArtifacts;
  anonClient: SupabaseClient;
}) {
  const keyOf = (merchantId: string, buildId: string) =>
    JSON.stringify([merchantId, buildId]);
  const specOf = (input: IssueWorkerPreviewSessionInput) =>
    JSON.stringify([
      input.merchantId,
      input.merchantSlug,
      input.ownerUserId,
      input.buildId,
      input.buildDigest,
      input.sourceDigest,
    ]);
  let closed = false;
  const pending = new Set<Promise<void>>();
  const inFlight = new Map<
    string,
    { specKey: string; promise: Promise<WorkerPreviewSessionEntry> }
  >();
  const sessions = new Map<string, WorkerPreviewSessionEntry>();

  return {
    async issueSession(
      input: IssueWorkerPreviewSessionInput
    ): Promise<WorkerPreviewSessionEntry> {
      if (closed) throw new Error('Preview session registry is closed');
      const key = keyOf(input.merchantId, input.buildId);
      const specKey = specOf(input);

      while (!closed) {
        const running = inFlight.get(key);
        if (!running) break;
        if (running.specKey === specKey) {
          return running.promise;
        }
        await running.promise.catch(() => undefined);
      }
      if (closed) throw new Error('Preview session registry is closed');

      const existing = sessions.get(key);
      if (
        existing &&
        !existing.harness.isDisposed() &&
        existing.merchantId === input.merchantId &&
        existing.merchantSlug === input.merchantSlug &&
        existing.ownerUserId === input.ownerUserId &&
        existing.buildDigest === input.buildDigest &&
        existing.sourceDigest === input.sourceDigest
      ) {
        return existing;
      }
      if (existing) {
        sessions.delete(key);
      }

      let settled!: Promise<void>;
      const promise = (async (): Promise<WorkerPreviewSessionEntry> => {
        if (existing) {
          await existing.harness.close().catch(() => undefined);
        }
        if (closed) throw new Error('Preview session registry is closed');
        const release = deps.workerArtifacts.read({
          merchantId: input.merchantId,
          buildId: input.buildId,
          buildDigest: input.buildDigest,
          sourceDigest: input.sourceDigest,
        });
        const previewToken = `prv_${randomBytes(24).toString('hex')}`;
        const harness = await startWorkerPreviewHarness({
          merchantId: input.merchantId,
          merchantSlug: input.merchantSlug,
          ownerUserId: input.ownerUserId,
          previewToken,
          release,
          anonClient: deps.anonClient,
          declaredAssets: input.declaredAssets,
          ...(input.dispatchTimeoutMs !== undefined
            ? { dispatchTimeoutMs: input.dispatchTimeoutMs }
            : {}),
        });
        if (closed) {
          await harness.close().catch(() => undefined);
          throw new Error('Preview session registry is closed');
        }
        const created: WorkerPreviewSessionEntry = {
          merchantId: input.merchantId,
          merchantSlug: input.merchantSlug,
          ownerUserId: input.ownerUserId,
          buildDigest: input.buildDigest,
          sourceDigest: input.sourceDigest,
          harness,
          previewToken,
        };
        const displaced = sessions.get(key);
        sessions.set(key, created);
        if (displaced && displaced.harness !== harness) {
          await displaced.harness.close().catch(() => undefined);
        }
        return created;
      })();

      const entry = { specKey, promise };
      inFlight.set(key, entry);
      settled = promise.then(
        () => undefined,
        () => undefined
      );
      pending.add(settled);
      try {
        return await promise;
      } finally {
        if (inFlight.get(key) === entry) {
          inFlight.delete(key);
        }
        pending.delete(settled);
      }
    },
    getSession(merchantId: string, buildId: string) {
      const key = keyOf(merchantId, buildId);
      const found = sessions.get(key);
      if (!found || found.merchantId !== merchantId) return undefined;
      if (found.harness.isDisposed()) {
        sessions.delete(key);
        return undefined;
      }
      return found;
    },
    async closeAll() {
      closed = true;
      await Promise.all([...pending]);
      const active = [...sessions.values()];
      sessions.clear();
      await Promise.all(active.map((entry) => entry.harness.close()));
    },
  };
}
