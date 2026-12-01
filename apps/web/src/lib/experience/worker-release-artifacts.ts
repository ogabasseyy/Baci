import { z } from 'zod';

const hexDigestSchema = z.string().regex(/^[a-f0-9]{64}$/);

const cspAllowlistShape = z.strictObject({
  scriptOrigins: z.array(z.string()),
  connectOrigins: z.array(z.string()),
  imgOrigins: z.array(z.string()),
});

export const verifiedWorkerReleaseSchema = z.strictObject({
  buildDigest: hexDigestSchema,
  sourceDigest: hexDigestSchema,
  workerCode: z.string().min(1),
  clientCode: z.string().min(1),
  cssCode: z.string(),
  assets: z.strictObject({
    clientAssetPath: z
      .string()
      .regex(/^\/_baci\/assets\/client\.[a-f0-9]{12}\.js$/),
    cssAssetPath: z
      .string()
      .regex(/^\/_baci\/assets\/styles\.[a-f0-9]{12}\.css$/),
  }),
  metrics: z.strictObject({
    workerRawBytes: z.number().int().nonnegative(),
    workerGzipBytes: z.number().int().nonnegative(),
    clientRawBytes: z.number().int().nonnegative(),
    clientGzipBytes: z.number().int().nonnegative(),
    cssRawBytes: z.number().int().nonnegative(),
    cssGzipBytes: z.number().int().nonnegative(),
  }),
  bindings: z.tuple([]).readonly(),
  cspGovernance: z.strictObject({
    allowlist: cspAllowlistShape,
    vettedOrigins: z.array(z.string()),
    unvettedOrigins: z.array(z.string()).max(0),
    unvettedByDirective: cspAllowlistShape,
  }),
});

export type VerifiedWorkerRelease = z.infer<typeof verifiedWorkerReleaseSchema>;

export interface WorkerReleaseBinding {
  merchantId: string;
  buildId: string;
  buildDigest: string;
  sourceDigest: string;
}

const MAX_RETAINED_RELEASES = 32;
const MAX_RETAINED_BYTES = 64 * 1024 * 1024;

export function verifyCompiledWorkerRelease(
  value: unknown
): VerifiedWorkerRelease {
  const parsed = verifiedWorkerReleaseSchema.safeParse(value);
  if (!parsed.success) {
    throw new Error('BUILD_FAILED');
  }
  const totalBytes = Buffer.byteLength(
    parsed.data.workerCode + parsed.data.clientCode + parsed.data.cssCode,
    'utf8'
  );
  if (totalBytes > 16 * 1024 * 1024) {
    throw new Error('BUILD_FAILED');
  }
  return parsed.data;
}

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
        !hexDigestSchema.safeParse(input.buildDigest).success ||
        !hexDigestSchema.safeParse(input.sourceDigest).success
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
          existing.release.sourceDigest !== release.sourceDigest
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
