import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChatProductResult } from '@/ai/chat-product-result';
import type { ChatSpecHighlight } from '@/schemas/chat-auto-reply';

const mocks = vi.hoisted(() => ({
  researchSpecs: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('@/ai/ekaette-product-research', () => ({
  researchEkaetteProductSpecs: mocks.researchSpecs,
}));

import {
  createManufacturerSpecsTool,
  MAX_SPEC_HIGHLIGHTS,
} from './ekaette-chatwoot-specs-tool';

const execCtx = { toolCallId: 'tc-specs', messages: [] };

const makeProduct = (slug: string, name: string): ChatProductResult => ({
  id: slug,
  name,
  slug,
  brand: 'Apple',
  category: 'Smartphones',
  description: name,
  price: 500000,
  stock: 2,
  status: 'active',
  image_url: null,
  has_variants: false,
  has_condition_offers: false,
});

describe('createManufacturerSpecsTool', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('asks the model to search the catalog first when slugs are not discovered', async () => {
    const specHighlights: ChatSpecHighlight[] = [];
    const specsTool = createManufacturerSpecsTool({
      modelId: 'gpt-6-luna',
      discoveredProducts: new Map(),
      specHighlights,
    });

    const result = await specsTool.execute?.(
      {
        productSlugs: ['unknown-phone'],
        topic: 'MagSafe support',
      },
      execCtx
    );

    expect(result).toEqual({
      specs: [],
      note: 'Search the catalog first so only verified store products are researched.',
    });
    expect(mocks.researchSpecs).not.toHaveBeenCalled();
    expect(specHighlights).toHaveLength(0);
  });

  it('deduplicates verified specs and caps accumulated highlights at MAX_SPEC_HIGHLIGHTS', async () => {
    const specHighlights: ChatSpecHighlight[] = [];
    const discoveredProducts = new Map<string, ChatProductResult>([
      ['iphone-13', makeProduct('iphone-13', 'iPhone 13')],
      ['iphone-14', makeProduct('iphone-14', 'iPhone 14')],
    ]);

    mocks.researchSpecs
      .mockResolvedValueOnce({
        productName: 'iPhone 13',
        productSlug: 'iphone-13',
        topic: 'camera specifications',
        summary: 'Dual 12MP.',
        source: 'https://support.apple.com/iphone-13',
      })
      .mockResolvedValueOnce({
        productName: 'iPhone 14',
        productSlug: 'iphone-14',
        topic: 'camera specifications',
        summary: 'Dual 12MP Photonic Engine.',
        source: 'https://support.apple.com/iphone-14',
      })
      .mockResolvedValueOnce({
        productName: 'iPhone 13',
        productSlug: 'iphone-13',
        topic: 'battery and charging specifications',
        summary: 'Up to 19h video.',
        source: 'https://support.apple.com/iphone-13',
      })
      .mockResolvedValueOnce({
        productName: 'iPhone 14',
        productSlug: 'iphone-14',
        topic: 'battery and charging specifications',
        summary: 'Up to 20h video.',
        source: 'https://support.apple.com/iphone-14',
      });

    const specsTool = createManufacturerSpecsTool({
      modelId: 'gpt-6-luna',
      discoveredProducts,
      specHighlights,
    });

    await specsTool.execute?.(
      {
        productSlugs: ['iphone-13', 'iphone-13', 'iphone-14'],
        topic: 'camera specifications',
      },
      execCtx
    );
    await specsTool.execute?.(
      {
        productSlugs: ['iphone-13', 'iphone-14'],
        topic: 'battery and charging specifications',
      },
      execCtx
    );

    expect(mocks.researchSpecs).toHaveBeenCalledTimes(4);
    expect(specHighlights).toHaveLength(MAX_SPEC_HIGHLIGHTS);
  });

  it('drops null/unverified research responses without failing the tool', async () => {
    const specHighlights: ChatSpecHighlight[] = [];
    const discoveredProducts = new Map<string, ChatProductResult>([
      ['iphone-13', makeProduct('iphone-13', 'iPhone 13')],
    ]);
    mocks.researchSpecs.mockResolvedValueOnce(null);

    const specsTool = createManufacturerSpecsTool({
      modelId: 'gpt-6-luna',
      discoveredProducts,
      specHighlights,
    });

    const result = await specsTool.execute?.(
      {
        productSlugs: ['iphone-13'],
        topic: 'water resistance rating',
      },
      execCtx
    );

    expect(result).toEqual({ specs: [] });
    expect(specHighlights).toHaveLength(0);
  });

  it('forwards the execution abortSignal to researchEkaetteProductSpecs', async () => {
    const controller = new AbortController();
    const specHighlights: ChatSpecHighlight[] = [];
    const discoveredProducts = new Map<string, ChatProductResult>([
      ['iphone-13', makeProduct('iphone-13', 'iPhone 13')],
    ]);
    mocks.researchSpecs.mockResolvedValueOnce(null);

    const specsTool = createManufacturerSpecsTool({
      modelId: 'gpt-6-luna',
      discoveredProducts,
      specHighlights,
    });

    await specsTool.execute?.(
      { productSlugs: ['iphone-13'], topic: 'MagSafe support' },
      { ...execCtx, abortSignal: controller.signal }
    );

    expect(mocks.researchSpecs).toHaveBeenCalledWith(
      expect.objectContaining({
        abortSignal: controller.signal,
      })
    );
  });
});
