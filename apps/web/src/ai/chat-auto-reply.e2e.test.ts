import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  searchProducts: vi.fn(),
  tenant: vi.fn(),
  currency: vi.fn(),
  readPdpSnapshot: vi.fn(),
  loadMerchantRates: vi.fn(),
  oxygenAvailable: vi.fn(async () => true),
}));

vi.mock('server-only', () => ({}));
vi.mock('@/ai/chat-catalog-handlers', () => ({
  handleSearchProducts: mocks.searchProducts,
}));
vi.mock('@/lib/agentic/agentic-chat-tenant', () => ({
  resolveAgenticChatTenant: mocks.tenant,
}));
vi.mock('@/lib/chatwoot/merchant-currency', () => ({
  loadChatwootMerchantCurrency: mocks.currency,
}));
vi.mock('@/lib/storefront-pdp-core-snapshot', () => ({
  readStorefrontPdpCoreSnapshot: mocks.readPdpSnapshot,
}));
vi.mock('@/lib/supabase/public', () => ({
  createPublicClient: () => ({}),
}));
vi.mock('@/lib/supabase/anon', () => ({
  createAnonClient: () => ({}),
}));
vi.mock('@/app/api/shipping/quotes/load-public-merchant-rates', () => ({
  loadPublicMerchantRates: mocks.loadMerchantRates,
}));
vi.mock('@/lib/payments/oxygen/chat-availability', () => ({
  isChatOxygenMerchantAvailable: mocks.oxygenAvailable,
}));

import { resetProviderCooldowns } from '@/ai/provider-cooldown';
import { runChatAutoReply } from '@/lib/chatwoot/chat-auto-reply';

const MERCHANT_ID = '11111111-1111-4111-8111-111111111111';
const PRODUCT_1_ID = '22222222-2222-4222-8222-222222222222';
const VARIANT_1_ID = '33333333-3333-4333-8333-333333333333';

const binding = {
  merchantId: MERCHANT_ID,
  accountId: 2,
  inboxId: 20,
  apiAccessToken: 'agent-token',
  botApiAccessToken: 'bot-token',
  apiOrigin: 'https://chat.example.test',
};

