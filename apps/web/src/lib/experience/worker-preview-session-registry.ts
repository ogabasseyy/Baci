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
  lastAccessedAt: number;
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

type WorkerPreviewSessionIdentity = Omit<
  IssueWorkerPreviewSessionInput,
  'declaredAssets' | 'dispatchTimeoutMs'
>;

function matchesSessionIdentity(
  entry: WorkerPreviewSessionEntry,
  identity: WorkerPreviewSessionIdentity
): boolean {
  return (
    entry.merchantId === identity.merchantId &&
    entry.merchantSlug === identity.merchantSlug &&
    entry.ownerUserId === identity.ownerUserId &&
    entry.buildDigest === identity.buildDigest &&
    entry.sourceDigest === identity.sourceDigest
  );
}

const DEFAULT_IDLE_TTL_MS = 15 * 60_000;
const DEFAULT_MAX_SESSIONS_PER_MERCHANT = 4;
const DEFAULT_MAX_SESSIONS_TOTAL = 16;

export function createWorkerPreviewSessionRegistry(deps: {
  workerArtifacts: WorkerReleaseArtifacts;
  anonClient: SupabaseClient;
  idleTtlMs?: number;
  maxSessionsPerMerchant?: number;
  maxSessionsTotal?: number;
  now?: () => number;
}) {
  const idleTtlMs = deps.idleTtlMs ?? DEFAULT_IDLE_TTL_MS;
  const maxPerMerchant =
    deps.maxSessionsPerMerchant ?? DEFAULT_MAX_SESSIONS_PER_MERCHANT;
  const maxTotal = deps.maxSessionsTotal ?? DEFAULT_MAX_SESSIONS_TOTAL;
  const now = deps.now ?? Date.now;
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

  const pruneIdle = (currentTime: number): ActiveWorkerPreviewHarness[] => {
    const evicted: ActiveWorkerPreviewHarness[] = [];
    for (const [k, entry] of sessions) {
      if (
        entry.harness.isDisposed() ||
        currentTime - entry.lastAccessedAt >= idleTtlMs
      ) {
        sessions.delete(k);
        if (!entry.harness.isDisposed()) evicted.push(entry.harness);
      }
    }
    return evicted;
  };

  const evictCapacity = (merchantId: string): ActiveWorkerPreviewHarness[] => {
    const evicted: ActiveWorkerPreviewHarness[] = [];
    const merchantKeys = [...sessions.entries()]
      .filter(([, entry]) => entry.merchantId === merchantId)
      .map(([k]) => k);
    while (merchantKeys.length >= maxPerMerchant) {
      const oldestKey = merchantKeys.shift();
      if (!oldestKey) break;
      const victim = sessions.get(oldestKey);
      sessions.delete(oldestKey);
      if (victim && !victim.harness.isDisposed()) evicted.push(victim.harness);
    }
    while (sessions.size >= maxTotal) {
      const oldestKey = sessions.keys().next().value;
      if (!oldestKey) break;
      const victim = sessions.get(oldestKey);
      sessions.delete(oldestKey);
      if (victim && !victim.harness.isDisposed()) evicted.push(victim.harness);
    }
    return evicted;
  };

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

      const currentTime = now();
      const idleEvicted = pruneIdle(currentTime);
      for (const h of idleEvicted) {
        void h.close().catch(() => undefined);
      }

      const existing = sessions.get(key);
      if (
        existing &&
        !existing.harness.isDisposed() &&
        matchesSessionIdentity(existing, input)
      ) {
        existing.lastAccessedAt = currentTime;
        sessions.delete(key);
        sessions.set(key, existing);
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
          lastAccessedAt: now(),
        };
        const displaced = sessions.get(key);
        sessions.delete(key);
        const capEvicted = evictCapacity(input.merchantId);
        sessions.set(key, created);
        const toClose = [...capEvicted];
        if (displaced && displaced.harness !== harness) {
          toClose.push(displaced.harness);
        }
        await Promise.all(
          toClose.map((victim) => victim.close().catch(() => undefined))
        );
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
    getSession(identity: WorkerPreviewSessionIdentity) {
      const currentTime = now();
      for (const h of pruneIdle(currentTime)) {
        void h.close().catch(() => undefined);
      }
      const key = keyOf(identity.merchantId, identity.buildId);
      const found = sessions.get(key);
      if (!found || !matchesSessionIdentity(found, identity)) return undefined;
      if (found.harness.isDisposed()) {
        sessions.delete(key);
        return undefined;
      }
      found.lastAccessedAt = currentTime;
      sessions.delete(key);
      sessions.set(key, found);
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
