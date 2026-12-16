import type { ExperienceManifest } from '@baci/shared/experience';
import { expect, it, vi } from 'vitest';
import type { ExperienceContext } from './authorization';
import { captureMobileDraft } from './mobile-capture';

const f = vi.hoisted(() => ({
  bootstrap: vi.fn(),
  assets: vi.fn(),
  verify: vi.fn(),
  capture: vi.fn(),
}));
vi.mock('../../../tools/builder-pilot/runtime/bootstrap', () => ({
  loadOwnerPreviewBootstrap: f.bootstrap,
}));
vi.mock('../../../tools/experience-runner/capture-route', () => ({
  captureExperience: f.capture,
}));
vi.mock('../../../tools/experience-runner/private-build-payload', () => ({
  packPrivateBuild: () => ({}),
}));
vi.mock('./asset-service', () => ({ loadOfflineAssets: f.assets }));
vi.mock('./compiled-candidate', () => ({ verifyCompiledCandidate: f.verify }));
const ctx = {} as ExperienceContext;
const manifest = {
  routes: [{ path: '/', view: 'home' }, { path: '/pages/qa' }],
  assets: [{ assetId: 'qa' }],
} as unknown as ExperienceManifest;
const execute = vi.fn().mockResolvedValue({ output: { client: 'output' } });
const render = (page?: string) =>
  captureMobileDraft(
    ctx,
    manifest,
    execute,
    'https://example.test',
    undefined,
    page
  );
it('selects the requested route and captures only verified output with owner assets', async () => {
  f.assets.mockResolvedValue(['image']);
  f.verify.mockReturnValue('verified');
  f.capture.mockResolvedValue({ evidence: { bytes: Buffer.from('qa') } });
  expect(await render('/pages/qa')).toBe('cWE=');
  expect(f.bootstrap).toHaveBeenCalledWith(ctx, manifest, '/pages/qa');
  expect(f.assets).toHaveBeenCalledWith(ctx, ['qa']);
  expect(f.verify).toHaveBeenCalledWith('output');
  expect(f.capture).toHaveBeenCalledWith(
    expect.objectContaining({
      assets: ['image'],
      bundle: 'verified',
      width: 390,
    }),
    execute
  );
});
it('rejects missing routes, invalid output and failed captures', async () => {
  f.assets.mockResolvedValue([]);
  f.capture.mockClear();
  await expect(render('/missing')).rejects.toThrow('NO_ROUTE');
  f.verify.mockImplementationOnce(() => {
    throw Error('invalid');
  });
  await expect(render()).rejects.toThrow('invalid');
  expect(f.capture).not.toHaveBeenCalled();
  f.capture.mockRejectedValueOnce(Error('capture failed'));
  await expect(render()).rejects.toThrow('capture failed');
});
