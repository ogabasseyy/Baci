import { authenticateAdmin, parseJsonBody } from './admin-auth';
import {
  canonicalDeepEqual,
  putImmutableAsset,
  verifyAssetIntegrity,
} from './admin-storage';
import { sha256Base64Url, sha256Hex } from './crypto';
import { parseStoredPointer, parseStoredRelease } from './stored-record-parser';
import type {
  EmbeddedRegistrationPayload,
  EmbeddedReleaseRecord,
  OtaPlatform,
  OtaWorkerEnv,
  PatchBaseCandidate,
} from './types';
import {
  errorResponse,
  isPlainObject,
  jsonResponse,
  MAX_ASSET_UPLOAD_BYTES,
  MAX_ROLLBACK_JSON_BYTES,
  readBodyBytesWithLimit,
  ValidationError,
  validateAssetKey,
  validateChannelName,
  validatePlatform,
  validateRuntimeVersion,
  validateStoredAsset,
  validateUpdateId,
} from './validation';

const ADMIN_PATCHES_PREFIX = '/api/admin/patches/';
const SHA256_HEX_REGEX = /^[0-9a-f]{64}$/i;
const BSDIFF40_MAGIC = new Uint8Array([
  0x42, 0x53, 0x44, 0x49, 0x46, 0x46, 0x34, 0x30,
]); // "BSDIFF40"
const MAX_EMBEDDED_INDEX_ENTRIES = 10;
const MAX_EMBEDDED_INDEX_RETRIES = 5;

export function hasBsdiff40Magic(bytes: Uint8Array): boolean {
  if (bytes.byteLength < BSDIFF40_MAGIC.byteLength) {
    return false;
  }
  for (let i = 0; i < BSDIFF40_MAGIC.byteLength; i += 1) {
    if (bytes[i] !== BSDIFF40_MAGIC[i]) {
      return false;
    }
  }
  return true;
}

function parsePatchRouteIds(pathname: string): {
  baseUpdateId: string;
  targetUpdateId: string;
} {
  const rest = pathname.slice(ADMIN_PATCHES_PREFIX.length);
  const parts = rest.split('/');
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    throw new ValidationError(
      'Invalid patch path (expected /api/admin/patches/<baseUpdateId>/<targetUpdateId>)'
    );
  }
  const baseUpdateId = validateUpdateId(parts[0]);
  const targetUpdateId = validateUpdateId(parts[1]);
  if (baseUpdateId === targetUpdateId) {
    throw new ValidationError('baseUpdateId and targetUpdateId must differ');
  }
  return { baseUpdateId, targetUpdateId };
}

export async function handleAdminUploadPatch(
  request: Request,
  env: OtaWorkerEnv,
  pathname: string
): Promise<Response> {
  if (request.method !== 'PUT') {
    return errorResponse('Method not allowed', 405);
  }
  const authError = authenticateAdmin(request, env);
  if (authError) {
    return authError;
  }

  let baseUpdateId: string;
  let targetUpdateId: string;
  try {
    ({ baseUpdateId, targetUpdateId } = parsePatchRouteIds(pathname));
  } catch (err) {
    if (err instanceof ValidationError) {
      return errorResponse(err.message, err.status);
    }
    throw err;
  }

  const expectedSha256 = request.headers.get('x-patch-sha256')?.trim();
  if (!expectedSha256 || !SHA256_HEX_REGEX.test(expectedSha256)) {
    return errorResponse(
      'Missing or invalid x-patch-sha256 header (expected 64-char hex)',
      400
    );
  }

  const rawTargetAssetKey = request.headers.get('x-target-asset-key')?.trim();
  if (!rawTargetAssetKey) {
    return errorResponse('Missing x-target-asset-key header', 400);
  }
  let targetAssetKey: string;
  try {
    targetAssetKey = validateAssetKey(rawTargetAssetKey);
  } catch (err) {
    if (err instanceof ValidationError) {
      return errorResponse(err.message, err.status);
    }
    throw err;
  }

  let bytes: Uint8Array;
  try {
    bytes = await readBodyBytesWithLimit(request, MAX_ASSET_UPLOAD_BYTES);
  } catch (err) {
    if (err instanceof ValidationError) {
      return errorResponse(err.message, err.status);
    }
    throw err;
  }
  if (bytes.byteLength === 0) {
    return errorResponse('Patch body cannot be empty', 400);
  }
  if (!hasBsdiff40Magic(bytes)) {
    return errorResponse('Patch body must be a valid BSDIFF40 payload', 400);
  }

  const actualSha256 = sha256Hex(bytes);
  if (expectedSha256.toLowerCase() !== actualSha256.toLowerCase()) {
    return errorResponse('Uploaded patch SHA-256 mismatch', 400);
  }
  const actualBase64Url = sha256Base64Url(bytes);

  const storageKey = `patches/${baseUpdateId}/${targetUpdateId}.bsdiff`;
  const status = await putImmutableAsset(
    env,
    storageKey,
    bytes,
    'application/octet-stream',
    actualSha256,
    actualBase64Url,
    targetAssetKey ? { targetAssetKey } : undefined
  );
  if (status === 'conflict') {
    return errorResponse(
      'Patch already exists with conflicting bytes or metadata',
      409
    );
  }

  return jsonResponse({
    ok: true,
    baseUpdateId,
    targetUpdateId,
    storageKey,
    size: bytes.byteLength,
    sha256: actualSha256,
    ...(targetAssetKey ? { targetAssetKey } : {}),
  });
}

