// @vitest-environment node
import { createServer } from 'node:http';
import { rootCertificates } from 'node:tls';
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import type { createIndependentBuildVerifier } from './build-verifier';
import { startBuilderPilotVerifier } from './verifier';
import {
  build,
  buildId,
  capture,
  connectionId,
  digest,
  envelope,
  key,
  merchantId,
  otherId,
  ownerId,
  postVerifier,
  previewOrigin,
} from './verifier.test-support';

const boundary = vi.hoisted(() => ({
  query: vi.fn(),
  end: vi.fn(),
  getLinkedUser: vi.fn(),
  verify: vi.fn(),
  capture: vi.fn(),
}));

vi.mock('pg', () => ({
  Pool: class {
    on = vi.fn();
    query = boundary.query;
    end = boundary.end;
  },
}));
vi.mock('../../builder-auth/user-client', () => ({
  getLinkedUser: boundary.getLinkedUser,
}));
vi.mock('./build-verifier', () => ({
  createIndependentBuildVerifier:
    (
      settings: Parameters<typeof createIndependentBuildVerifier>[0]
    ): ReturnType<typeof createIndependentBuildVerifier> =>
    async (ctx, value, signal) => {
      await boundary.verify(ctx, value, signal);
      await settings.record(value as Parameters<typeof settings.record>[0]);
    },
}));
vi.mock('./capture-recorder', () => ({
  createVerifierCaptureRecorder: vi.fn().mockResolvedValue(vi.fn()),
}));
vi.mock('@/lib/experience/private-capture-service', () => ({
  createPrivateExperienceCapture: () => boundary.capture,
}));

const client = {
  auth: {
    getUser: vi.fn().mockResolvedValue({ data: { user: { id: ownerId } } }),
  },
  rpc: vi.fn().mockResolvedValue({ data: true }),
  from: vi.fn(() => {
    const query = {
      select: () => query,
      eq: () => query,
      maybeSingle: vi.fn().mockResolvedValue({ data: { slug: 'synthetic' } }),
    };
    return query;
  }),
};

const enrollmentId = '7b5bd415-8823-4d4c-91c4-6ff3eb8132b7';
const enrolledMerchant = 'b708a6de-848c-4d0f-b4ff-8623439f88bf';
let port: number;
let service: Awaited<ReturnType<typeof startBuilderPilotVerifier>>;
beforeAll(async () => {
  const reservation = createServer();
  await new Promise<void>((resolve) =>
    reservation.listen(0, '127.0.0.1', resolve)
  );
  const address = reservation.address();
  if (!address || typeof address === 'string') throw Error('Port unavailable');
  port = address.port;
  await new Promise<void>((resolve) => reservation.close(() => resolve()));

  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  try {
    const started = startBuilderPilotVerifier({
      port,
      key,
      databaseUrl:
        'postgresql://baci_experience_verifier_login.synthetic:fixture@aws-synthetic.pooler.supabase.com:5432/postgres',
      databaseCa: rootCertificates[0],
      ownerId,
      merchantId,
      enrollmentId,
      supabase: {
        url: 'https://synthetic.supabase.co',
        anonKey: 'sb_publishable_synthetic',
      },
      runner: {
        endpoint: 'https://runner.example.test/v1/execute',
        toolchainDigest: digest,
        key: Buffer.alloc(32, 8),
      },
      canonicalBase: (slug) => `https://${slug}.mybaci.store`,
      previewOrigin,
      executionOrigin: 'https://execution.runtime.test',
    });
    await vi.advanceTimersByTimeAsync(31000);
    service = await started;
  } finally {
    vi.useRealTimers();
  }
});

afterAll(async () => {
  await service?.close();
});

beforeEach(() => {
  vi.clearAllMocks();
  boundary.getLinkedUser.mockResolvedValue({ actorUserId: ownerId, client });
  boundary.query.mockResolvedValue({ rows: [{ admitted: false }] });
});

const post = (
  ...args: Parameters<typeof postVerifier> extends [number, ...infer Args]
    ? Args
    : never
) => postVerifier(port, ...args);

it('dispatches a signed build with the scoped owner and writes the exact verifier receipt', async () => {
  const input = { ...envelope(), ...build };
  expect(await post('build', input)).toEqual({ status: 204, body: '' });
  expect(boundary.getLinkedUser).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ url: 'https://synthetic.supabase.co' }),
    input.accessToken
  );
  expect(boundary.verify).toHaveBeenCalledExactlyOnceWith(
    {
      merchantId,
      identity: {
        actorUserId: ownerId,
        connectionId,
        grantVersion: 3,
        scopes: new Set(['storefront.read', 'storefront.write']),
        allowedMerchantIds: [merchantId],
        allowCreateStore: false,
      },
      supabase: client,
    },
    { merchantId, ...build },
    expect.any(AbortSignal)
  );
  expect(boundary.query).toHaveBeenCalledExactlyOnceWith(
    expect.stringContaining('INSERT INTO public.experience_evidence'),
    [
      merchantId,
      build.jobId,
      build.attemptNonce,
      build.buildDigest,
      build.receiptDigest,
      build.hostOrigin,
      build.workerBuildDigest,
    ]
  );
  expect((await post('build', input)).status).toBe(409);
  expect(boundary.getLinkedUser).toHaveBeenCalledOnce();
  expect(boundary.verify).toHaveBeenCalledOnce();
  expect(boundary.query).toHaveBeenCalledOnce();
});

