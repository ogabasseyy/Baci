import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  extractVerifiedReleaseIdentity,
  verifyCompiledWorkerRelease,
} from './verify-worker-release';
import { buildValidSyntheticWorkerRelease } from './verify-worker-release.test-support';

describe('verifyCompiledWorkerRelease', () => {
  it('rejects a partially materialized CSS asset path', () => {
    const placeholder = '/_baci/assets/styles.__CSSHASH12_.css';
    const release = buildValidSyntheticWorkerRelease(
      'two-css-references',
      `const extraStylesheet = "${placeholder}";`
    );
    const workerCode = release.workerCode.replace(
      release.assets.cssAssetPath,
      placeholder
    );
    expect(() =>
      verifyCompiledWorkerRelease({
        ...release,
        workerCode,
        metrics: {
          ...release.metrics,
          workerRawBytes: Buffer.byteLength(workerCode, 'utf8'),
        },
      })
    ).toThrow('BUILD_FAILED');
  });

  it('verifies content-bound buildDigest and rejects tampered workerCode/clientCode/cssCode with reused digests', () => {
    const valid = buildValidSyntheticWorkerRelease('orbit');
    expect(verifyCompiledWorkerRelease(valid).buildDigest).toBe(
      valid.buildDigest
    );

    const tamperedWorker = {
      ...valid,
      workerCode: `${valid.workerCode}//tampered`,
      metrics: {
        ...valid.metrics,
        workerRawBytes: Buffer.byteLength(`${valid.workerCode}//tampered`),
      },
    };
    expect(() => verifyCompiledWorkerRelease(tamperedWorker)).toThrow(
      'BUILD_FAILED'
    );

    const tamperedClient = { ...valid, clientCode: 'alert(1);//samelen!' };
    expect(() => verifyCompiledWorkerRelease(tamperedClient)).toThrow(
      'BUILD_FAILED'
    );

    // Recomputes gzip sizes rather than trusting understated sandbox metrics
    const understatedMetrics = {
      ...valid,
      metrics: { ...valid.metrics, workerGzipBytes: 1, clientGzipBytes: 1 },
    };
    expect(
      verifyCompiledWorkerRelease(understatedMetrics).metrics.workerGzipBytes
    ).toBeGreaterThan(10);
  });

  it('verifies CSS-only declared-asset releases where compiler hashed CLIENT_PATH_PLACEHOLDER without client-bundle asset URLs', () => {
    const clientPlaceholder = '/_baci/assets/client.__CLIHASH12_.js';
    const cssPlaceholder = '/_baci/assets/styles.__CSSHASH12_.css';
    const banner =
      '/*@baci-release:{"merchantSlug":"orbit","mode":"full-code","claimedRoutes":["/"],"frameAncestorOrigins":["https://usebaci.com"],"cspAllowlist":{"scriptOrigins":[],"connectOrigins":[],"imgOrigins":[]},"hasDeclaredAssets":true,"assetHashes":{}}*/\n';
    const sourceDigest = 'a'.repeat(64);
    const clientCode = 'console.log("css-only-asset-build");';
    const cssTemplate =
      '.hero{background:url("/published/orbit/__BACI_BUILD_DIGEST__/assets/hero")}';
    const workerTemplate = `${banner}export default { fetch(){ return "${clientPlaceholder}:${cssPlaceholder}"; } };`;

    // Match compiler sha256Chunks([sourceDigest, workerTemplate, clientTemplateCode, cssTemplate])
    const sha256Chunks = (chunks: readonly string[]) => {
      const h = createHash('sha256');
      for (const c of chunks) h.update(c).update('\0');
      return h.digest('hex');
    };
    const buildDigest = sha256Chunks([
      sourceDigest,
      workerTemplate,
      clientCode,
      cssTemplate,
    ]);
    const cssCode = cssTemplate.replaceAll(
      '__BACI_BUILD_DIGEST__',
      buildDigest
    );
    const clientAssetPath = `/_baci/assets/client.${sha256Chunks([clientCode]).slice(0, 12)}.js`;
    const cssAssetPath = `/_baci/assets/styles.${sha256Chunks([cssCode]).slice(0, 12)}.css`;
    const workerCode = workerTemplate
      .replaceAll(clientPlaceholder, clientAssetPath)
      .replaceAll(cssPlaceholder, cssAssetPath);

    const verified = verifyCompiledWorkerRelease({
      buildDigest,
      sourceDigest,
      workerCode,
      clientCode,
      cssCode,
      assets: { clientAssetPath, cssAssetPath },
      metrics: {
        workerRawBytes: Buffer.byteLength(workerCode, 'utf8'),
        workerGzipBytes: 64,
        clientRawBytes: Buffer.byteLength(clientCode, 'utf8'),
        clientGzipBytes: 32,
        cssRawBytes: Buffer.byteLength(cssCode, 'utf8'),
        cssGzipBytes: 32,
      },
      bindings: [] as const,
      cspGovernance: {
        allowlist: { scriptOrigins: [], connectOrigins: [], imgOrigins: [] },
        vettedOrigins: [],
        unvettedOrigins: [],
        unvettedByDirective: {
          scriptOrigins: [],
          connectOrigins: [],
          imgOrigins: [],
        },
      },
    });
    expect(verified.buildDigest).toBe(buildDigest);

    // Greedy single-line banner capture preserves embedded `}*/` inside JSON string fields
    const embeddedCloseBanner =
      '/*@baci-release:{"merchantSlug":"orbit","mode":"full-code","claimedRoutes":["/","/note}*/test"],"frameAncestorOrigins":["https://usebaci.com"],"cspAllowlist":{"scriptOrigins":[],"connectOrigins":[],"imgOrigins":[]},"assetHashes":{}}*/\n';
    const identity = extractVerifiedReleaseIdentity({
      ...verified,
      workerCode: `${embeddedCloseBanner}export default {};`,
    });
    expect(identity?.claimedRoutes).toEqual(['/', '/note}*/test']);
  });
});
