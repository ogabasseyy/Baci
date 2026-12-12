// @vitest-environment node
import type { Pool } from 'pg';
import { expect, it, vi } from 'vitest';
import { digestBytes } from '@/lib/experience/manifest-digest';
import type { RecordedPrivateCapture } from '@/lib/experience/private-capture-service';
import { snapshotKeyDigest } from '@/lib/experience/snapshot-key';
import { createVerifierCaptureRecorder } from './capture-recorder';

function fixture() {
  const bytes = Buffer.from('89504e470d0a1a0a', 'hex');
  const key = {
    build: 'a'.repeat(64),
    assets: 'b'.repeat(64),
    catalog: 'synthetic-catalog',
    path: '/',
  };
  const capture: RecordedPrivateCapture = {
    id: '10000000-0000-4000-8000-000000000001',
    merchantId: '20000000-0000-4000-8000-000000000002',
    buildId: '30000000-0000-4000-8000-000000000003',
    buildDigest: key.build,
    keyDigest: snapshotKeyDigest(key),
    evidenceDigest: digestBytes(bytes),
    bytes,
    snapshot: {
      key,
      consumesCatalog: true,
      nodes: [{ tag: 'h1', children: [{ text: 'Synthetic storefront' }] }],
    },
  };
  const principal = {
    login: 'baci_experience_verifier_login',
    role: 'baci_experience_verifier',
    unsafe: false,
    target_unsafe: false,
    target_memberships: false,
    authenticated_member: false,
    verifier_member: true,
    extra_memberships: false,
  };
  const query = vi
    .fn()
    .mockResolvedValueOnce({ rows: [principal] })
    .mockResolvedValue({ rows: [] });
  return { capture, principal, query, pool: { query } as unknown as Pool };
}

it('persists the exact bound snapshot and evidence bytes through the restricted verifier session', async () => {
  const f = fixture();
  const record = await createVerifierCaptureRecorder(f.pool);
  await record(f.capture);
  const { capture } = f;
  expect(f.query).toHaveBeenCalledTimes(2);
  expect(f.query).toHaveBeenNthCalledWith(
    1,
    expect.stringContaining('session_user AS login')
  );
  expect(f.query).toHaveBeenNthCalledWith(
    2,
    expect.stringMatching(/^INSERT INTO public\.experience_snapshots\(/),
    [
      capture.id,
      capture.merchantId,
      capture.buildId,
      capture.buildDigest,
      capture.keyDigest,
      JSON.stringify(capture.snapshot.key),
      capture.snapshot.key.catalog,
      true,
      JSON.stringify(capture.snapshot.nodes),
      capture.evidenceDigest,
      Buffer.from(capture.bytes),
    ]
  );
});

it('refuses to create a recorder on an unsafe verifier session', async () => {
  const f = fixture();
  f.principal.authenticated_member = true;
  await expect(createVerifierCaptureRecorder(f.pool)).rejects.toThrow(
    'UNSAFE_VERIFIER_DATABASE_SESSION'
  );
  expect(f.query).toHaveBeenCalledTimes(1);
});

it.each([
  [
    'wrong build',
    (capture: RecordedPrivateCapture) => {
      capture.buildDigest = 'c'.repeat(64);
    },
  ],
  [
    'wrong snapshot digest',
    (capture: RecordedPrivateCapture) => {
      capture.keyDigest = 'c'.repeat(64);
    },
  ],
  [
    'missing catalog binding',
    (capture: RecordedPrivateCapture) => {
      capture.snapshot.key.catalog = null;
      capture.keyDigest = snapshotKeyDigest(capture.snapshot.key);
    },
  ],
  [
    'changed evidence bytes',
    (capture: RecordedPrivateCapture) => {
      capture.bytes = Uint8Array.of(1);
    },
  ],
  [
    'oversized evidence',
    (capture: RecordedPrivateCapture) => {
      capture.bytes = new Uint8Array(2097153);
      capture.evidenceDigest = digestBytes(capture.bytes);
    },
  ],
])('does not persist a capture with %s', async (_case, mutate) => {
  const f = fixture();
  const record = await createVerifierCaptureRecorder(f.pool);
  mutate(f.capture);
  await expect(record(f.capture)).rejects.toThrow('INVALID_CAPTURE');
  expect(f.query).toHaveBeenCalledTimes(1);
});

it('rejects unsafe semantic links before persistence', async () => {
  const f = fixture();
  const record = await createVerifierCaptureRecorder(f.pool);
  f.capture.snapshot.nodes = [
    { tag: 'a', href: 'https://elsewhere.example.test', children: [] },
  ];
  await expect(record(f.capture)).rejects.toThrow('Unsafe semantic link');
  expect(f.query).toHaveBeenCalledTimes(1);
});

it('surfaces the persistence failure without retrying the insert', async () => {
  const f = fixture();
  const record = await createVerifierCaptureRecorder(f.pool);
  f.query.mockRejectedValueOnce(Error('synthetic write failure'));
  await expect(record(f.capture)).rejects.toThrow('synthetic write failure');
  expect(f.query).toHaveBeenCalledTimes(2);
});