it('passes only the signed capture selector and returns the verifier-produced result', async () => {
  const result = {
    evidenceId: 'eb581781-8cca-4ee5-ad4d-a49a45408363',
    buildId,
    buildDigest: digest,
    previewUrl: `${previewOrigin}/builder/experience/preview`,
  };
  boundary.capture.mockResolvedValue(result);

  const response = await post('capture', { ...envelope(), ...capture });
  expect(response.status).toBe(200);
  expect(JSON.parse(response.body)).toEqual(result);
  expect(boundary.capture).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      merchantId,
      actorUserId: ownerId,
      supabase: client,
    }),
    capture
  );
  expect(client.rpc).toHaveBeenCalledExactlyOnceWith(
    'experience_require_owner',
    {
      p_merchant: merchantId,
      p_connection: connectionId,
      p_version: 3,
    }
  );
  expect(boundary.verify).not.toHaveBeenCalled();
});

it('returns an empty retryable busy response only after signed owner admission', async () => {
  boundary.verify.mockRejectedValueOnce(Error('RUNNER_BUSY'));
  expect(await post('build', { ...envelope(), ...build })).toEqual({
    status: 429,
    body: '',
  });
  expect(boundary.query).not.toHaveBeenCalledWith(
    expect.stringContaining('INSERT INTO public.experience_evidence'),
    expect.anything()
  );
  boundary.capture.mockRejectedValueOnce(Error('RUNNER_BUSY'));
  expect(await post('capture', { ...envelope(), ...capture })).toEqual({
    status: 429,
    body: '',
  });
});

it.each([
  ['another owner', { actorUserId: otherId }, 403],
  ['another merchant', { merchantId: otherId }, 403],
  ['invalid version', { version: 2 }, 400],
  ['invalid nonce', { nonce: 'invalid' }, 400],
] as const)('rejects a signed envelope for %s before upstream work', async (scenario, overrides, status) => {
  expect(
    await post('build', { ...envelope(), ...build, ...overrides })
  ).toEqual({ status, body: '' });
  expect(boundary.getLinkedUser).not.toHaveBeenCalled();
  expect(boundary.verify).not.toHaveBeenCalled();
  expect(boundary.query).toHaveBeenCalledTimes(
    scenario === 'another owner' ? 1 : 0
  );
});

it('returns only an empty 400 for malformed signed JSON and checks signatures before parsing', async () => {
  const malformed = '{"accessToken":"synthetic-credential"';
  expect(await post('build', malformed)).toEqual({ status: 400, body: '' });
  expect(await post('build', malformed, { omitSignature: true })).toEqual({
    status: 401,
    body: '',
  });
  expect(boundary.getLinkedUser).not.toHaveBeenCalled();
  expect(boundary.verify).not.toHaveBeenCalled();
});

it('rejects a valid envelope when the linked token belongs to another owner', async () => {
  boundary.getLinkedUser.mockResolvedValueOnce({
    actorUserId: otherId,
    client,
  });
  expect((await post('build', { ...envelope(), ...build })).status).toBe(403);
  expect(boundary.getLinkedUser).toHaveBeenCalledOnce();
  expect(boundary.verify).not.toHaveBeenCalled();
  expect(boundary.query).not.toHaveBeenCalled();
});

it('rejects an expired or unsigned envelope without looking up the linked user', async () => {
  const input = { ...envelope(), ...build };
  expect(
    (await post('build', { ...input, expiresAt: Date.now() - 1000 })).status
  ).toBe(409);
  expect((await post('build', input, { omitSignature: true })).status).toBe(
    401
  );
  expect(
    (await post('build', input, { host: 'wrong.example.test' })).status
  ).toBe(404);
  expect(boundary.getLinkedUser).not.toHaveBeenCalled();
  expect(boundary.verify).not.toHaveBeenCalled();
  expect(boundary.query).not.toHaveBeenCalled();
});

it('dispatches a verified enrolled actor only for its exact private merchant', async () => {
  const enrolled = { actorUserId: otherId, merchantId: enrolledMerchant };
  boundary.getLinkedUser.mockResolvedValue({ actorUserId: otherId, client });
  boundary.query.mockResolvedValueOnce({ rows: [{ admitted: true }] });
  expect(
    (await post('build', { ...envelope(), ...build, ...enrolled })).status
  ).toBe(204);
  expect(boundary.query).toHaveBeenNthCalledWith(
    1,
    expect.stringContaining('verify_builder_pilot_enrollment'),
    [enrollmentId, otherId, enrolledMerchant]
  );
  expect(boundary.verify).toHaveBeenCalledOnce();
  expect(
    (await post('build', { ...envelope(), ...build, ...enrolled, merchantId }))
      .status
  ).toBe(403);
  expect(boundary.verify).toHaveBeenCalledOnce();
});
