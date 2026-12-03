// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  clampAggregateDescriptions,
  fitPreviewDocumentBaseline,
  MAX_PREVIEW_DOCUMENT_BYTES,
  sliceCleanUtf16,
} from './worker-preview-document-budget';

describe('worker-preview-document-budget', () => {
  it('slices UTF-16 without splitting surrogate pairs and clamps aggregate descriptions', () => {
    // '🚀' is 2 UTF-16 code units (\uD83D\uDE80)
    expect(sliceCleanUtf16('ab🚀cd', 3)).toBe('ab');
    expect(sliceCleanUtf16('ab🚀cd', 4)).toBe('ab🚀');

    const byId = new Map<string, Record<string, unknown>>(
      Array.from({ length: 80 }, (_, idx) => [
        `p-${idx}`,
        { id: `p-${idx}`, description: 'z'.repeat(20_000) },
      ])
    );
    clampAggregateDescriptions(byId);
    const totalBytes = [...byId.values()].reduce(
      (sum, p) => sum + Buffer.byteLength(String(p.description ?? ''), 'utf8'),
      0
    );
    expect(totalBytes).toBeLessThanOrEqual(786_432);
  });

  it('degrades baseline preview state to fit MAX_PREVIEW_DOCUMENT_BYTES and throws BUILD_FAILED when markup alone exceeds cap', () => {
    const nearCapPrefix = `<div id="root">${'m'.repeat(MAX_PREVIEW_DOCUMENT_BYTES - 30_000)}</div><!--STATE_START-->`;
    const buildDoc = (state: Record<string, unknown>) =>
      `${nearCapPrefix}${JSON.stringify(state)}<!--STATE_END-->`;
    const initialState = {
      products: [{ id: 'p1', extra: 'e'.repeat(60_000) }],
      previewAssets: { hero: 'u'.repeat(40_000) },
    };
    expect(Buffer.byteLength(buildDoc(initialState), 'utf8')).toBeGreaterThan(
      MAX_PREVIEW_DOCUMENT_BYTES
    );
    const fitted = fitPreviewDocumentBaseline(
      buildDoc,
      initialState,
      { revision: '9:1', categories: [{ id: 'c1', name: 'n'.repeat(40_000) }] },
      12
    );
    expect(Buffer.byteLength(fitted, 'utf8')).toBeLessThanOrEqual(
      MAX_PREVIEW_DOCUMENT_BYTES
    );

    expect(() =>
      fitPreviewDocumentBaseline(
        (state) =>
          `${'x'.repeat(MAX_PREVIEW_DOCUMENT_BYTES + 10)}${JSON.stringify(state)}`,
        {},
        undefined,
        0
      )
    ).toThrow('BUILD_FAILED');
  });
});
