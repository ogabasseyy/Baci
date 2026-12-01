import { createHash, randomUUID } from 'node:crypto';
import type { ExperienceManifest } from '@baci/shared/experience';

const sha256Hex = (value: string | Uint8Array): string =>
  createHash('sha256').update(value).digest('hex');

export async function uploadAndAdoptManifestViaMcp(params: {
  callMcpTool: (
    bearerToken: string,
    name: string,
    args: Record<string, unknown>
  ) => Promise<Record<string, unknown>>;
  bearerToken: string;
  storefrontId: string;
  manifest: ExperienceManifest;
}): Promise<{ artifactId: string; sourceDigest: string }> {
  const { callMcpTool, bearerToken, storefrontId, manifest } = params;
  const begun = await callMcpTool(bearerToken, 'begin_experience_upload', {
    storefrontId,
    manifest: {
      ...manifest,
      files: manifest.files.map((f) => ({ path: f.path, content: '' })),
    },
    files: {
      files: manifest.files.map((f) => ({
        path: f.path,
        bytes: Buffer.byteLength(f.content, 'utf8'),
        digest: sha256Hex(f.content),
      })),
    },
  });
  if (begun.status !== 'ok') {
    throw new Error(`begin_experience_upload failed: ${JSON.stringify(begun)}`);
  }
  const uploadId = (begun.value as { uploadId: string }).uploadId;

  for (const file of manifest.files) {
    const raw = Buffer.from(file.content, 'utf8');
    const wrote = await callMcpTool(bearerToken, 'write_experience_chunk', {
      storefrontId,
      uploadId,
      path: file.path,
      offset: 0,
      bytesBase64: raw.toString('base64'),
      chunkDigest: sha256Hex(raw),
    });
    if (wrote.status !== 'ok') {
      throw new Error(
        `write_experience_chunk failed: ${JSON.stringify(wrote)}`
      );
    }
  }

  const finalized = await callMcpTool(
    bearerToken,
    'finalize_experience_upload',
    { storefrontId, uploadId }
  );
  if (finalized.status !== 'ok') {
    throw new Error(
      `finalize_experience_upload failed: ${JSON.stringify(finalized)}`
    );
  }
  const artifact = finalized.value as {
    artifactId: string;
    sourceDigest: string;
  };
  const adopted = await callMcpTool(bearerToken, 'read_experience', {
    storefrontId,
    operation: 'adopt-upload',
    artifactId: artifact.artifactId,
    baseDigest: artifact.sourceDigest,
    expectedVersion: 0,
    idempotencyKey: randomUUID(),
  });
  if (adopted.status !== 'ok') {
    throw new Error(`adopt-upload failed: ${JSON.stringify(adopted)}`);
  }
  return artifact;
}
