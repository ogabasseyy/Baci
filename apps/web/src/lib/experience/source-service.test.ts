import { expect, it, vi } from 'vitest';
import { patchSource } from './source-service';

it('preserves stale candidates and rejects source edits without an exact base/version', async () => {
  const rpc = vi.fn();
  await expect(
    patchSource({ supabase: { rpc } } as never, {
      baseDigest: 'bad',
      expectedVersion: 0,
      files: [],
      idempotencyKey: 'bad',
    })
  ).rejects.toThrow();
  expect(rpc).not.toHaveBeenCalled();
});

it('only adds explicitly requested SDK capabilities to a guarded edit', async () => {
  const { experienceToolInputs } = await import('@/schemas/experience-tools');
  const { experienceSourcePatch } = await import(
    '@/schemas/experience-source-patch'
  );
  const patch = {
    operation: 'patch',
    storefrontId: crypto.randomUUID(),
    baseDigest: 'a'.repeat(64),
    expectedVersion: 1,
    files: [{ path: 'app.tsx', content: 'export default function App(){}' }],
    idempotencyKey: crypto.randomUUID(),
    addCapabilities: ['cart.mutate'],
  };
  const { operation, storefrontId, ...input } =
    experienceToolInputs.edit_experience.parse(patch);
  expect(operation).toBe('patch');
  expect(storefrontId).toBe(patch.storefrontId);
  expect(experienceSourcePatch.parse(input).addCapabilities).toEqual([
    'cart.mutate',
  ]);
  expect(
    experienceToolInputs.edit_experience.safeParse({
      ...patch,
      addCapabilities: ['publish'],
    }).success
  ).toBe(false);
});

it.each([
  { requested: undefined, expected: ['catalog.read'] },
  {
    requested: ['catalog.read', 'cart.mutate'],
    expected: ['catalog.read', 'cart.mutate'],
  },
])('preserves existing capabilities and merges additions once: $expected', async ({
  requested,
  expected,
}) => {
  const authorization = await import('./authorization');
  const upload = await import('./upload-service');
  const files = [
    { path: 'app.tsx', content: 'export default function App(){}' },
  ];
  const manifest = {
    format: 'baci.experience/v2',
    runtime: 'react-browser-sandbox/v1',
    sdkVersion: 'commerce-bridge/v1',
    entry: 'app.tsx',
    files,
    packages: [],
    assets: [],
    routes: [{ view: 'home', path: '/' }],
    capabilities: ['catalog.read'],
  };
  const query = {
    select: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    maybeSingle: async () => ({ data: { manifest } }),
  };
  const owner = {
    merchantId: crypto.randomUUID(),
    supabase: { from: () => query },
  } as never;
  const auth = vi
    .spyOn(authorization, 'requireExperienceOwner')
    .mockResolvedValue(owner);
  const begin = vi
    .spyOn(upload, 'beginUpload')
    .mockRejectedValue(Error('STOP_BEFORE_WRITE'));
  try {
    await expect(
      patchSource(owner, {
        baseDigest: 'a'.repeat(64),
        expectedVersion: 16,
        files,
        idempotencyKey: crypto.randomUUID(),
        addCapabilities: requested,
      })
    ).rejects.toThrow('STOP_BEFORE_WRITE');
    expect(auth).toHaveBeenCalledWith(owner);
    expect(begin).toHaveBeenCalledWith(
      owner,
      expect.objectContaining({
        manifest: expect.objectContaining({
          capabilities: expected,
          routes: manifest.routes,
          entry: 'app.tsx',
        }),
      })
    );
  } finally {
    auth.mockRestore();
    begin.mockRestore();
  }
});
