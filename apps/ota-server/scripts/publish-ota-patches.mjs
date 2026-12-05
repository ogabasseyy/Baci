import { execFile as execFileCb } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { gzipSync } from 'node:zlib';
import { normalizeServerBaseUrl } from './publish-ota-args.mjs';
import { hashBytes } from './publish-ota-sanitize.mjs';

const execFile = promisify(execFileCb);
const BSDIFF40_MAGIC = Buffer.from('BSDIFF40', 'ascii');
const DEFAULT_MAX_PATCH_RATIO = 0.7;

export function isBsdiff40Buffer(bytes) {
  if (!bytes || bytes.byteLength < BSDIFF40_MAGIC.byteLength) {
    return false;
  }
  for (let i = 0; i < BSDIFF40_MAGIC.byteLength; i += 1) {
    if (bytes[i] !== BSDIFF40_MAGIC[i]) {
      return false;
    }
  }
  return true;
}

export async function createBsdiffPatch(oldBytes, newBytes, options = {}) {
  const bsdiffBin = options.bsdiffBin || process.env.BSDIFF_BIN || 'bsdiff';
  const maxPatchRatio = options.maxPatchRatio ?? DEFAULT_MAX_PATCH_RATIO;
  const workDir = await mkdtemp(path.join(tmpdir(), 'baci-ota-bsdiff-'));
  const oldPath = path.join(workDir, 'base.hbc');
  const newPath = path.join(workDir, 'target.hbc');
  const patchPath = path.join(workDir, 'delta.bsdiff');

  try {
    await writeFile(oldPath, oldBytes);
    await writeFile(newPath, newBytes);
    await execFile(bsdiffBin, [oldPath, newPath, patchPath]);
    const patchBytes = new Uint8Array(await readFile(patchPath));
    if (!isBsdiff40Buffer(patchBytes)) {
      throw new Error('Generated patch does not start with BSDIFF40 header');
    }
    const gzipTargetSize = gzipSync(newBytes).byteLength;
    if (
      gzipTargetSize > 0 &&
      patchBytes.byteLength > gzipTargetSize * maxPatchRatio
    ) {
      return {
        skipped: true,
        reason: 'exceeds-ratio',
        patchSize: patchBytes.byteLength,
        gzipTargetSize,
      };
    }
    return {
      skipped: false,
      patchBytes,
      patchSize: patchBytes.byteLength,
      gzipTargetSize,
    };
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
}

export async function generateAndUploadPatches({
  baseUrl,
  authHeaders,
  channel,
  platform,
  runtimeVersion,
  targetUpdateId,
  targetLaunchAsset,
  targetBundleBytes,
  fetchImpl = fetch,
  patchGenerator = createBsdiffPatch,
  maxPatchRatio = DEFAULT_MAX_PATCH_RATIO,
  bsdiffBin,
}) {
  const basesUrl = new URL('/api/admin/bases', baseUrl);
  basesUrl.searchParams.set('channel', channel);
  basesUrl.searchParams.set('platform', platform);
  basesUrl.searchParams.set('runtimeVersion', runtimeVersion);

  const basesResp = await fetchImpl(basesUrl.toString(), {
    method: 'GET',
    headers: authHeaders,
    redirect: 'error',
  });
  if (!basesResp.ok) {
    throw new Error(
      `List patch bases failed (${basesResp.status}): ${await basesResp.text()}`
    );
  }
  const basesPayload = await basesResp.json();
  const bases = Array.isArray(basesPayload?.bases) ? basesPayload.bases : [];

  const uploaded = [];
  const skipped = [];

  for (const base of bases) {
    if (!base?.updateId || !base?.r2Key) continue;
    if (base.updateId === targetUpdateId) {
      skipped.push({ baseUpdateId: base.updateId, reason: 'same-update-id' });
      continue;
    }
    if (base.hash && base.hash === targetLaunchAsset.hash) {
      skipped.push({ baseUpdateId: base.updateId, reason: 'identical-bundle' });
      continue;
    }

    const baseResp = await fetchImpl(`${baseUrl}/api/assets/${base.r2Key}`, {
      method: 'GET',
      redirect: 'error',
    });
    if (!baseResp.ok) {
      skipped.push({
        baseUpdateId: base.updateId,
        reason: `base-fetch-${baseResp.status}`,
      });
      continue;
    }
    const baseBytes = new Uint8Array(await baseResp.arrayBuffer());
    const patchResult = await patchGenerator(baseBytes, targetBundleBytes, {
      maxPatchRatio,
      bsdiffBin,
    });
    if (patchResult.skipped || !patchResult.patchBytes) {
      skipped.push({
        baseUpdateId: base.updateId,
        reason: patchResult.reason ?? 'skipped',
        patchSize: patchResult.patchSize,
        gzipTargetSize: patchResult.gzipTargetSize,
      });
      continue;
    }

    const patchHashes = hashBytes(patchResult.patchBytes);
    const putResp = await fetchImpl(
      `${baseUrl}/api/admin/patches/${base.updateId}/${targetUpdateId}`,
      {
        method: 'PUT',
        headers: {
          ...authHeaders,
          'content-type': 'application/octet-stream',
          'x-patch-sha256': patchHashes.sha256Hex,
          'x-target-asset-key': targetLaunchAsset.r2Key,
        },
        body: patchResult.patchBytes,
        redirect: 'error',
      }
    );
    if (!putResp.ok) {
      throw new Error(
        `Upload patch ${base.updateId}->${targetUpdateId} failed (${putResp.status}): ${await putResp.text()}`
      );
    }
    uploaded.push({
      baseUpdateId: base.updateId,
      kind: base.kind ?? 'remote',
      patchSize: patchResult.patchBytes.byteLength,
      gzipTargetSize: patchResult.gzipTargetSize,
      sha256: patchHashes.sha256Hex,
    });
  }

  return { uploaded, skipped };
}

export async function registerEmbeddedBundle(options, fetchImpl = fetch) {
  const bundlePath = path.resolve(options.embeddedBundlePath);
  const bundleBytes = new Uint8Array(await readFile(bundlePath));
  const bundleHashes = hashBytes(bundleBytes);
  const bundleExt = path.extname(bundlePath) || '.hbc';
  const r2Key = `bundles/${options.platform}/${bundleHashes.sha256Hex}${bundleExt}`;
  const payload = {
    platform: options.platform,
    runtimeVersion: options.runtimeVersion,
    embeddedUpdateId: options.embeddedUpdateId.trim().toLowerCase(),
    launchAsset: {
      hash: bundleHashes.sha256Base64Url,
      key: bundleHashes.sha256Hex,
      contentType: 'application/javascript',
      r2Key,
    },
  };

  if (options.dryRun) {
    return { dryRun: true, payload };
  }

  const baseUrl = normalizeServerBaseUrl(options.serverUrl);
  const authHeaders = { authorization: `Bearer ${options.token}` };

  const headResp = await fetchImpl(`${baseUrl}/api/assets/${r2Key}`, {
    method: 'HEAD',
    redirect: 'error',
  });
  const remoteSha = headResp.headers.get('x-asset-sha256')?.trim();
  if (
    !headResp.ok ||
    !remoteSha ||
    remoteSha.toLowerCase() !== bundleHashes.sha256Hex.toLowerCase()
  ) {
    const putResp = await fetchImpl(`${baseUrl}/api/admin/assets/${r2Key}`, {
      method: 'PUT',
      headers: {
        ...authHeaders,
        'content-type': 'application/javascript',
        'x-asset-sha256': bundleHashes.sha256Hex,
      },
      body: bundleBytes,
      redirect: 'error',
    });
    if (!putResp.ok) {
      throw new Error(
        `Upload embedded bundle ${r2Key} failed (${putResp.status}): ${await putResp.text()}`
      );
    }
  }

  const regResp = await fetchImpl(`${baseUrl}/api/admin/embedded`, {
    method: 'POST',
    headers: { ...authHeaders, 'content-type': 'application/json' },
    body: JSON.stringify(payload),
    redirect: 'error',
  });
  if (!regResp.ok) {
    throw new Error(
      `Register embedded bundle failed (${regResp.status}): ${await regResp.text()}`
    );
  }
  return regResp.json();
}
