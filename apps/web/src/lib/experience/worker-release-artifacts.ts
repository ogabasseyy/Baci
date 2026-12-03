import {
  type VerifiedWorkerRelease,
  workerHexDigestSchema,
} from '@/schemas/experience-worker-release';
import { verifyCompiledWorkerRelease } from './verify-worker-release';

export type { VerifiedWorkerRelease };

export interface WorkerReleaseBinding {
  merchantId: string;
  buildId: string;
  buildDigest: string;
  sourceDigest: string;
}

const MAX_RETAINED_RELEASES = 32;
const MAX_RETAINED_BYTES = 64 * 1024 * 1024;

/** Retains verified zero-binding Worker releases scoped by (merchantId, buildId). */
export function createWorkerReleaseArtifacts() {
  const retained = new Map<
    string,
    WorkerReleaseBinding & { release: VerifiedWorkerRelease; bytes: number }
  >();
  const keyOf = (
    binding: Pick<WorkerReleaseBinding, 'merchantId' | 'buildId'>
  ) => JSON.stringify([binding.merchantId, binding.buildId]);
  let retainedBytes = 0;

  return {
    retain(input: WorkerReleaseBinding & { release: unknown }) {
      const release = verifyCompiledWorkerRelease(input.release);
      if (
        !workerHexDigestSchema.safeParse(input.buildDigest).success ||
        !workerHexDigestSchema.safeParse(input.sourceDigest).success
      ) {
        throw new Error('BUILD_FAILED');
      }
      const key = keyOf(input);
      const existing = retained.get(key);
      if (existing) {
        if (
          existing.buildDigest !== input.buildDigest ||
          existing.sourceDigest !== input.sourceDigest ||
          existing.release.buildDigest !== release.buildDigest ||
          existing.release.sourceDigest !== release.sourceDigest ||
          existing.release.workerCode !== release.workerCode ||
          existing.release.clientCode !== release.clientCode ||
          existing.release.cssCode !== release.cssCode
        ) {
          throw new Error('BUILD_FAILED');
        }
        return;
      }
      const bytes = Buffer.byteLength(JSON.stringify(release), 'utf8');
      if (bytes > MAX_RETAINED_BYTES) {
        throw new Error('QUOTA_EXCEEDED');
      }
      while (
        retained.size >= MAX_RETAINED_RELEASES ||
        retainedBytes + bytes > MAX_RETAINED_BYTES
      ) {
        const oldest = retained.entries().next().value;
        if (!oldest) throw new Error('QUOTA_EXCEEDED');
        retained.delete(oldest[0]);
        retainedBytes -= oldest[1].bytes;
      }
      retainedBytes += bytes;
      retained.set(key, {
        merchantId: input.merchantId,
        buildId: input.buildId,
        buildDigest: input.buildDigest,
        sourceDigest: input.sourceDigest,
        release: structuredClone(release),
        bytes,
      });
    },
    read(binding: WorkerReleaseBinding): VerifiedWorkerRelease {
      const key = keyOf(binding);
      const found = retained.get(key);
      if (
        !found ||
        found.merchantId !== binding.merchantId ||
        found.buildId !== binding.buildId ||
        found.buildDigest !== binding.buildDigest ||
        found.sourceDigest !== binding.sourceDigest
      ) {
        throw new Error('OUTPUT_NOT_RETAINED');
      }
      retained.delete(key);
      retained.set(key, found);
      return structuredClone(found.release);
    },
  };
}

export type WorkerReleaseArtifacts = ReturnType<
  typeof createWorkerReleaseArtifacts
>;
