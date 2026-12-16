import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChatProductResult } from '@/ai/chat-product-result';
import {
  findNamedEkaetteProduct,
  researchEkaetteProduct,
  researchEkaetteProductSpecs,
} from './ekaette-product-research';

const makeProduct = (
  overrides: Partial<ChatProductResult> = {}
): ChatProductResult => ({
  id: 'prod-1',
  name: 'iPhone 13',
  slug: 'iphone-13',
  brand: 'Apple',
  category: 'Smartphones',
  description: 'Apple smartphone',
  price: 385000,
  stock: 5,
  status: 'active',
  image_url: null,
  ...overrides,
});

describe('findNamedEkaetteProduct', () => {
  it('returns the exact matching product when unambiguous', () => {
    const iphone13 = makeProduct();
    const iphone14 = makeProduct({
      id: 'prod-2',
      name: 'iPhone 14',
      slug: 'iphone-14',
    });
    expect(
      findNamedEkaetteProduct('Does the iPhone 13 support MagSafe?', [
        iphone13,
        iphone14,
      ])
    ).toBe(iphone13);
  });

  it('rejects a base model match when the question specifies a qualifier like Pro', () => {
    const iphone13 = makeProduct();
    expect(
      findNamedEkaetteProduct('Does iPhone 13 Pro support ProMotion?', [
        iphone13,
      ])
    ).toBeUndefined();
  });

  it('returns undefined when multiple catalog products match', () => {
    const first = makeProduct({ id: 'p1', slug: 'iphone-13' });
    const second = makeProduct({
      id: 'p2',
      name: 'iPhone 13 Pro',
      slug: 'iphone-13-pro',
    });
    expect(
      findNamedEkaetteProduct('Compare iPhone 13 and iPhone 13 Pro', [
        first,
        second,
      ])
    ).toBeUndefined();
  });
});

