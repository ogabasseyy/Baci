import { describe, expect, it } from 'vitest';
import { parseWorkerStorefrontManifest } from '../schemas/worker-manifest';
import { createOgabasseyStorefrontManifest } from './ogabassey-storefront-manifest';

describe('ogabassey-storefront-manifest', () => {
  it('constructs a schema-valid full-code benchmark manifest with pinned packages and declared entry module', () => {
    const manifest = createOgabasseyStorefrontManifest();
    const parsed = parseWorkerStorefrontManifest(manifest);
    expect(parsed.mode).toBe('full-code');
    expect(parsed.merchantSlug).toBe('ogabassey');
    expect(parsed.files.some((f) => f.path === parsed.entry)).toBe(true);
    expect(parsed.routes.map((r) => r.view)).toEqual([
      'home',
      'search',
      'cart',
      'collection',
      'product',
    ]);
  });
});
