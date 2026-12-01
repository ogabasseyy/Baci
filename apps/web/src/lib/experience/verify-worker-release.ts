import { createHash } from 'node:crypto';
import {
  type VerifiedWorkerRelease,
  verifiedWorkerReleaseSchema,
} from '@/schemas/experience-worker-release';

export type { VerifiedWorkerRelease };

function sha256Chunks(chunks: readonly string[]): string {
  const hash = createHash('sha256');
  for (const chunk of chunks) {
    hash.update(chunk).update('\0');
  }
  return hash.digest('hex');
}

const CSS_PATH_PLACEHOLDER = '/_baci/assets/styles.__CSSHASH12_.css';

/**
 * Validates a compiled zero-binding Worker release and cryptographically rebinds
 * asset hashes and `buildDigest` to the returned code bytes.
 */
export function verifyCompiledWorkerRelease(
  value: unknown
): VerifiedWorkerRelease {
  const parsed = verifiedWorkerReleaseSchema.safeParse(value);
  if (!parsed.success) {
    throw new Error('BUILD_FAILED');
  }
  const release = parsed.data;
  const workerRawBytes = Buffer.byteLength(release.workerCode, 'utf8');
  const clientRawBytes = Buffer.byteLength(release.clientCode, 'utf8');
  const cssRawBytes = Buffer.byteLength(release.cssCode, 'utf8');
  if (
    workerRawBytes + clientRawBytes + cssRawBytes > 16 * 1024 * 1024 ||
    release.metrics.workerRawBytes !== workerRawBytes ||
    release.metrics.clientRawBytes !== clientRawBytes ||
    release.metrics.cssRawBytes !== cssRawBytes
  ) {
    throw new Error('BUILD_FAILED');
  }

  const expectedClientPath = `/_baci/assets/client.${sha256Chunks([release.clientCode]).slice(0, 12)}.js`;
  const expectedCssPath = `/_baci/assets/styles.${sha256Chunks([release.cssCode]).slice(0, 12)}.css`;
  if (
    release.assets.clientAssetPath !== expectedClientPath ||
    release.assets.cssAssetPath !== expectedCssPath ||
    !release.workerCode.includes(expectedClientPath) ||
    !release.workerCode.includes(expectedCssPath)
  ) {
    throw new Error('BUILD_FAILED');
  }

  const workerTemplateCode = release.workerCode.replaceAll(
    release.assets.cssAssetPath,
    CSS_PATH_PLACEHOLDER
  );
  const cssTemplate = release.cssCode.replaceAll(
    release.buildDigest,
    '__BACI_BUILD_DIGEST__'
  );
  const recomputedBuildDigest = sha256Chunks([
    release.sourceDigest,
    workerTemplateCode,
    release.clientCode,
    cssTemplate,
  ]);
  if (recomputedBuildDigest !== release.buildDigest) {
    throw new Error('BUILD_FAILED');
  }

  return release;
}
