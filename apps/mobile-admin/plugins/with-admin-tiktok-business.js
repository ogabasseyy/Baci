const withTikTokBusiness = require('@baci/tiktok-business/plugin');

module.exports = (config, options) => {
  // Expo copies plugin options into public OTA metadata. Read the SDK token
  // here so the shared plugin writes it only to the native iOS Info.plist.
  const appSecret = process.env.ADMIN_TIKTOK_APP_SECRET?.trim();
  if (!appSecret) return config;
  return withTikTokBusiness(config, { ios: { ...options, appSecret } });
};
