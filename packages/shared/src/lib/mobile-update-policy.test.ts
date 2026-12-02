import { describe, expect, it, vi } from 'vitest';
import {
  evaluateMobileUpdatePolicy,
  isSafeStoreUrl,
  type MobileReleasePolicy,
  resolvePolicyMetadata,
} from './mobile-update-policy';

const basePolicy: MobileReleasePolicy = {
  enabled: true,
  latestNativeVersion: null,
  message: null,
  minNativeVersion: null,
  nativeUpdateRecommended: false,
  nativeUpdateRequired: false,
  storeUrl: null,
};

describe('mobile-update-policy', () => {
  it('validates allowed store URL schemes and rejects unsafe ones', () => {
    expect(isSafeStoreUrl('https://apps.apple.com/app/id6472735367')).toBe(
      true
    );
    expect(isSafeStoreUrl('itms-apps://itunes.apple.com/app/id123')).toBe(true);
    expect(isSafeStoreUrl('market://details?id=com.ogabassey.store')).toBe(
      true
    );
    expect(isSafeStoreUrl('http://example.com')).toBe(false);
    expect(isSafeStoreUrl('javascript:alert(1)')).toBe(false);
    expect(isSafeStoreUrl('   ')).toBe(false);
    expect(isSafeStoreUrl(null)).toBe(false);
  });

  it('normalizes policy metadata for native-only vs OTA-enabled checks', () => {
    expect(resolvePolicyMetadata('production', true)).toBe('production');
    expect(resolvePolicyMetadata(null, true)).toBe('');
    expect(resolvePolicyMetadata(null, false)).toBe('native-only');
  });

  it('prioritizes emergency rollBackToEmbedded over nativeUpdateRecommended', async () => {
    const result = await evaluateMobileUpdatePolicy({
      checkForUpdateAsync: vi.fn().mockResolvedValue({
        isAvailable: false,
        isRollBackToEmbedded: true,
      }),
      isOtaEnabled: true,
      otaReadyMessage: 'Update ready.',
      policy: {
        ...basePolicy,
        nativeUpdateRecommended: true,
        storeUrl: 'https://apps.apple.com/app/id6472735367',
      },
    });

    expect(result).toEqual({
      isRollBackToEmbedded: true,
      kind: 'ota-available',
      message: 'Update ready.',
    });
  });

  it('falls back to nativeUpdateRecommended when OTA check throws', async () => {
    const result = await evaluateMobileUpdatePolicy({
      checkForUpdateAsync: vi.fn().mockRejectedValue(new Error('network')),
      isOtaEnabled: true,
      otaReadyMessage: 'Update ready.',
      policy: {
        ...basePolicy,
        nativeUpdateRecommended: true,
        storeUrl: 'https://apps.apple.com/app/id6472735367',
      },
    });

    expect(result).toEqual({
      kind: 'native-recommended',
      message: 'A newer app version is available.',
      storeUrl: 'https://apps.apple.com/app/id6472735367',
    });
  });

  it('invokes onRejectedStoreUrl and fails open when storeUrl is invalid', async () => {
    const onRejectedStoreUrl = vi.fn();

    const result = await evaluateMobileUpdatePolicy({
      checkForUpdateAsync: vi.fn(),
      isOtaEnabled: true,
      onRejectedStoreUrl,
      otaReadyMessage: 'Update ready.',
      policy: {
        ...basePolicy,
        nativeUpdateRequired: true,
        storeUrl: 'javascript:alert(1)',
      },
    });

    expect(result).toEqual({ kind: 'none' });
    expect(onRejectedStoreUrl).toHaveBeenCalledWith(
      'native-required',
      'javascript:alert(1)'
    );
  });
});
