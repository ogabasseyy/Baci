import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  parseCliArgs,
  publishOta,
  registerEmbeddedBundle,
} from '../scripts/publish-ota.mjs';
import { sha256Base64Url, sha256Hex } from '../src/crypto';
import worker from '../src/index';
import type { OtaWorkerEnv } from '../src/types';
import { MockR2Bucket } from './helpers/mock-r2';

const EMBEDDED_ID = '00000000-0000-4000-8000-000000000001';
const RELEASE_A_ID = '00000000-0000-4000-8000-00000000000a';
const RELEASE_B_ID = '00000000-0000-4000-8000-00000000000b';
const UNKNOWN_BASE_ID = '00000000-0000-4000-8000-0000000000ff';

const TEST_ADMIN_TOKEN = 'test-ota-admin-token-0123456789abcdef0123456789';

function createEnv() {
  const bucket = new MockR2Bucket();
  const env: OtaWorkerEnv = {
    OTA_BUCKET: bucket,
    OTA_ADMIN_TOKEN: TEST_ADMIN_TOKEN,
  };
  return { bucket, env };
}

function makeBsdiffPayload(label: string): Uint8Array {
  return new Uint8Array(Buffer.from(`BSDIFF40${label}`, 'ascii'));
}

function createWorkerFetch(env: OtaWorkerEnv) {
  return (input: string | URL | Request, init?: RequestInit) => {
    const req =
      input instanceof Request ? input : new Request(String(input), init);
    return worker.fetch(req, env);
  };
}

const tempDirs: string[] = [];

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      await rm(dir, { recursive: true, force: true });
    }
  }
});

async function createTempExportDir(bundleText: string): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), 'baci-ota-patch-test-'));
  tempDirs.push(dir);
  await mkdir(path.join(dir, '_expo/static/js/ios'), { recursive: true });
  await writeFile(
    path.join(dir, '_expo/static/js/ios/entry.hbc'),
    Buffer.from(bundleText, 'utf8')
  );
  await writeFile(
    path.join(dir, 'metadata.json'),
    JSON.stringify({
      version: 0,
      bundler: 'metro',
      fileMetadata: {
        ios: {
          bundle: '_expo/static/js/ios/entry.hbc',
          assets: [],
        },
      },
    })
  );
  return dir;
}

