// @vitest-environment node
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { buildValidSyntheticWorkerRelease } from './verify-worker-release.test-support';
import {
  stageWfpReleaseAssetsToR2,
  validateDeclaredReleaseAssets,
} from './wfp-release-assets';

describe('wfp-release-assets', () => {
  it('validates declared asset digests/MIME types and rejects non-prefixed bundle paths', async () => {
    const bytes = new Uint8Array([7, 8, 9]);
    const sha = createHash('sha256').update(bytes).digest('hex');
    expect(
      validateDeclaredReleaseAssets(
        [{ assetId: 'hero', bytes, contentType: 'image/png' }],
        { hero: sha }
      )
    ).toHaveLength(1);
    expect(() =>
      validateDeclaredReleaseAssets(
        [{ assetId: 'hero', bytes, contentType: 'text/html' }],
        { hero: sha }
      )
    ).toThrow('WFP_UNSAFE_ASSET_CONTENT_TYPE');

    const badRelease = {
      ...buildValidSyntheticWorkerRelease('bad-path'),
      assets: {
        clientAssetPath: '/wrong/client.js',
        cssAssetPath: '/_baci/assets/styles.000000000000.css',
      },
    };
    await expect(
      stageWfpReleaseAssetsToR2({
        merchantId: '11111111-1111-4111-8111-111111111111',
        environment: 'production',
        verified: badRelease,
        validatedDeclaredAssets: [],
        uploadReleaseAsset: async () => {},
      })
    ).rejects.toThrow('WFP_INVALID_ASSET_ID');
  });
});
