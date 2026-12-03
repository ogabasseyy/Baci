import { randomBytes } from 'node:crypto';

export const key = Buffer.alloc(32, 7);
export const merchantId = '643a070c-5828-4f47-bccd-2f5ab1e680ba';
export const ownerId = '8654114b-4c4d-44c1-985a-8a2abf375ee6';
export const otherId = '14623823-ad54-4b52-b9b8-c695c3d41e14';
export const connectionId = 'fe613c69-ff94-4ee6-b59f-53497aa93127';
export const jobId = 'aba89920-e8c6-42d5-b840-efcd26e901f8';
export const buildId = '3656216a-256a-4aa6-84ba-f5ca5100a590';
export const digest = 'a'.repeat(64);
export const previewOrigin = 'https://builder.baci.test';

export const build = {
  jobId,
  attemptNonce: 'd12d58dc-0a4d-4cb6-905f-39452aacdcaa',
  buildDigest: digest,
  receiptDigest: 'b'.repeat(64),
  hostOrigin: 'https://synthetic.mybaci.store',
  workerBuildDigest: 'c'.repeat(64),
};

export const capture = {
  buildId,
  routeId: '/',
  idempotencyKey: '206df900-f6b7-4b73-ae3c-57ec56056e0c',
};

export function envelope() {
  return {
    version: 1,
    nonce: randomBytes(32).toString('hex'),
    expiresAt: Date.now() + 15000,
    accessToken: 'synthetic.linked.token',
    actorUserId: ownerId,
    merchantId,
    connectionId,
    grantVersion: 3,
  };
}
