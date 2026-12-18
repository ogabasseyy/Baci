import { describe, expect, it } from 'vitest';
import { assertAllowedAssetUrl } from './css-asset-allowlist';

describe('css-asset-allowlist', () => {
  it('allows fragment refs and declared /assets/* IDs while rejecting undeclared or external URLs', () => {
    const declared = new Set(['a']);
    expect(() =>
      assertAllowedAssetUrl('#clip', 't.css', declared)
    ).not.toThrow();
    expect(() =>
      assertAllowedAssetUrl('/assets/a', 't.css', declared)
    ).not.toThrow();
    expect(() =>
      assertAllowedAssetUrl('/assets/\\61', 't.css', declared)
    ).not.toThrow();
    expect(() =>
      assertAllowedAssetUrl('/assets/a\u00a0', 't.css', declared)
    ).toThrow(/Undeclared asset URL/);
    expect(() =>
      assertAllowedAssetUrl('/assets/missing', 't.css', declared)
    ).toThrow(/Undeclared asset URL/);
    expect(() =>
      assertAllowedAssetUrl('https://evil.example/x.png', 't.css', declared)
    ).toThrow(/Disallowed CSS url/);
  });
});
