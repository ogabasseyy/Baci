import { buildCatalogSearchSuggestions } from '@baci/shared/lib';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { GET as getAgentSkillMarkdown } from '@/app/.well-known/agent-skills/baci-storefront/SKILL.md/route';
import { GET as getAgentSkillsIndex } from '@/app/.well-known/agent-skills/index.json/route';
import { GET as getMcpServerCard } from '@/app/.well-known/mcp/server-card.json/route';
import { GET as getOAuthProtectedResource } from '@/app/.well-known/oauth-protected-resource/route';
import { buildGenericStorefrontHomeTitle } from '@/app/(storefront)/[slug]/(home)/page-metadata';
import { buildStorefrontMerchantMetadata } from '@/app/(storefront)/[slug]/build-storefront-merchant-metadata';
import { GET as getAuthMd } from '@/app/auth.md/route';
import { GET as getOpenApi } from '@/app/openapi.json/route';
import { getCartItemConditionBadge } from '@/components/storefront/ogabassey/components/cart-item-condition-badge';
import {
  resolveChatErrorFallback,
  resolveChatGreeting,
} from '@/components/storefront/ogabassey/components/chat/types';
import { resolveStorefrontAgentMerchant } from '@/lib/agentic/resolve-storefront-agent-merchant';
import type { CachedMerchant } from '@/lib/cached-data';
import { buildLlmsText, createLlmsResponse } from '@/lib/llms';
import { buildStorefrontAboutMarkdown } from '@/lib/llms-markdown-storefront';
import {
  resolveExplicitStorefrontSeoTitleSeparator,
  resolveStorefrontChatBrandSettings,
  resolveStorefrontConditionLabelPreset,
  resolveStorefrontSeoTitleSeparator,
} from '@/lib/storefront-brand-settings';
import { buildStorefrontMetadataTitle } from '@/lib/storefront-metadata-title';

vi.mock('@/lib/agentic/resolve-storefront-agent-merchant', async () => {
  const actual = await vi.importActual<
    typeof import('@/lib/agentic/resolve-storefront-agent-merchant')
  >('@/lib/agentic/resolve-storefront-agent-merchant');
  return {
    ...actual,
    resolveStorefrontAgentMerchant: vi.fn(),
  };
});

function createMerchant(
  overrides: Partial<CachedMerchant> = {}
): CachedMerchant {
  return {
    id: 'merchant-1',
    business_name: 'Kano Tech Hub',
    slug: 'kano-tech',
    custom_domain: 'kanotech.example',
    payout_currency: 'NGN',
    country: 'NG',
    is_published: true,
    site_description: 'Phones and laptops in Kano.',
    ...overrides,
  } as CachedMerchant;
}

