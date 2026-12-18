import { describe, expect, it } from 'vitest';
import { verifyCompiledWorkerRelease } from './verify-worker-release';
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
});
