import { describe, expect, it } from 'vitest';
import { eventPipelineFrozenRoutes } from '../../src/lib/events/event-pipeline-frozen-authority-sources';
import { analyticsDeliveryAuthorityManifest as manifest } from './analytics-delivery-authority-manifest';

describe('analytics delivery authority manifest', () => {
  it('keeps both independently frozen platform route receipts aligned', () => {
    expect(manifest.platformRouteHash.sha256).toBe(
      eventPipelineFrozenRoutes[manifest.platformRouteHash.path]
    );
  });

  it('records the temporary authority expiry', () => {
    expect(manifest.temporaryAuthorityExpiresAt).toBe(
      '2026-09-30T00:00:00.000Z'
    );
    expect(manifest.queueOnlyDeliveryActivated).toBe(false);
  });

  it('hash-binds the reviewed temporary authority closure', () => {
    expect(manifest.authorityClosureHashes).toEqual({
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
    });
  });

  it('records exactly two trusted route importers and the retired platform helper path', () => {
    expect(manifest.trustedWrapperImporters).toEqual([
      'apps/web/src/app/api/analytics/conversion/route.ts',
      'apps/web/src/app/api/events/route.ts',
    ]);
    expect(manifest.retiredPlatformAuthority).toEqual({
      helper:
        'apps/web/src/app/api/platform/events/platform-event-forwarding.ts',
      route: 'apps/web/src/app/api/platform/events/route.ts',
    });
  });

  it('classifies five caller-scoped roots separately from platform settings', () => {
    expect(Object.keys(manifest.callerScopedRouteHashes)).toHaveLength(5);
    expect(
      manifest.callerScopedRouteHashes[
        'apps/web/src/app/api/analytics/ads/route.ts'
      ]
    ).toBe('5b988e74e349d2eb8178d1da9a06ed1d9105f52342b30279ed2ee399a5e74786');
    expect(manifest.platformRouteHash).toEqual({
      path: 'apps/web/src/app/api/platform/events/route.ts',
      sha256:
        '0e62bed087fd29cb290af99f39dbc8589f9739ff06adde55598045945df7b7b1',
    });
  });

  it('freezes the independently verified context authorities', () => {
    expect(manifest.verifiedContextHelperHashes).toEqual({
      'apps/web/src/app/api/analytics/conversion/conversion-route-merchant-context.ts':
        'fd3686f696b06eb137804956af72c35c11e4578e4580c5e992364d4bda143cef',
      'apps/web/src/app/api/events/resolve-legacy-fanout-context.ts':
        '84abded5972fbab0b42db7e5e4321ea67d89b2ebced97b9d6b46d787bfd84967',
      'apps/web/src/lib/events/analytics-context-client.ts':
        'df1016cfe8017159fea0ccd4f1fa249bcf5ba6a0bc5a8f7fcc08406da52230b8',
      'apps/web/src/lib/events/event-ingress-context.ts':
        'f47e6d124467b7464fbb267c3874f9f5a35ab74b2cad5e3115da67b8df5211ea',
    });
  });
});
