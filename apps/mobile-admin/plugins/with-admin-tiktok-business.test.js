import { afterEach, expect, it, vi } from 'vitest';
import withAdminTikTokBusiness from './with-admin-tiktok-business.js';

const options = { appId: 'fixture-store-id', tiktokAppId: 'fixture-app-id' };

afterEach(() => vi.unstubAllEnvs());

it('sets the SDK token and public IDs in the native iOS Info.plist mod', async () => {
  vi.stubEnv('ADMIN_TIKTOK_APP_SECRET', ' fixture-sdk-token ');
  const config = withAdminTikTokBusiness({}, options);
  const { modResults } = await config.mods.ios.infoPlist({ modResults: {} });

  expect(modResults).toMatchObject({
    BaciTikTokBusinessAppId: options.appId,
    BaciTikTokBusinessTikTokAppId: options.tiktokAppId,
    BaciTikTokBusinessAppSecret: 'fixture-sdk-token',
  });
});

it.each([
  undefined,
  '  ',
])('does not register the iOS mod for an empty SDK token (%s)', (token) => {
  vi.stubEnv('ADMIN_TIKTOK_APP_SECRET', token);
  const config = {};

  expect(withAdminTikTokBusiness(config, options)).toBe(config);
  expect(config).not.toHaveProperty('mods');
});
