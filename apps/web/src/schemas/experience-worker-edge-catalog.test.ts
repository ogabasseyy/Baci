import { describe, expect, it } from 'vitest';
import {
  workerCatalogUuidSchema,
  workerEdgeCatalogProductQuerySchema,
  workerEdgeCatalogSearchQuerySchema,
} from './experience-worker-edge-catalog';

describe('experience-worker-edge-catalog schemas', () => {
  it('applies pagination defaults and rejects oversized or control-char query strings', () => {
    const search = workerEdgeCatalogSearchQuerySchema.parse({
      q: 'orbit',
      limit: '999',
    });
    expect(search).toEqual({
      q: 'orbit',
      category: null,
      categoryId: null,
      brand: null,
      condition: null,
      limit: 48,
      page: 1,
    });

    expect(
      workerEdgeCatalogSearchQuerySchema.safeParse({ brand: 'x'.repeat(250) })
        .success
    ).toBe(false);
    expect(
      workerEdgeCatalogProductQuerySchema.safeParse({ sku: 'bad\u0000sku' })
        .success
    ).toBe(false);
    expect(
      workerCatalogUuidSchema.safeParse('11111111-1111-4111-8111-111111111111')
        .success
    ).toBe(true);
  });
});
