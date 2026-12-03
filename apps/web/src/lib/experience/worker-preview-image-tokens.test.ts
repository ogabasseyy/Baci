// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  allocateNonCollidingAssetId,
  parseSrcsetUrls,
  replaceCompleteUrlTokens,
  stripUnretainedImageReferences,
} from './worker-preview-image-tokens';

describe('worker-preview-image-tokens', () => {
  it('allocates non-colliding asset IDs and parses srcset URLs including comma-containing query strings', () => {
    expect(
      allocateNonCollidingAssetId('catalog-img-1', new Set(['catalog-img-1']), {
        'catalog-img-1-2': 'https://preview.baci.test/r/1',
      })
    ).toBe('catalog-img-1-3');

    expect(
      parseSrcsetUrls(
        'https://cdn.example.com/a.webp?w=400,h=300 1x, https://cdn.example.com/b.webp 2x'
      )
    ).toEqual([
      'https://cdn.example.com/a.webp?w=400,h=300',
      'https://cdn.example.com/b.webp',
    ]);
  });

  it('replaces complete raw, HTML-escaped, and JSON-escaped URL tokens without corrupting prefix superstrings and strips unretained references', () => {
    const rewrites = new Map([
      [
        'https://cdn.example.com/img?a=1&b=2',
        'https://preview.baci.test/resource/t/assets/a1',
      ],
    ]);
    const input =
      '<img src="https://cdn.example.com/img?a=1&amp;b=2" data-other="https://cdn.example.com/img?a=1&amp;b=200" />' +
      '<div data-state=\'{"u":"https://cdn.example.com/img?a=1\\u0026b=2"}\'></div>';
    const replaced = replaceCompleteUrlTokens(input, rewrites);
    expect(replaced).toContain(
      'src="https://preview.baci.test/resource/t/assets/a1"'
    );
    expect(replaced).toContain(
      '{"u":"https://preview.baci.test/resource/t/assets/a1"}'
    );
    expect(replaced).toContain(
      'data-other="https://cdn.example.com/img?a=1&amp;b=200"'
    );

    const stripped = stripUnretainedImageReferences(
      '<img src="https://blocked.example/x.png" alt="Orbit" />',
      new Set(['https://blocked.example/x.png'])
    );
    expect(stripped).toBe('<img alt="Orbit" />');
  });
});