describe('bsdiff patch upload and 226 IM Used serving', () => {
  it('validates BSDIFF40 header, SHA-256, UUIDs, and immutability on PUT /api/admin/patches/*', async () => {
    const { env } = createEnv();
    const patchBytes = makeBsdiffPayload('patch-a-to-b');
    const patchSha = sha256Hex(patchBytes);

    const unauth = await worker.fetch(
      new Request(
        `https://ota.usebaci.com/api/admin/patches/${RELEASE_A_ID}/${RELEASE_B_ID}`,
        {
          method: 'PUT',
          headers: { 'x-patch-sha256': patchSha },
          body: patchBytes,
        }
      ),
      env
    );
    expect(unauth.status).toBe(401);

    const sameId = await worker.fetch(
      new Request(
        `https://ota.usebaci.com/api/admin/patches/${RELEASE_A_ID}/${RELEASE_A_ID}`,
        {
          method: 'PUT',
          headers: {
            authorization: `Bearer ${TEST_ADMIN_TOKEN}`,
            'x-patch-sha256': patchSha,
          },
          body: patchBytes,
        }
      ),
      env
    );
    expect(sameId.status).toBe(400);

    const badMagic = new Uint8Array(Buffer.from('NOTPATCH1234', 'ascii'));
    const badMagicResp = await worker.fetch(
      new Request(
        `https://ota.usebaci.com/api/admin/patches/${RELEASE_A_ID}/${RELEASE_B_ID}`,
        {
          method: 'PUT',
          headers: {
            authorization: `Bearer ${TEST_ADMIN_TOKEN}`,
            'x-patch-sha256': sha256Hex(badMagic),
            'x-target-asset-key': 'bundles/ios/target.hbc',
          },
          body: badMagic,
        }
      ),
      env
    );
    expect(badMagicResp.status).toBe(400);

    const missingTargetKeyResp = await worker.fetch(
      new Request(
        `https://ota.usebaci.com/api/admin/patches/${RELEASE_A_ID}/${RELEASE_B_ID}`,
        {
          method: 'PUT',
          headers: {
            authorization: `Bearer ${TEST_ADMIN_TOKEN}`,
            'x-patch-sha256': patchSha,
          },
          body: patchBytes,
        }
      ),
      env
    );
    expect(missingTargetKeyResp.status).toBe(400);

    const badShaResp = await worker.fetch(
      new Request(
        `https://ota.usebaci.com/api/admin/patches/${RELEASE_A_ID}/${RELEASE_B_ID}`,
        {
          method: 'PUT',
          headers: {
            authorization: `Bearer ${TEST_ADMIN_TOKEN}`,
            'x-patch-sha256': '0'.repeat(64),
            'x-target-asset-key': 'bundles/ios/target.hbc',
          },
          body: patchBytes,
        }
      ),
      env
    );
    expect(badShaResp.status).toBe(400);

    const okResp = await worker.fetch(
      new Request(
        `https://ota.usebaci.com/api/admin/patches/${RELEASE_A_ID}/${RELEASE_B_ID}`,
        {
          method: 'PUT',
          headers: {
            authorization: `Bearer ${TEST_ADMIN_TOKEN}`,
            'x-patch-sha256': patchSha,
            'x-target-asset-key': 'bundles/ios/target.hbc',
          },
          body: patchBytes,
        }
      ),
      env
    );
    expect(okResp.status).toBe(200);

    // Idempotent retry with identical bytes and targetAssetKey succeeds
    const retryOk = await worker.fetch(
      new Request(
        `https://ota.usebaci.com/api/admin/patches/${RELEASE_A_ID}/${RELEASE_B_ID}`,
        {
          method: 'PUT',
          headers: {
            authorization: `Bearer ${TEST_ADMIN_TOKEN}`,
            'x-patch-sha256': patchSha,
            'x-target-asset-key': 'bundles/ios/target.hbc',
          },
          body: patchBytes,
        }
      ),
      env
    );
    expect(retryOk.status).toBe(200);

    // Conflicting targetAssetKey returns 409
    const conflictMeta = await worker.fetch(
      new Request(
        `https://ota.usebaci.com/api/admin/patches/${RELEASE_A_ID}/${RELEASE_B_ID}`,
        {
          method: 'PUT',
          headers: {
            authorization: `Bearer ${TEST_ADMIN_TOKEN}`,
            'x-patch-sha256': patchSha,
            'x-target-asset-key': 'bundles/ios/other.hbc',
          },
          body: patchBytes,
        }
      ),
      env
    );
    expect(conflictMeta.status).toBe(409);
  });

  it('serves 226 IM Used for matching bsdiff patch and falls back to 200 OK otherwise', async () => {
    const { bucket, env } = createEnv();
    const fullBundle = new Uint8Array(Buffer.from('full-bundle-bytes', 'utf8'));
    const patchBytes = makeBsdiffPayload('delta-bytes');
    const assetKey = 'bundles/ios/target-bundle.hbc';

    await bucket.put(`assets/${assetKey}`, fullBundle, {
      httpMetadata: { contentType: 'application/javascript' },
      customMetadata: {
        sha256Hex: sha256Hex(fullBundle),
        sha256Base64Url: sha256Base64Url(fullBundle),
      },
    });
    await bucket.put(
      `patches/${RELEASE_A_ID}/${RELEASE_B_ID}.bsdiff`,
      patchBytes,
      {
        httpMetadata: { contentType: 'application/octet-stream' },
        customMetadata: {
          sha256Hex: sha256Hex(patchBytes),
          sha256Base64Url: sha256Base64Url(patchBytes),
          targetAssetKey: assetKey,
        },
      }
    );

    // 1. Matching bsdiff request -> 226 IM Used
    const patchResp = await worker.fetch(
      new Request(`https://ota.usebaci.com/api/assets/${assetKey}`, {
        headers: {
          'a-im': 'gzip, bsdiff',
          'expo-current-update-id': RELEASE_A_ID,
          'expo-requested-update-id': RELEASE_B_ID,
        },
      }),
      env
    );
    expect(patchResp.status).toBe(226);
    expect(patchResp.headers.get('im')).toBe('bsdiff');
    expect(patchResp.headers.get('expo-base-update-id')).toBe(RELEASE_A_ID);
    expect(patchResp.headers.get('cache-control')).toBe('private, no-store');
    expect(patchResp.headers.get('vary')).toBe(
      'A-IM, Expo-Current-Update-ID, Expo-Requested-Update-ID'
    );
    expect(new Uint8Array(await patchResp.arrayBuffer())).toEqual(patchBytes);

    // 2. Unknown base -> graceful 200 OK full bundle with Vary header
    const missResp = await worker.fetch(
      new Request(`https://ota.usebaci.com/api/assets/${assetKey}`, {
        headers: {
          'a-im': 'bsdiff',
          'expo-current-update-id': UNKNOWN_BASE_ID,
          'expo-requested-update-id': RELEASE_B_ID,
        },
      }),
      env
    );
    expect(missResp.status).toBe(200);
    expect(missResp.headers.get('vary')).toBe(
      'A-IM, Expo-Current-Update-ID, Expo-Requested-Update-ID'
    );
    expect(new Uint8Array(await missResp.arrayBuffer())).toEqual(fullBundle);

    // 3. Spoofed asset path where targetAssetKey doesn't match -> 200 OK full asset
    const otherBundle = new Uint8Array(Buffer.from('other-bundle', 'utf8'));
    await bucket.put('assets/bundles/ios/other.hbc', otherBundle, {
      httpMetadata: { contentType: 'application/javascript' },
    });
    const spoofResp = await worker.fetch(
      new Request('https://ota.usebaci.com/api/assets/bundles/ios/other.hbc', {
        headers: {
          'a-im': 'bsdiff',
          'expo-current-update-id': RELEASE_A_ID,
          'expo-requested-update-id': RELEASE_B_ID,
        },
      }),
      env
    );
    expect(spoofResp.status).toBe(200);
    expect(new Uint8Array(await spoofResp.arrayBuffer())).toEqual(otherBundle);

    // 4. Patch without targetAssetKey metadata fails closed -> 200 OK full asset
    await bucket.put(
      `patches/${UNKNOWN_BASE_ID}/${RELEASE_B_ID}.bsdiff`,
      patchBytes,
      {
        httpMetadata: { contentType: 'application/octet-stream' },
        customMetadata: {
          sha256Hex: sha256Hex(patchBytes),
          sha256Base64Url: sha256Base64Url(patchBytes),
        },
      }
    );
    const unboundResp = await worker.fetch(
      new Request(`https://ota.usebaci.com/api/assets/${assetKey}`, {
        headers: {
          'a-im': 'bsdiff',
          'expo-current-update-id': UNKNOWN_BASE_ID,
          'expo-requested-update-id': RELEASE_B_ID,
        },
      }),
      env
    );
    expect(unboundResp.status).toBe(200);
    expect(new Uint8Array(await unboundResp.arrayBuffer())).toEqual(fullBundle);
  });
});

