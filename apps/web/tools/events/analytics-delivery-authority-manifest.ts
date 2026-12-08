import { eventPipelineAuthorityCutover } from '../../src/lib/events/event-pipeline-authority-cutover';

export const analyticsDeliveryAuthorityManifest = {
  temporaryAuthorityExpiresAt:
    eventPipelineAuthorityCutover.temporaryAuthorityExpiresAt,
  // The queue-only activation PR must flip this marker. The verifier then
  // revokes the temporary authority immediately, even before the fixed date.
  queueOnlyDeliveryActivated:
    eventPipelineAuthorityCutover.queueOnlyDeliveryActivated,
  authorityClosureHashes: {
    'apps/web/src/app/api/analytics/conversion/route.ts':
      'c76deb53d934650a43554fab5604a78b12e962f1d4ff6863048e169c759eac11',
    'apps/web/src/app/api/events/route.ts':
      '413ef8969353810ae48a7d6bf89af14140f52dd42f1f677589c2e78dde8ff5a0',
    'apps/web/src/lib/analytics/fetch-analytics-platform-config.ts':
      '95cc62af2d374bfed4b9b89b5b745e2dbd4c34ada1f3a25cf0c398e3cb376c1e',
    'apps/web/src/lib/analytics/trusted-server-ad-platform-fanout.ts':
      '2f330fb4efcd9cbcbef7a524f43232572082908e4f73e27d72a8cbb8636380b5',
    'apps/web/src/lib/supabase/service.ts':
      'b77e5a0d1024165b8015c3fa015278d8ed39d491bfbe6f74c05b5903cc3dbbb5',
  },
  callerScopedRouteHashes: {
    'apps/web/src/app/api/analytics/ads/route.ts':
      '5b988e74e349d2eb8178d1da9a06ed1d9105f52342b30279ed2ee399a5e74786',
    'apps/web/src/app/api/analytics/facebook-capi/route.ts':
      'd3f90424593ade0d945da79006044a1132779217e1144dc006056d9060f0715c',
    'apps/web/src/app/api/analytics/ga4/route.ts':
      '9e9b8c3edb1636d2f27e9551568d5036778fce6ab54272f1fd3b77cfd0f88c9f',
    'apps/web/src/app/api/analytics/snapchat/route.ts':
      '9c6c1db9696259aef5526a6913610377fd4d9b27c4bdd99d8516240a2b3a0b1c',
    'apps/web/src/app/api/analytics/tiktok/route.ts':
      'f056ef330fc2a65f97e2cef6607c0fa3a1ab48149bd5941632eed38c1cee2283',
  },
  credentialProjections: {
    merchantEntitlement: 'plan_tier, plan_expires_at, premium_features',
    merchantProviderConfig:
      'offline_conversions_enabled, facebook_pixel_id, facebook_capi_token, tiktok_pixel_id, tiktok_access_token, google_analytics_id, ga4_api_secret, snapchat_pixel_id, snapchat_capi_token',
    merchantFeatureProviderConfig:
      'facebook_pixel_id, facebook_capi_token, tiktok_pixel_id, tiktok_access_token, google_analytics_id, ga4_api_secret, snapchat_pixel_id, snapchat_capi_token',
    platformProviderConfig:
      'google_analytics_id, ga4_api_secret, facebook_pixel_id, facebook_capi_token',
  },
  retiredPlatformAuthority: {
    helper: 'apps/web/src/app/api/platform/events/platform-event-forwarding.ts',
    route: 'apps/web/src/app/api/platform/events/route.ts',
  },
  platformRouteHash: {
    path: 'apps/web/src/app/api/platform/events/route.ts',
    sha256: '0e62bed087fd29cb290af99f39dbc8589f9739ff06adde55598045945df7b7b1',
  },
  pureFanoutRoots: [
    'apps/web/src/lib/analytics/send-configured-ad-platforms.ts',
    'apps/web/src/lib/analytics/send-facebook-ad-platform-event.ts',
    'apps/web/src/lib/analytics/send-tiktok-ad-platform-event.ts',
    'apps/web/src/lib/analytics/send-snapchat-ad-platform-event.ts',
  ],
  trustedWrapper:
    'apps/web/src/lib/analytics/trusted-server-ad-platform-fanout.ts',
  trustedWrapperImporters: [
    'apps/web/src/app/api/analytics/conversion/route.ts',
    'apps/web/src/app/api/events/route.ts',
  ],
  verifiedContextHelperHashes: {
    'apps/web/src/app/api/analytics/conversion/conversion-route-merchant-context.ts':
      'fd3686f696b06eb137804956af72c35c11e4578e4580c5e992364d4bda143cef',
    'apps/web/src/app/api/events/resolve-legacy-fanout-context.ts':
      '84abded5972fbab0b42db7e5e4321ea67d89b2ebced97b9d6b46d787bfd84967',
    'apps/web/src/lib/events/analytics-context-client.ts':
      '3b9a0b06179d583485621043cf7671ed49b1d31c987402c19a4e9d7b27de4265',
    'apps/web/src/lib/events/event-ingress-context.ts':
      'f47e6d124467b7464fbb267c3874f9f5a35ab74b2cad5e3115da67b8df5211ea',
  },
  workerRoots: [
    'apps/web/src/scripts/process-domain-events.ts',
    'apps/web/src/scripts/process-event-deliveries.ts',
  ],
} as const;
