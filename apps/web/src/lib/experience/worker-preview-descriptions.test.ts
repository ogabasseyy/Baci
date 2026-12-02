// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import {
  enrichWorkerPreviewProductDescriptions,
  serializeBoundedPreviewDocument,
} from './worker-preview-descriptions';
import { MAX_PREVIEW_DOCUMENT_BYTES } from './worker-preview-document-budget';

describe('worker-preview-descriptions', () => {
  it('enriches missing product descriptions and marks incomplete when queries fail', async () => {
    const byId = new Map<string, Record<string, unknown>>([
      ['p1', { id: 'p1', name: 'Orbit 1' }],
      ['p2', { id: 'p2', name: 'Orbit 2', description: 'Already set' }],
    ]);
    let incomplete = false;
    const mockDb = {
      from: () => {
        const q = {
          select: () => q,
          eq: () => q,
          in: () => q,
          order: () => q,
          range: async () => ({
            data: [{ id: 'p1', description: '  Enriched description  ' }],
            error: null,
          }),
        };
        return q;
      },
    };
    await enrichWorkerPreviewProductDescriptions({
      merchantId: '11111111-1111-4111-8111-111111111111',
      byId,
      supabase: mockDb,
      onIncomplete: () => {
        incomplete = true;
      },
    });
    expect(incomplete).toBe(false);
    expect(byId.get('p1')?.description).toBe('Enriched description');
    expect(byId.get('p2')?.description).toBe('Already set');

    const byIdFail = new Map<string, Record<string, unknown>>([
      ['p3', { id: 'p3', name: 'Orbit 3' }],
    ]);
    const onIncomplete = vi.fn();
    await enrichWorkerPreviewProductDescriptions({
      merchantId: '11111111-1111-4111-8111-111111111111',
      byId: byIdFail,
      supabase: {
        from: () => ({
          select: () => ({
            eq: () => ({
              in: async () => ({ data: null, error: { message: 'DB_ERR' } }),
            }),
          }),
        }),
      },
      onIncomplete,
    });
    expect(onIncomplete).toHaveBeenCalledOnce();
  });

  it('trims descriptions and slices previewCatalog products to stay within MAX_PREVIEW_DOCUMENT_BYTES', () => {
    const products = Array.from({ length: 40 }, (_, i) => ({
      id: `p-${i}`,
      name: `Orbit ${i}`,
      payload: 'x'.repeat(110_000),
      description: 'd'.repeat(15_000),
    }));
    const doc = serializeBoundedPreviewDocument(
      '<script id="state" type="application/json">',
      '</script>',
      {
        products: [products[0]],
        previewCatalog: {
          revision: '1:1',
          products,
          facets: { brands: [], conditions: [], totalMatches: 40 },
        },
      },
      JSON.stringify
    );
    expect(Buffer.byteLength(doc, 'utf8')).toBeLessThanOrEqual(
      MAX_PREVIEW_DOCUMENT_BYTES
    );
    const json = doc
      .replace('<script id="state" type="application/json">', '')
      .replace('</script>', '');
    const parsed = JSON.parse(json) as {
      previewCatalog: { incomplete?: boolean; products: unknown[] };
    };
    expect(parsed.previewCatalog.incomplete).toBe(true);
    expect(parsed.previewCatalog.products.length).toBeLessThan(40);
  });
});
