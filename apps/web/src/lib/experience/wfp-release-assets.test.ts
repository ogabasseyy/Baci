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

    const safeSvg = new TextEncoder().encode(
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><circle cx="5" cy="5" r="4"/></svg>'
    );
    const safeSvgSha = createHash('sha256').update(safeSvg).digest('hex');
    expect(
      validateDeclaredReleaseAssets(
        [
          {
            assetId: 'brand-mark',
            bytes: safeSvg,
            contentType: 'image/svg+xml',
          },
        ],
        { 'brand-mark': safeSvgSha }
      )
    ).toHaveLength(1);

    for (const unsafeMarkup of [
      '<svg xmlns="http://www.w3.org/2000/svg"><script>1</script></svg>',
      '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"></svg>',
      '<svg xmlns="http://www.w3.org/2000/svg"><rect width="10" height="10" onload="alert(1)"/></svg>',
      '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"><rect width="10" height="10" xlink:href="https://evil.example/s.svg"/></svg>',
      '<svg xmlns="http://www.w3.org/2000/svg"><rect width="10" height="10" HREF="#dot"/></svg>',
      '<svg xmlns="http://www.w3.org/2000/svg"><foreignObject></foreignObject></svg>',
      '<svg xmlns="http://www.w3.org/2000/svg"><a href="https://evil.example"><circle cx="5" cy="5" r="4"/></a></svg>',
      '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"><use xlink:href="https://evil.example/s.svg#x"/></svg>',
      '<svg xmlns="http://www.w3.org/2000/svg"><animate attributeName="x" to="10"/></svg>',
      '<svg xmlns="http://www.w3.org/2000/svg"><set attributeName="fill" to="red"/></svg>',
      '<svg xmlns="http://www.w3.org/2000/svg"><image href="https://evil.example/track.png" width="1" height="1"/></svg>',
      '<!DOCTYPE svg [<!ENTITY xxe "boom">]><svg xmlns="http://www.w3.org/2000/svg"><text>&xxe;</text></svg>',
    ]) {
      const unsafeSvg = new TextEncoder().encode(unsafeMarkup);
      const unsafeSha = createHash('sha256').update(unsafeSvg).digest('hex');
      expect(() =>
        validateDeclaredReleaseAssets(
          [
            {
              assetId: 'brand-mark',
              bytes: unsafeSvg,
              contentType: 'image/svg+xml',
            },
          ],
          { 'brand-mark': unsafeSha }
        )
      ).toThrow('WFP_UNSAFE_SVG_ASSET_CONTENT');
    }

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
