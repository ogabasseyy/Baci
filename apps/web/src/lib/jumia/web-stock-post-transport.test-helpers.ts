import { vi } from 'vitest';
import { createJumiaWebStockPostTransport } from './web-stock-post-transport';
import { runJumiaWebStockSend } from './web-stock-sync-send';

export const leaseId = '00000000-0000-4000-8000-000000000001';
export const batchId = '00000000-0000-4000-8000-000000000002';
export const proofId = '00000000-0000-4000-8000-000000000003';
export const attemptId = '00000000-0000-4000-8000-000000000004';
export const feedId = '00000000-0000-4000-8000-000000000005';
export const authorityId = '00000000-0000-4000-8000-000000000007';
export const productsBody =
  '{"products":[{"sellerSku":" Écran-新 ","id":"00000000-0000-4000-8000-000000000006","stock":0}]}';

type Coordinator = Parameters<typeof runJumiaWebStockSend>[0];
type Wire = Parameters<typeof createJumiaWebStockPostTransport>[0];
export function mockJob(
  mode: 'oauth' | 'self_authorization' = 'oauth',
  environment: 'production' | 'staging' = 'staging'
) {
  const expiresAt = Date.now() + 10_000;
  const work = {
    state: 'new' as const,
    leaseId,
    batchId,
    scope: {
      environment,
      merchantId: '00000000-0000-4000-8000-000000000011',
      integrationId: '00000000-0000-4000-8000-000000000012',
      shopId: '00000000-0000-4000-8000-000000000013',
      marketplaceKey: 'jumia-ng',
      connectionType: mode,
      grantRevision: '3',
    },
    expiresAt,
    mappings: [
      {
        mappingId: '00000000-0000-4000-8000-000000000014',
        id: '00000000-0000-4000-8000-000000000006',
        sellerSku: ' Écran-新 ',
        stock: 0,
      },
    ],
  };
  const acknowledged = (request: Parameters<Wire['commitExactFrame']>[0]) => ({
    status: 'committed',
    attemptId,
    batchId: request.batchId,
    leaseId: request.leaseId,
    proofId: request.proofId,
    authorityId,
    permitId: request.permitId,
    wireSha256: request.wireSha256,
  });
  const loadCredential = vi.fn<Wire['loadCredential']>(async () => ({
    accessToken: 'synthetic.bearer',
    authorityId,
    tokenExpiresAt: expiresAt,
    scope: work.scope,
  }));
  const commitExactFrame = vi.fn<Wire['commitExactFrame']>(async (request) =>
    acknowledged(request)
  );
  const send = vi.fn(async (_url: string, _init: RequestInit) =>
    Response.json({ feedId }, { status: 201 })
  );
  const recordStockAcceptance = vi.fn<Coordinator['recordStockAcceptance']>(
    async () => ({ leaseId, batchId, attemptId, feedId })
  );
  const transport = createJumiaWebStockPostTransport(
    { commitExactFrame, loadCredential },
    send
  );
  const ports: { -readonly [K in keyof Coordinator]: Coordinator[K] } = {
    loadLeaseWork: async () => work,
    proveSingleActiveMarketplace: async () => ({
      leaseId,
      batchId,
      scope: work.scope,
      proofId,
      expiresAt,
      activeMarketplaceKeys: ['jumia-ng'],
    }),
    ...transport,
    recordStockAcceptance,
  };
  const signal = new AbortController().signal;
  return {
    acknowledged,
    commitExactFrame,
    loadCredential,
    ports,
    recordStockAcceptance,
    run: () => runJumiaWebStockSend(ports, signal),
    send,
    transport,
    work,
  };
}