describe('embedded registration, base listing, and CLI patch publishing', () => {
  it('parses --register-embedded and --generate-patches CLI flags', () => {
    const reg = parseCliArgs([
      '--register-embedded',
      '--embedded-bundle',
      '/tmp/main.jsbundle',
      '--embedded-update-id',
      EMBEDDED_ID,
      '--platform',
      'ios',
      '--runtime',
      '2.1.700-ios-sdk58',
      '--token',
      'tok',
    ]);
    expect(reg.registerEmbedded).toBe(true);
    expect(reg.embeddedBundlePath).toBe('/tmp/main.jsbundle');
    expect(reg.embeddedUpdateId).toBe(EMBEDDED_ID);

    const pub = parseCliArgs([
      '--dist',
      '/tmp/dist',
      '--platform',
      'ios',
      '--runtime',
      '2.1.700-ios-sdk58',
      '--generate-patches',
      '--token',
      'tok',
    ]);
    expect(pub.generatePatches).toBe(true);
  });

  it('registers embedded bundle, generates patches on publish (embedded->A, A->B, embedded->B), and serves 226', async () => {
    const { env } = createEnv();
    const fetchImpl = createWorkerFetch(env);
    const runtimeVersion = '2.1.700-ios-sdk58';

    // Write embedded store bundle to temp file
    const embeddedDir = await mkdtemp(path.join(tmpdir(), 'baci-ota-emb-'));
    tempDirs.push(embeddedDir);
    const embeddedPath = path.join(embeddedDir, 'main.hbc');
    await writeFile(embeddedPath, Buffer.from('embedded-bundle-v0', 'utf8'));

    const regResult = await registerEmbeddedBundle(
      {
        platform: 'ios',
        runtimeVersion,
        embeddedBundlePath: embeddedPath,
        embeddedUpdateId: EMBEDDED_ID,
        serverUrl: 'https://ota.usebaci.com',
        token: TEST_ADMIN_TOKEN,
      },
      fetchImpl
    );
    expect(regResult.ok).toBe(true);

    const mockPatchGenerator = async (
      oldBytes: Uint8Array,
      newBytes: Uint8Array
    ) => {
      const oldTag = createHash('sha256')
        .update(oldBytes)
        .digest('hex')
        .slice(0, 8);
      const newTag = createHash('sha256')
        .update(newBytes)
        .digest('hex')
        .slice(0, 8);
      const patchBytes = makeBsdiffPayload(`:${oldTag}->${newTag}`);
      return {
        skipped: false,
        patchBytes,
        patchSize: patchBytes.byteLength,
        gzipTargetSize: 1000,
      };
    };

    // Publish Release A (should generate patch from EMBEDDED_ID -> RELEASE_A_ID)
    const distA = await createTempExportDir('bundle-release-A-content');
    const pubA = await publishOta(
      {
        distDir: distA,
        platform: 'ios',
        runtimeVersion,
        channel: 'production',
        updateId: RELEASE_A_ID,
        serverUrl: 'https://ota.usebaci.com',
        token: TEST_ADMIN_TOKEN,
        generatePatches: true,
        patchGenerator: mockPatchGenerator,
      },
      fetchImpl
    );
    expect(pubA.ok).toBe(true);
    const patchesA = pubA.patches as {
      uploaded: Array<{ baseUpdateId: string; kind: string }>;
    };
    expect(patchesA.uploaded).toHaveLength(1);
    expect(patchesA.uploaded[0]).toMatchObject({
      baseUpdateId: EMBEDDED_ID,
      kind: 'embedded',
    });

    // Publish Release B (should generate patches from RELEASE_A_ID -> B and EMBEDDED_ID -> B)
    const distB = await createTempExportDir('bundle-release-B-content');
    const pubB = await publishOta(
      {
        distDir: distB,
        platform: 'ios',
        runtimeVersion,
        channel: 'production',
        updateId: RELEASE_B_ID,
        serverUrl: 'https://ota.usebaci.com',
        token: TEST_ADMIN_TOKEN,
        generatePatches: true,
        patchGenerator: mockPatchGenerator,
      },
      fetchImpl
    );
    expect(pubB.ok).toBe(true);
    const patchesB = pubB.patches as {
      uploaded: Array<{ baseUpdateId: string; kind: string }>;
    };
    expect(patchesB.uploaded.map((p) => p.baseUpdateId).sort()).toEqual(
      [EMBEDDED_ID, RELEASE_A_ID].sort()
    );

    // Fetch Release B launch bundle with A-IM: bsdiff from Release A -> 226 IM Used
    const bundleBHash = sha256Hex(
      new Uint8Array(Buffer.from('bundle-release-B-content', 'utf8'))
    );
    const assetPath = `bundles/ios/${bundleBHash}.hbc`;

    const otaToOta = await worker.fetch(
      new Request(`https://ota.usebaci.com/api/assets/${assetPath}`, {
        headers: {
          'a-im': 'bsdiff',
          'expo-current-update-id': RELEASE_A_ID,
          'expo-requested-update-id': RELEASE_B_ID,
        },
      }),
      env
    );
    expect(otaToOta.status).toBe(226);
    expect(otaToOta.headers.get('expo-base-update-id')).toBe(RELEASE_A_ID);

    // Fresh install -> Release B -> 226 IM Used
    const freshToOta = await worker.fetch(
      new Request(`https://ota.usebaci.com/api/assets/${assetPath}`, {
        headers: {
          'a-im': 'bsdiff',
          'expo-current-update-id': EMBEDDED_ID,
          'expo-requested-update-id': RELEASE_B_ID,
        },
      }),
      env
    );
    expect(freshToOta.status).toBe(226);
    expect(freshToOta.headers.get('expo-base-update-id')).toBe(EMBEDDED_ID);

    // Unknown old base -> 200 OK full bundle fallback
    const fallback = await worker.fetch(
      new Request(`https://ota.usebaci.com/api/assets/${assetPath}`, {
        headers: {
          'a-im': 'bsdiff',
          'expo-current-update-id': UNKNOWN_BASE_ID,
          'expo-requested-update-id': RELEASE_B_ID,
        },
      }),
      env
    );
    expect(fallback.status).toBe(200);
    expect(await fallback.text()).toBe('bundle-release-B-content');
  });
});
