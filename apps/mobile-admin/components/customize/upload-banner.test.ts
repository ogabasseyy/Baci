import { beforeEach, expect, it, vi } from 'vitest';
import { uploadBanner } from './upload-banner';

const { pick, api } = vi.hoisted(() => ({ pick: vi.fn(), api: vi.fn() }));
vi.mock('expo-image-picker', () => ({ launchImageLibraryAsync: pick }));
vi.mock('@/lib/api-client', () => ({ apiClient: api }));
beforeEach(() => {
  vi.resetAllMocks();
  pick.mockResolvedValue({ assets: [{ base64: 'test' }] });
});
it('skips cancellation and oversize input before transport', async () => {
  const notify = vi.fn();
  pick
    .mockResolvedValueOnce({ canceled: true })
    .mockResolvedValueOnce({ assets: [{ base64: 'x'.repeat(2800001) }] });
  for (let i = 0; i < 2; i++)
    expect(
      await uploadBanner('qa', 'template', { current: true }, notify)
    ).toBeUndefined();
  expect(notify).toHaveBeenCalledOnce();
  expect(api).not.toHaveBeenCalled();
});
it('drops a completion after unmount', async () => {
  const active = { current: true };
  api.mockImplementation(() => {
    active.current = false;
    return { assetId: 'asset' };
  });
  expect(await uploadBanner('qa', 'custom', active, vi.fn())).toBeUndefined();
  expect(api).toHaveBeenCalledOnce();
});
it('requires the target-specific upload result', async () => {
  api.mockResolvedValue({ assetId: 'asset' });
  expect(
    await uploadBanner('qa', 'custom', { current: true }, vi.fn())
  ).toEqual({ assetId: 'asset' });
  await expect(
    uploadBanner('qa', 'template', { current: true }, vi.fn())
  ).rejects.toThrow();
});