describe('Ekaette Chatwoot Responses API end-to-end flow', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetProviderCooldowns();
    vi.stubEnv('OPENAI_API_KEY', 'sk-e2e-test-key');
    vi.stubEnv('EKAETTE_CHATWOOT_CHECKOUT_ENABLED', 'true');
    mocks.tenant.mockResolvedValue({
      merchantId: MERCHANT_ID,
      merchantSlug: 'ogabassey',
      businessName: 'Ogabassey',
      currencyCode: 'NGN',
      priceNegotiationEnabled: false,
    });
    mocks.currency.mockResolvedValue({ currency: 'NGN', country: 'NG' });
    mocks.searchProducts
      .mockResolvedValueOnce({
        products: [
          {
            id: PRODUCT_1_ID,
            name: 'iPhone 13',
            slug: 'iphone-13',
            brand: 'Apple',
            category: 'Smartphones',
            description: 'Apple smartphone',
            price: 385000,
            stock: 4,
            status: 'active',
            image_url: 'https://cdn.example.test/iphone-13.avif',
            has_variants: true,
            has_condition_offers: false,
          },
        ],
        total: 1,
      })
      .mockResolvedValueOnce({
        products: [
          {
            id: '55555555-5555-4555-8555-555555555555',
            name: 'Samsung Galaxy S24',
            slug: 'samsung-galaxy-s24',
            brand: 'Samsung',
            category: 'Smartphones',
            description: 'Samsung flagship',
            price: 690000,
            stock: 2,
            status: 'active',
            image_url: 'https://cdn.example.test/s24.avif',
            has_variants: false,
            has_condition_offers: false,
          },
        ],
        total: 1,
      });
    mocks.readPdpSnapshot.mockResolvedValue({
      status: 'found',
      value: {
        kind: 'product',
        product: {
          id: PRODUCT_1_ID,
          merchant_id: MERCHANT_ID,
          slug: 'iphone-13',
          name: 'iPhone 13',
          price: 385000,
          status: 'active',
          has_variants: true,
          has_condition_offers: false,
          manage_stock: true,
          images: ['https://cdn.example.test/iphone-13.avif'],
          product_variants: [
            {
              id: VARIANT_1_ID,
              product_id: PRODUCT_1_ID,
              attributes: { storage: '128GB', color: 'Blue' },
              condition: 'used',
              price_override: 385000,
              stock_quantity: 2,
              in_stock: true,
            },
          ],
        },
      },
    });
    mocks.loadMerchantRates.mockResolvedValue({
      quotes: [
        {
          id: '66666666-6666-4666-8666-666666666666',
          provider: 'MERCHANT',
          serviceTier: 'Express',
          carrierName: 'GIG Logistics',
          displayName: 'Lagos Same-Day Delivery',
          estimatedDays: 1,
          deliveryRange: 'Same day',
          price: 4500,
          currency: 'NGN',
          pickupIncluded: false,
          insuranceIncluded: false,
          expiresAt: new Date(),
        },
      ],
    });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it('executes multi-step OpenAI Responses tool calls and posts enriched Chatwoot cards and attributes', async () => {
    let openAiStep = 0;
    const openAiBodies: Record<string, unknown>[] = [];
    const postedChatwootBodies: Record<string, unknown>[] = [];

    const fetchMock = vi.fn(async (input: string | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === 'https://api.openai.com/v1/responses') {
        openAiStep += 1;
        const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
        openAiBodies.push(body);
        if (openAiStep === 1) {
          return Response.json({
            id: 'resp_step_1',
            created_at: 1_700_000_000,
            model: 'gpt-6-luna',
            status: 'completed',
            output: [
              {
                type: 'function_call',
                id: 'fc_1',
                call_id: 'call_search',
                name: 'searchCatalog',
                arguments: JSON.stringify({ query: 'Galaxy S24' }),
              },
              {
                type: 'function_call',
                id: 'fc_2',
                call_id: 'call_variants',
                name: 'getProductVariantsAndStock',
                arguments: JSON.stringify({ slug: 'iphone-13' }),
              },
              {
                type: 'function_call',
                id: 'fc_3',
                call_id: 'call_delivery',
                name: 'getDeliveryEstimate',
                arguments: JSON.stringify({ state: 'Lagos' }),
              },
            ],
            usage: { input_tokens: 120, output_tokens: 40 },
          });
        }
        return Response.json({
          id: 'resp_step_2',
          created_at: 1_700_000_001,
          model: 'gpt-6-luna',
          status: 'completed',
          output: [
            {
              type: 'message',
              id: 'msg_final',
              role: 'assistant',
              content: [
                {
                  type: 'output_text',
                  text: JSON.stringify({
                    reply:
                      'Hello! Welcome — here is a quick comparison:\n- iPhone 13 (128GB Blue, Used): ₦385,000\n- Samsung Galaxy S24: ₦690,000\n\nLagos same-day delivery is ₦4,500 via GIG Logistics.',
                    confidence: 0.95,
                    needsHuman: false,
                    intent: 'recommend',
                    productSlugs: ['iphone-13', 'samsung-galaxy-s24'],
                    suggestions: ['compare_products', 'pay_small_small'],
                  }),
                  annotations: [],
                },
              ],
            },
          ],
          usage: { input_tokens: 240, output_tokens: 80 },
        });
      }

      if (url.endsWith('/conversations/7') && init?.method !== 'POST') {
        return Response.json({
          id: 7,
          inbox_id: 20,
          status: 'pending',
          labels: [],
          unread_count: 0,
          created_at: 1_700_000_000,
        });
      }
      if (
        url.includes('/conversations/7/messages') &&
        init?.method !== 'POST'
      ) {
        return Response.json({
          payload: [
            {
              id: 100,
              content:
                'Compare iPhone 13 and Samsung Galaxy S24 and Lagos delivery',
              message_type: 0,
              private: false,
              created_at: 1_700_000_000,
              sender: { type: 'contact', name: 'Ada' },
            },
          ],
        });
      }
      if (
        url.includes('/conversations/7/messages') &&
        init?.method === 'POST'
      ) {
        postedChatwootBodies.push(
          JSON.parse(String(init.body)) as Record<string, unknown>
        );
        return Response.json({ id: 200 });
      }
      if (url.includes('/conversations/7/labels')) {
        return Response.json({ payload: ['handled-by-ai'] });
      }
      return Response.json({});
    });
    vi.stubGlobal('fetch', fetchMock);

    const outcome = await runChatAutoReply(binding, {
      event: 'message_created',
      id: 100,
      message_type: 'incoming',
      private: false,
      content: 'Compare iPhone 13 and Samsung Galaxy S24 and Lagos delivery',
      account: { id: 2 },
      inbox: { id: 20 },
      conversation: { id: 7, status: 'pending', labels: [] },
      sender: { name: 'Ada', type: 'contact' },
    });

    expect(outcome).toBe('replied');
    expect(openAiStep).toBe(2);
    expect(openAiBodies[0]).toMatchObject({
      model: 'gpt-6-luna',
      store: false,
      service_tier: 'default',
      reasoning: { effort: 'none' },
      prompt_cache_key: `ekaette:chatwoot:v1:${MERCHANT_ID}`,
      max_output_tokens: 1000,
    });
    expect(postedChatwootBodies).toHaveLength(2);
    expect(postedChatwootBodies[0]).toMatchObject({
      content: expect.stringContaining('Lagos same-day delivery is ₦4,500'),
      content_attributes: {
        ekaette_follow_ups: {
          for_message_id: 100,
          actions: ['compare_products', 'pay_small_small'],
        },
        ekaette_delivery_quote: expect.objectContaining({
          state: 'Lagos',
          currency: 'NGN',
        }),
      },
    });
    expect(postedChatwootBodies[1]).toMatchObject({
      content_type: 'cards',
      content_attributes: {
        ekaette_comparison_card: expect.objectContaining({
          title: 'Compare options',
          items: [
            expect.objectContaining({
              slug: 'iphone-13',
              variantSummary: 'Used · 128GB',
            }),
            expect.objectContaining({
              slug: 'samsung-galaxy-s24',
            }),
          ],
        }),
        items: [
          expect.objectContaining({
            title: 'iPhone 13',
            description: 'Apple\nFrom ₦385,000\nUsed · 128GB',
          }),
          expect.objectContaining({
            title: 'Samsung Galaxy S24',
            description: 'Samsung\n₦690,000',
          }),
        ],
      },
    });
  });
});