describe('cross-pillar storefront_brand_settings integration', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('threads seo_title_separator through layout template, homepage fallback, and buildStorefrontMetadataTitle', () => {
    const merchant = createMerchant({
      site_tagline: 'Verified Gadgets',
      storefront_brand_settings: {
        seo_title_separator: '-',
      },
    });

    const layoutMeta = buildStorefrontMerchantMetadata(merchant, merchant.slug);
    expect(layoutMeta.title).toEqual({
      absolute: 'Kano Tech Hub',
      template: '%s - Kano Tech Hub',
    });

    const homeTitle = buildGenericStorefrontHomeTitle({
      businessName: merchant.business_name,
      siteTagline: merchant.site_tagline,
      separator: resolveExplicitStorefrontSeoTitleSeparator(merchant),
    });
    expect(homeTitle).toBe('Kano Tech Hub - Verified Gadgets');

    const { title } = buildStorefrontMetadataTitle({
      title: 'Smartphones',
      separator: resolveStorefrontSeoTitleSeparator(merchant),
      suffix: merchant.business_name,
    });
    expect(title).toBe('Smartphones - Kano Tech Hub');

    const truncated = buildStorefrontMetadataTitle({
      title:
        'Ultra Long Category Page Title With Detailed Specs And Comparison Guide',
      separator: '—',
      suffix: 'Kano Tech Hub',
    });
    expect(truncated.title).toMatch(/— Kano Tech Hub$/);
    expect(truncated.title.length).toBeLessThanOrEqual(60);
  });

  it('threads condition_label_preset into search suggestions and cart condition badges', () => {
    const merchant = createMerchant({
      storefront_brand_settings: {
        condition_label_preset: 'nigerian_electronics',
      },
    });
    const preset = resolveStorefrontConditionLabelPreset(merchant);

    const suggestions = buildCatalogSearchSuggestions(
      'iphone',
      'iphone',
      [{ price: 500_000, condition: 'used' }],
      { currency: 'NGN', conditionPreset: preset }
    );
    expect(suggestions.map((item) => item.label)).toContain(
      'Tested UK Used iphone'
    );

    expect(
      getCartItemConditionBadge({ condition: 'used' }, preset)?.label
    ).toBe('Tested UK Used');
    expect(
      getCartItemConditionBadge(
        { condition: 'used' },
        resolveStorefrontConditionLabelPreset(createMerchant())
      )?.label
    ).toBe('Used');
  });

  it('threads assistant_name, chat_greeting, and chat_fallback_copy into chat resolvers', () => {
    const merchant = createMerchant({
      storefront_brand_settings: {
        assistant_name: 'Sadiq',
        chat_greeting: 'Sannu! Welcome to Kano Tech Hub.',
        chat_fallback_copy: 'Please message our Kano desk on WhatsApp.',
      },
    });
    const chatBrand = resolveStorefrontChatBrandSettings(merchant);

    expect(
      resolveChatGreeting({
        isSanta: false,
        storefrontSlug: merchant.slug,
        ...chatBrand,
      })
    ).toBe('Sannu! Welcome to Kano Tech Hub.');

    expect(
      resolveChatErrorFallback({
        isSanta: false,
        errorFallback: chatBrand.errorFallback,
      })
    ).toBe('Please message our Kano desk on WhatsApp.');
  });

  it('uses llms_summary in llms.txt and returns 404 when allow_agent_discovery is false', async () => {
    const merchant = createMerchant({
      storefront_brand_settings: {
        llms_summary: 'Custom AI summary for Kano Tech Hub.',
        allow_agent_discovery: true,
      },
    });

    const llmsBody = buildLlmsText(
      'kanotech.example',
      'https://kanotech.example',
      false,
      undefined,
      merchant
    );
    expect(llmsBody).toContain('> Custom AI summary for Kano Tech Hub.');
    expect(llmsBody).not.toContain('> Phones and laptops in Kano.');

    vi.mocked(resolveStorefrontAgentMerchant).mockResolvedValue({
      hostname: 'kanotech.example',
      isOgabasseyHost: false,
      isStorefrontHost: true,
      lookupFailed: false,
      merchant: createMerchant({
        storefront_brand_settings: { allow_agent_discovery: false },
      }),
    });

    const disabledResponse = await createLlmsResponse(
      new Request('https://kanotech.example/llms.txt'),
      false
    );
    expect(disabledResponse.status).toBe(404);
    expect(disabledResponse.headers.get('Vary')).toBe('Accept');

    const req = (path: string) =>
      new Request(`https://kanotech.example${path}`);
    expect(
      (await getMcpServerCard(req('/.well-known/mcp/server-card.json'))).status
    ).toBe(404);
    expect(
      (await getAgentSkillsIndex(req('/.well-known/agent-skills/index.json')))
        .status
    ).toBe(404);
    expect(
      (
        await getAgentSkillMarkdown(
          req('/.well-known/agent-skills/baci-storefront/SKILL.md')
        )
      ).status
    ).toBe(404);
    expect((await getAuthMd(req('/auth.md'))).status).toBe(404);
    expect((await getOpenApi(req('/openapi.json'))).status).toBe(404);
    expect(
      (
        await getOAuthProtectedResource(
          req('/.well-known/oauth-protected-resource')
        )
      ).status
    ).toBe(404);

    vi.mocked(resolveStorefrontAgentMerchant).mockResolvedValue({
      hostname: 'ogabassey.com',
      isOgabasseyHost: true,
      isStorefrontHost: true,
      lookupFailed: false,
      merchant: createMerchant({
        business_name: 'Ogabassey',
        slug: 'ogabassey',
        custom_domain: 'ogabassey.com',
        storefront_brand_settings: { allow_agent_discovery: false },
      }),
    });
    expect(
      (
        await getMcpServerCard(
          new Request('https://ogabassey.com/.well-known/mcp/server-card.json')
        )
      ).status
    ).toBe(404);
    expect(
      (await getOpenApi(new Request('https://ogabassey.com/openapi.json')))
        .status
    ).toBe(404);
  });

  it('fails closed with retryable 503 across all agent-discovery routes when storefront merchant resolution fails', async () => {
    vi.mocked(resolveStorefrontAgentMerchant).mockResolvedValue({
      hostname: 'ogabassey.com',
      isOgabasseyHost: true,
      isStorefrontHost: true,
      lookupFailed: true,
      merchant: null,
    });

    const ogaReq = (path: string) =>
      new Request(`https://ogabassey.com${path}`, {
        headers: { host: 'ogabassey.com' },
      });

    for (const response of [
      await createLlmsResponse(ogaReq('/llms.txt'), false),
      await getOpenApi(ogaReq('/openapi.json')),
      await getAuthMd(ogaReq('/auth.md')),
      await getMcpServerCard(ogaReq('/.well-known/mcp/server-card.json')),
      await getAgentSkillsIndex(ogaReq('/.well-known/agent-skills/index.json')),
      await getAgentSkillMarkdown(
        ogaReq('/.well-known/agent-skills/baci-storefront/SKILL.md')
      ),
      await getOAuthProtectedResource(
        ogaReq('/.well-known/oauth-protected-resource')
      ),
    ]) {
      expect(response.status).toBe(503);
      expect(response.headers.get('Cache-Control')).toBe(
        'no-store, max-age=0, must-revalidate'
      );
      expect(response.headers.get('CDN-Cache-Control')).toBe('no-store');
      expect(response.headers.get('Vercel-CDN-Cache-Control')).toBe('no-store');
      expect(response.headers.get('Retry-After')).toBe('60');
      expect(response.headers.get('X-Robots-Tag')).toBe('noarchive');
      expect(response.headers.get('Vary')).toBe('Accept');
    }
  });

  it('blocks unpublished merchants with redacted brand settings and serves 200 discovery routes with no-store', async () => {
    const req = (path: string) =>
      new Request(`https://kanotech.example${path}`, {
        headers: { host: 'kanotech.example' },
      });

    // Unpublished merchants (or merchants missing an explicit `is_published: true`)
    // must fail closed across all discovery routes.
    for (const unpublishedState of [false, undefined] as const) {
      vi.mocked(resolveStorefrontAgentMerchant).mockResolvedValue({
        hostname: 'kanotech.example',
        isOgabasseyHost: false,
        isStorefrontHost: true,
        lookupFailed: false,
        merchant: createMerchant({
          is_published: unpublishedState as unknown as boolean,
          storefront_brand_settings: null,
        }),
      });

      for (const response of [
        await createLlmsResponse(req('/llms.txt'), false),
        await getOpenApi(req('/openapi.json')),
        await getAuthMd(req('/auth.md')),
        await getMcpServerCard(req('/.well-known/mcp/server-card.json')),
        await getAgentSkillsIndex(req('/.well-known/agent-skills/index.json')),
        await getAgentSkillMarkdown(
          req('/.well-known/agent-skills/baci-storefront/SKILL.md')
        ),
        await getOAuthProtectedResource(
          req('/.well-known/oauth-protected-resource')
        ),
      ]) {
        expect(response.status).toBe(404);
        expect(response.headers.get('Cache-Control')).toBe(
          'no-store, max-age=0, must-revalidate'
        );
        expect(response.headers.get('CDN-Cache-Control')).toBe('no-store');
        expect(response.headers.get('Vercel-CDN-Cache-Control')).toBe(
          'no-store'
        );
      }
    }

    // Published, opted-in storefronts must never be publicly CDN-cached so
    // toggling allow_agent_discovery: false takes effect immediately.
    vi.mocked(resolveStorefrontAgentMerchant).mockResolvedValue({
      hostname: 'kanotech.example',
      isOgabasseyHost: false,
      isStorefrontHost: true,
      lookupFailed: false,
      merchant: createMerchant({
        is_published: true,
        storefront_brand_settings: { allow_agent_discovery: true },
      }),
    });

    for (const response of [
      await createLlmsResponse(req('/llms.txt'), false),
      await getAuthMd(req('/auth.md')),
      await getAgentSkillsIndex(req('/.well-known/agent-skills/index.json')),
      await getAgentSkillMarkdown(
        req('/.well-known/agent-skills/baci-storefront/SKILL.md')
      ),
    ]) {
      expect(response.status).toBe(200);
      expect(response.headers.get('Cache-Control')).toContain('no-store');
      expect(response.headers.get('Cache-Control')).not.toContain('public');
      expect(response.headers.get('CDN-Cache-Control')).toBe('no-store');
      expect(response.headers.get('Vercel-CDN-Cache-Control')).toBe('no-store');
    }

    const nonAgenticOAuth = await getOAuthProtectedResource(
      req('/.well-known/oauth-protected-resource')
    );
    expect(nonAgenticOAuth.status).toBe(404);
    expect(nonAgenticOAuth.headers.get('Cache-Control')).toBe(
      'no-store, max-age=0, must-revalidate'
    );
    expect(nonAgenticOAuth.headers.get('CDN-Cache-Control')).toBe('no-store');
    expect(nonAgenticOAuth.headers.get('Vercel-CDN-Cache-Control')).toBe(
      'no-store'
    );

    vi.mocked(resolveStorefrontAgentMerchant).mockResolvedValue({
      hostname: 'ogabassey.com',
      isOgabasseyHost: true,
      isStorefrontHost: true,
      lookupFailed: false,
      merchant: createMerchant({
        slug: 'ogabassey',
        business_name: 'Ogabassey',
        is_published: true,
        storefront_brand_settings: { allow_agent_discovery: true },
      }),
    });
    const agenticOAuth = await getOAuthProtectedResource(
      new Request(
        'https://ogabassey.com/.well-known/oauth-protected-resource',
        {
          headers: { host: 'ogabassey.com' },
        }
      )
    );
    expect(agenticOAuth.status).toBe(200);
    expect(agenticOAuth.headers.get('Cache-Control')).toBe(
      'no-store, max-age=0, must-revalidate'
    );
    expect(agenticOAuth.headers.get('CDN-Cache-Control')).toBe('no-store');
    expect(agenticOAuth.headers.get('Vercel-CDN-Cache-Control')).toBe(
      'no-store'
    );
  });

  it('does not leak Lagos address onto third-party merchants using the Ogabassey template', () => {
    const thirdParty = createMerchant({
      slug: 'london-gadgets',
      business_name: 'London Gadgets',
      template_id: 'ogabassey',
      business_address: undefined,
      about_page: undefined,
      pages: undefined,
    });

    const aboutMd = buildStorefrontAboutMarkdown(
      thirdParty,
      'https://londongadgets.example'
    );
    expect(aboutMd).not.toContain('Lagos, Nigeria');
    expect(aboutMd).not.toContain('Bridging the digital divide');
    expect(aboutMd).not.toContain('flexible swap options');
    expect(aboutMd).not.toContain('## Values');
  });

  it('treats Vercel preview hosts as strictly platform-only across all discovery routes without leaking tenant or Ogabassey branding', async () => {
    vi.mocked(resolveStorefrontAgentMerchant).mockResolvedValue({
      hostname: 'baci-preview.vercel.app',
      isOgabasseyHost: false,
      isStorefrontHost: false,
      lookupFailed: false,
      merchant: null,
    });

    const previewReq = (path: string) =>
      new Request(`https://baci-preview.vercel.app${path}`, {
        headers: {
          host: 'baci-preview.vercel.app',
          'x-merchant-slug': 'ogabassey',
          'x-custom-domain': 'ogabassey.com',
        },
      });

    const mcpRes = await getMcpServerCard(
      previewReq('/.well-known/mcp/server-card.json')
    );
    expect(mcpRes.status).toBe(404);

    const openApiRes = await getOpenApi(previewReq('/openapi.json'));
    expect(openApiRes.status).toBe(200);
    const openApiBody = await openApiRes.text();
    expect(openApiBody).toContain('Baci Platform API');
    expect(openApiBody.toLowerCase()).not.toContain('ogabassey');

    const oauthRes = await getOAuthProtectedResource(
      previewReq('/.well-known/oauth-protected-resource')
    );
    expect(oauthRes.status).toBe(404);

    const llmsRes = await createLlmsResponse(previewReq('/llms.txt'), false);
    expect(llmsRes.status).toBe(200);
    const llmsBody = await llmsRes.text();
    expect(llmsBody).toContain('Baci');
    expect(llmsBody.toLowerCase()).not.toContain('ogabassey');

    const authRes = await getAuthMd(previewReq('/auth.md'));
    expect(authRes.status).toBe(200);
    const authBody = await authRes.text();
    expect(authBody.toLowerCase()).not.toContain('ogabassey');
    expect(authBody).not.toContain('mcp/server-card.json');

    const skillIndexRes = await getAgentSkillsIndex(
      previewReq('/.well-known/agent-skills/index.json')
    );
    expect(skillIndexRes.status).toBe(200);
    expect((await skillIndexRes.text()).toLowerCase()).not.toContain(
      'ogabassey'
    );

    const skillMdRes = await getAgentSkillMarkdown(
      previewReq('/.well-known/agent-skills/baci-storefront/SKILL.md')
    );
    expect(skillMdRes.status).toBe(200);
    expect((await skillMdRes.text()).toLowerCase()).not.toContain('ogabassey');
  });
});
