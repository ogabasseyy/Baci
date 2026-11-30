import { describe, expect, it } from 'vitest';
import { rewriteCssDeclaredAssetUrls } from './css-asset-rewriter';

describe('css-asset-rewriter', () => {
  it('rewrites declared url(), src(), and image-set() /assets/* tokens while preserving quoted CSS strings', () => {
    const declared = new Set(['a']);
    const rewritten = rewriteCssDeclaredAssetUrls(
      '.hero{content:"url(/assets/a)";background:url("/assets/\\61");border-image:url("/assets/a\u00a0");background-image:image-set(\'/assets/a\' 1x, url(/assets/a) 2x);mask:url(#clip)}',
      '/published/ogabassey/deadbeef',
      declared
    );
    expect(rewritten).toBe(
      '.hero{content:"url(/assets/a)";background:url("/published/ogabassey/deadbeef/assets/a");border-image:url("/assets/a\u00a0");background-image:image-set(\'/published/ogabassey/deadbeef/assets/a\' 1x, url(/published/ogabassey/deadbeef/assets/a) 2x);mask:url(#clip)}'
    );
  });
});
