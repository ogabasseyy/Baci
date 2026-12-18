import { randomUUID } from 'node:crypto';
export function crossMerchantCases(artifact2Id: string, baseDigest: string) {
  return [
    {
      operation: 'read',
      artifactId: artifact2Id,
      path: 'app.tsx',
      byteOffset: 0,
      maxBytes: 4096,
    },
    {
      operation: 'patch',
      baseDigest: baseDigest,
      expectedVersion: 1,
      idempotencyKey: randomUUID(),
      files: [{ path: 'app.tsx', content: 'export default () => null;' }],
    },
  ];
}