function parseEmbeddedPayload(raw: unknown): EmbeddedRegistrationPayload {
  if (!isPlainObject(raw)) {
    throw new ValidationError(
      'Embedded registration body must be a JSON object'
    );
  }
  const platform = validatePlatform(
    typeof raw.platform === 'string' ? raw.platform : undefined
  );
  const runtimeVersion = validateRuntimeVersion(
    typeof raw.runtimeVersion === 'string' ? raw.runtimeVersion : undefined
  );
  if (typeof raw.embeddedUpdateId !== 'string') {
    throw new ValidationError('embeddedUpdateId is required');
  }
  const embeddedUpdateId = validateUpdateId(raw.embeddedUpdateId);
  const launchAsset = validateStoredAsset(raw.launchAsset, 'launchAsset');
  return { platform, runtimeVersion, embeddedUpdateId, launchAsset };
}

async function appendEmbeddedIndexCas(
  env: OtaWorkerEnv,
  indexKey: string,
  embeddedUpdateId: string
): Promise<boolean> {
  for (let attempt = 0; attempt < MAX_EMBEDDED_INDEX_RETRIES; attempt += 1) {
    const existingObj = await env.OTA_BUCKET.get(indexKey);
    let currentIds: string[] = [];
    if (existingObj) {
      try {
        const parsed = await existingObj.json<unknown>();
        if (
          isPlainObject(parsed) &&
          Array.isArray(parsed.embeddedUpdateIds) &&
          parsed.embeddedUpdateIds.every((id) => typeof id === 'string')
        ) {
          currentIds = parsed.embeddedUpdateIds;
        }
      } catch {
        currentIds = [];
      }
    }
    const nextIds = [
      ...currentIds.filter((id) => id !== embeddedUpdateId),
      embeddedUpdateId,
    ].slice(-MAX_EMBEDDED_INDEX_ENTRIES);
    const body = JSON.stringify({
      embeddedUpdateIds: nextIds,
      updatedAt: new Date().toISOString(),
    });
    const wrote = await env.OTA_BUCKET.put(indexKey, body, {
      httpMetadata: { contentType: 'application/json; charset=utf-8' },
      onlyIf: existingObj?.etag
        ? { etagMatches: existingObj.etag }
        : { etagDoesNotMatch: '*' },
    });
    if (wrote) {
      return true;
    }
  }
  return false;
}

export async function handleAdminRegisterEmbedded(
  request: Request,
  env: OtaWorkerEnv
): Promise<Response> {
  if (request.method !== 'POST') {
    return errorResponse('Method not allowed', 405);
  }
  const authError = authenticateAdmin(request, env);
  if (authError) {
    return authError;
  }

  let payload: EmbeddedRegistrationPayload;
  try {
    payload = parseEmbeddedPayload(
      await parseJsonBody(request, MAX_ROLLBACK_JSON_BYTES)
    );
  } catch (err) {
    if (err instanceof ValidationError) {
      return errorResponse(err.message, err.status);
    }
    throw err;
  }

  const integrityError = await verifyAssetIntegrity(env, payload.launchAsset);
  if (integrityError) {
    return errorResponse(integrityError, 400);
  }

  const recordKey = `embedded/${payload.platform}/${payload.runtimeVersion}/${payload.embeddedUpdateId}.json`;
  const record: EmbeddedReleaseRecord = {
    embeddedUpdateId: payload.embeddedUpdateId,
    platform: payload.platform,
    runtimeVersion: payload.runtimeVersion,
    registeredAt: new Date().toISOString(),
    launchAsset: payload.launchAsset,
  };

  const created = await env.OTA_BUCKET.put(recordKey, JSON.stringify(record), {
    httpMetadata: { contentType: 'application/json; charset=utf-8' },
    onlyIf: { etagDoesNotMatch: '*' },
  });
  if (!created) {
    const existingObj = await env.OTA_BUCKET.get(recordKey);
    if (!existingObj) {
      return errorResponse('Embedded record conflict', 409);
    }
    try {
      const existing = await existingObj.json<EmbeddedReleaseRecord>();
      const comparableExisting = { ...existing, registeredAt: '' };
      const comparableCandidate = { ...record, registeredAt: '' };
      if (!canonicalDeepEqual(comparableExisting, comparableCandidate)) {
        return errorResponse(
          `Embedded build already registered with conflicting asset: ${payload.embeddedUpdateId}`,
          409
        );
      }
    } catch {
      return errorResponse('Embedded record conflict', 409);
    }
  }

  const indexKey = `embedded/${payload.platform}/${payload.runtimeVersion}/index.json`;
  const indexed = await appendEmbeddedIndexCas(
    env,
    indexKey,
    payload.embeddedUpdateId
  );
  if (!indexed) {
    return errorResponse('Failed to update embedded index; retry', 409);
  }

  return jsonResponse({
    ok: true,
    embeddedUpdateId: payload.embeddedUpdateId,
    platform: payload.platform,
    runtimeVersion: payload.runtimeVersion,
    r2Key: payload.launchAsset.r2Key,
  });
}

