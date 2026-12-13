// @vitest-environment node
import { createServer, type IncomingMessage } from 'node:http';
import type { SupabaseClient } from '@supabase/supabase-js';
import { afterEach, vi } from 'vitest';
import type { BuilderIdentity } from '@/lib/builder-connector/types';
import { getLinkedUser } from '../../builder-auth/user-client';
import { createBuilderPilotRuntimePorts } from './ports';

const merchantId = '10000000-0000-4000-8000-000000000001';
const buildId = '20000000-0000-4000-8000-000000000002';
const actorUserId = '30000000-0000-4000-8000-000000000003';
const connectionId = '40000000-0000-4000-8000-000000000004';
const previewOrigin = 'https://builder-pilot.example.test';
const verifierKey = new Uint8Array(32).fill(3);
const selection = {
  buildId,
  routeId: 'home',
  idempotencyKey: '50000000-0000-4000-8000-000000000005',
};
const receipt = {
  merchantId,
  jobId: '60000000-0000-4000-8000-000000000006',
  attemptNonce: '70000000-0000-4000-8000-000000000007',
  buildDigest: 'a'.repeat(64),
  receiptDigest: 'b'.repeat(64),
  workerBuildDigest: 'c'.repeat(64),
  hostOrigin: 'https://synthetic.mybaci.store',
};
const capture = {
  evidenceId: '80000000-0000-4000-8000-000000000008',
  buildId,
  buildDigest: receipt.buildDigest,
  previewUrl: `${previewOrigin}/builder/experience/preview?merchant=${merchantId}&build=${buildId}&routeId=home`,
};

const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const close of cleanups.splice(0).reverse()) await close();
  vi.clearAllMocks();
});

function settings(verifierPort: number) {
  return {
    runner: {
      endpoint: 'https://runner.example.test/v1/execute',
      key: new Uint8Array(32).fill(1),
      toolchainDigest: 'e'.repeat(64),
    },
    buildKey: new Uint8Array(32).fill(2),
    verifierKey,
    verifierPort,
    previewOrigin,
    supabase: { url: 'https://example.supabase.co', anonKey: 'anon' },
    resolveLinkedAccessToken: vi.fn(
      async (_identity: BuilderIdentity) => 'synthetic.token'
    ),
  };
}

async function fixture(
  reply: (path: string) => { status: number; body?: string } = (path) =>
    path === '/v1/build'
      ? { status: 204 }
      : { status: 200, body: JSON.stringify(capture) }
) {
  const messages: Array<{
    headers: IncomingMessage['headers'];
    path: string;
    body: string;
    method?: string;
  }> = [];
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => {
      const message = {
        headers: req.headers,
        path: req.url ?? '',
        body: Buffer.concat(chunks).toString('utf8'),
        method: req.method,
      };
      messages.push(message);
      const response = reply(message.path);
      res.writeHead(response.status);
      res.end(response.body);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  cleanups.push(
    () =>
      new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve()))
      )
  );
  const address = server.address();
  if (!address || typeof address === 'string')
    throw Error('Invalid fixture address');
  const config = settings(address.port);
  const ports = createBuilderPilotRuntimePorts(config);
  cleanups.push(ports.close);
  const rpc = vi.fn(async () => ({ data: true, error: null }));
  const ctx = {
    merchantId,
    supabase: {
      rpc,
      auth: {
        getUser: async () => ({
          data: { user: { id: actorUserId } },
          error: null,
        }),
      },
    } as unknown as SupabaseClient,
    identity: {
      actorUserId,
      connectionId,
      grantVersion: 4,
      scopes: new Set(['storefront.write']),
      allowedMerchantIds: [merchantId],
      allowCreateStore: false,
    } satisfies BuilderIdentity,
  };
  vi.mocked(getLinkedUser).mockResolvedValue({
    actorUserId,
    client: ctx.supabase,
    user: { id: actorUserId },
  } as Awaited<ReturnType<typeof getLinkedUser>>);
  return { ports, messages, rpc, ctx, config };
}

export const portTest = {
  merchantId,
  buildId,
  actorUserId,
  connectionId,
  previewOrigin,
  verifierKey,
  selection,
  receipt,
  capture,
  settings,
  fixture,
};