describe('researchEkaetteProduct', () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    vi.stubGlobal('fetch', fetchMock);
    vi.stubEnv('OPENAI_API_KEY', 'sk-test-research-key');
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.resetAllMocks();
  });

  it('returns a grounded reply with a sanitized manufacturer source URL', async () => {
    fetchMock.mockResolvedValueOnce(
      Response.json({
        id: 'resp_research_1',
        created_at: 1_700_000_000,
        model: 'gpt-6-luna',
        status: 'completed',
        output: [
          {
            type: 'web_search_call',
            id: 'ws_1',
            status: 'completed',
            action: { type: 'search', query: 'iPhone 13 MagSafe' },
          },
          {
            type: 'message',
            id: 'msg_1',
            role: 'assistant',
            content: [
              {
                type: 'output_text',
                text: 'iPhone 13 supports MagSafe wireless charging up to 15W.',
                annotations: [
                  {
                    type: 'url_citation',
                    start_index: 0,
                    end_index: 54,
                    title: 'iPhone 13 Tech Specs',
                    url: 'https://support.apple.com/en-us/111872—specs?utm_source=test#top',
                  },
                ],
              },
            ],
          },
        ],
        usage: { input_tokens: 40, output_tokens: 20 },
      })
    );

    const result = await researchEkaetteProduct({
      model: 'gpt-6-luna',
      topic: 'MagSafe support',
      product: makeProduct(),
    });

    expect(result).toEqual({
      reply:
        'iPhone 13 supports MagSafe wireless charging up to 15W.\nSource: https://support.apple.com/en-us/111872%E2%80%94specs',
      confidence: 0.9,
      needsHuman: false,
      intent: 'details',
    });
    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toBe('https://api.openai.com/v1/responses');
    const body = JSON.parse(String(init.body));
    expect(body).toMatchObject({
      model: 'gpt-6-luna',
      store: false,
      max_tool_calls: 1,
      reasoning: { effort: 'none' },
      service_tier: 'default',
      prompt_cache_key: 'ekaette:product-research:v1',
      tools: [
        { type: 'web_search', filters: { allowed_domains: ['apple.com'] } },
      ],
    });

    expect(
      await researchEkaetteProduct({
        model: 'gpt-6-luna',
        topic: 'MagSafe support',
        product: makeProduct({ price: 400000, stock: 0 }),
      })
    ).toEqual(result);
    const offline = {
      model: 'gpt-6-luna',
      topic: 'MagSafe support' as const,
      product: makeProduct(),
      cacheOnly: true,
    };
    expect((await researchEkaetteProductSpecs(offline))?.summary).toContain(
      '15W'
    );
    expect(
      await researchEkaetteProductSpecs({ ...offline, model: 'uncached' })
    ).toBeNull();
    vi.stubEnv('OPENAI_API_KEY', '');
    vi.stubEnv('OPENAI_API_KEY_BACKUP', '');
    const cachedInput = {
      model: 'gpt-6-luna',
      topic: 'MagSafe support' as const,
      product: makeProduct(),
    };
    expect(await researchEkaetteProduct(cachedInput)).toEqual(result);
    expect(
      await researchEkaetteProduct({
        ...cachedInput,
        abortSignal: AbortSignal.abort(),
      })
    ).toBeNull();
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it.each([
    'https://random-blog.example.com/iphone-13',
    'https://www.samsung.com/phone-specs',
  ])('rejects a citation outside the product’s manufacturer: %s', async (source) => {
    fetchMock.mockResolvedValueOnce(
      Response.json({
        id: 'resp_research_2',
        created_at: 1_700_000_000,
        model: 'gpt-6-luna',
        status: 'completed',
        output: [
          { type: 'web_search_call', id: 'ws_2', status: 'completed' },
          {
            type: 'message',
            id: 'msg_2',
            role: 'assistant',
            content: [
              {
                type: 'output_text',
                text: 'Unverified blog claim.',
                annotations: [
                  {
                    type: 'url_citation',
                    start_index: 0,
                    end_index: 22,
                    title: 'Random Blog',
                    url: source,
                  },
                ],
              },
            ],
          },
        ],
        usage: { input_tokens: 40, output_tokens: 20 },
      })
    );

    expect(
      await researchEkaetteProduct({
        model: 'gpt-4.1-mini',
        topic: 'MagSafe support',
        product: makeProduct(),
      })
    ).toBeNull();
  });

  it.each([
    ['Realme', 'realme.com'],
    ['itel', 'itel-life.com'],
    ['POCO', 'po.co'],
    ['Redmi', 'mi.com'],
  ])('searches the official manufacturer site for %s', async (brand, domain) => {
    fetchMock.mockResolvedValueOnce(
      Response.json({ status: 'completed', output: [] })
    );
    await researchEkaetteProduct({
      model: 'gpt-6-luna',
      topic: 'camera specifications',
      product: makeProduct({ brand, name: `${brand} QA example` }),
    });
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(
      JSON.parse(String(fetchMock.mock.calls[0][1].body)).tools[0].filters
        .allowed_domains
    ).toContain(domain);
  });

  it('returns null for malformed responses, missing search call, or provider failure', async () => {
    fetchMock.mockResolvedValueOnce(
      Response.json({ status: 'completed', output: [] })
    );
    expect(
      await researchEkaetteProduct({
        model: 'gpt-4.1-mini',
        topic: 'camera specifications',
        product: makeProduct(),
      })
    ).toBeNull();

    fetchMock.mockResolvedValueOnce(new Response('error', { status: 503 }));
    expect(
      await researchEkaetteProduct({
        model: 'gpt-4.1-mini',
        topic: 'camera specifications',
        product: makeProduct(),
      })
    ).toBeNull();

    fetchMock.mockRejectedValueOnce(new Error('network error'));
    expect(
      await researchEkaetteProduct({
        model: 'gpt-4.1-mini',
        topic: 'camera specifications',
        product: makeProduct(),
      })
    ).toBeNull();
  });

  it('returns null without calling fetch when brand is unsupported or API key is missing', async () => {
    expect(
      await researchEkaetteProduct({
        model: 'gpt-4.1-mini',
        topic: 'key technical specifications',
        product: makeProduct({ brand: 'UnknownBrand' }),
      })
    ).toBeNull();

    vi.stubEnv('OPENAI_API_KEY', '');
    expect(
      await researchEkaetteProduct({
        model: 'gpt-4.1-mini',
        topic: 'key technical specifications',
        product: makeProduct(),
      })
    ).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
it('narrows public research with a fixed technical focus independent of shopper data', async () => {
  const { technicalResearchBrief } = await import('./technical-research-brief');
  expect(technicalResearchBrief('camera specifications', 'motion')).toContain(
    'stabilisation'
  );
  expect(technicalResearchBrief('camera specifications', undefined)).not.toBe(
    technicalResearchBrief('camera specifications', 'motion')
  );
});