export async function handleAdminListBases(
  request: Request,
  env: OtaWorkerEnv
): Promise<Response> {
  if (request.method !== 'GET') {
    return errorResponse('Method not allowed', 405);
  }
  const authError = authenticateAdmin(request, env);
  if (authError) {
    return authError;
  }

  const url = new URL(request.url);
  let channel: string;
  let platform: OtaPlatform;
  let runtimeVersion: string;
  try {
    channel = validateChannelName(
      url.searchParams.get('channel') ?? 'production'
    );
    platform = validatePlatform(url.searchParams.get('platform'));
    runtimeVersion = validateRuntimeVersion(
      url.searchParams.get('runtimeVersion')
    );
  } catch (err) {
    if (err instanceof ValidationError) {
      return errorResponse(err.message, err.status);
    }
    throw err;
  }

  const bases: PatchBaseCandidate[] = [];
  const seenIds = new Set<string>();

  const pointerKey = `channels/${channel}/${platform}/${runtimeVersion}/current.json`;
  const pointerObj = await env.OTA_BUCKET.get(pointerKey);
  if (pointerObj) {
    try {
      const pointer = parseStoredPointer(await pointerObj.json<unknown>());
      const candidateIds = pointer?.recentReleaseIds
        ? [...pointer.recentReleaseIds].reverse()
        : pointer?.mode === 'update'
          ? [pointer.updateId]
          : [];
      for (const updateId of candidateIds) {
        if (seenIds.has(updateId)) continue;
        const releaseObj = await env.OTA_BUCKET.get(
          `releases/${channel}/${platform}/${runtimeVersion}/${updateId}.json`
        );
        if (!releaseObj) continue;
        const release = parseStoredRelease(await releaseObj.json<unknown>());
        if (!release) continue;
        seenIds.add(updateId);
        bases.push({
          updateId: release.id,
          r2Key: release.launchAsset.r2Key,
          hash: release.launchAsset.hash,
          kind: 'remote',
        });
      }
    } catch {
      // Ignore malformed pointer when enumerating optional patch bases
    }
  }

  const embeddedIndexObj = await env.OTA_BUCKET.get(
    `embedded/${platform}/${runtimeVersion}/index.json`
  );
  if (embeddedIndexObj) {
    try {
      const indexData = await embeddedIndexObj.json<unknown>();
      if (
        isPlainObject(indexData) &&
        Array.isArray(indexData.embeddedUpdateIds)
      ) {
        for (const rawId of [...indexData.embeddedUpdateIds].reverse()) {
          if (typeof rawId !== 'string' || seenIds.has(rawId)) continue;
          const embeddedObj = await env.OTA_BUCKET.get(
            `embedded/${platform}/${runtimeVersion}/${rawId}.json`
          );
          if (!embeddedObj) continue;
          const record = await embeddedObj.json<EmbeddedReleaseRecord>();
          if (!record?.launchAsset?.r2Key) continue;
          seenIds.add(rawId);
          bases.push({
            updateId: record.embeddedUpdateId,
            r2Key: record.launchAsset.r2Key,
            hash: record.launchAsset.hash,
            kind: 'embedded',
          });
        }
      }
    } catch {
      // Ignore malformed embedded index
    }
  }

  return jsonResponse({ ok: true, channel, platform, runtimeVersion, bases });
}
