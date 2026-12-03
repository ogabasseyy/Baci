import { describe, expect, it } from 'vitest';
import { verifiedWorkerReleaseSchema } from './experience-worker-release';

describe('verifiedWorkerReleaseSchema', () => {
  it('accepts zero-binding releases with zero unvetted origins and rejects bindings or unvetted origins', () => {
    const valid = {
      buildDigest: 'a'.repeat(64),
      sourceDigest: 'b'.repeat(64),
      workerCode: 'export default {}',
      clientCode: 'console.log(1)',
      cssCode: '',
      assets: {
        clientAssetPath: '/_baci/assets/client.111111111111.js',
        cssAssetPath: '/_baci/assets/styles.222222222222.css',
      },
      metrics: {
        workerRawBytes: 17,
        workerGzipBytes: 17,
        clientRawBytes: 14,
        clientGzipBytes: 14,
        cssRawBytes: 0,
        cssGzipBytes: 0,
      },
      bindings: [],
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
    };
    expect(verifiedWorkerReleaseSchema.safeParse(valid).success).toBe(true);
    expect(
      verifiedWorkerReleaseSchema.safeParse({ ...valid, bindings: ['KV'] })
        .success
    ).toBe(false);
    expect(
      verifiedWorkerReleaseSchema.safeParse({
        ...valid,
        cspGovernance: {
          ...valid.cspGovernance,
          unvettedOrigins: ['https://evil.example'],
        },
      }).success
    ).toBe(false);
  });
});
