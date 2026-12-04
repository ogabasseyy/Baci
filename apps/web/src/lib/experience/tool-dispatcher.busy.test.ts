import { expect, it, vi } from 'vitest';
import { BUILDER_METADATA_URL } from '@/lib/builder-connector/resource';
import type { BuilderIdentity } from '@/lib/builder-connector/types';
import { createExperienceToolDispatcher } from './tool-dispatcher';
import { createExperienceGateway } from './tool-gateway';

vi.mock('./authorization', () => ({
  requireExperienceOwner: vi.fn(async (ctx) => ctx),
}));

const id = '11111111-1111-4111-8111-111111111111';
const identity: BuilderIdentity = {
  actorUserId: id,
  connectionId: id,
  grantVersion: 1,
  scopes: new Set(['storefront.read', 'storefront.write']),
  allowedMerchantIds: [id],
  allowCreateStore: false,
};

it('returns retryable HTTP 429 through the actual dispatcher and MCP gateway', async () => {
  const query = {
    select: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    maybeSingle: vi.fn(async () => ({
      data: { id, user_id: id },
      error: null,
    })),
  };
  const finalizeBuild = vi.fn(async (): Promise<never> => {
    throw Error('BUILD_BUSY');
  });
  const execute = createExperienceToolDispatcher({
    resolveUserClient: async () => ({ from: () => query }) as never,
    finalizeBuild,
    preview: vi.fn(),
  });
  const input = { storefrontId: id, jobId: id, idempotencyKey: id };
  await expect(
    execute(identity, 'finalize_experience_build', input)
  ).resolves.toMatchObject({
    status: 'error',
    code: 'RATE_LIMITED',
  });
  const gateway = createExperienceGateway({
    metadataUrl: BUILDER_METADATA_URL,
    authenticate: async () => identity,
    execute,
  });
  const response = await gateway(
    new Request('http://localhost/api', {
      method: 'POST',
      headers: {
        authorization: 'Bearer synthetic.token',
        'content-type': 'application/json',
      },
      body: JSON.stringify(input),
    }),
    'finalize_experience_build'
  );
  expect(response.status).toBe(429);
  expect(response.headers.get('cache-control')).toBe('no-store');
  expect(await response.json()).toMatchObject({
    status: 'error',
    code: 'RATE_LIMITED',
  });
  expect(finalizeBuild).toHaveBeenCalledTimes(2);
});
