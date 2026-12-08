import { describe, expect, it } from 'vitest';
import { buildAgentDiscoveryDisabledResponse } from './agentic/storefront-agent-discovery-response';
import {
  isStorefrontAgentDiscoveryAllowed,
  resolveExplicitStorefrontSeoTitleSeparator,
  resolveStorefrontChatBrandSettings,
  resolveStorefrontConditionLabelPreset,
  resolveStorefrontLlmsSummary,
  resolveStorefrontNegotiationBrandCopy,
  resolveStorefrontSeoTitleSeparator,
  resolveStorefrontZeroResultCopy,
  shouldBlockStorefrontAgentDiscovery,
} from './storefront-brand-settings';

describe('storefront-brand-settings resolver', () => {
  describe('resolveStorefrontConditionLabelPreset', () => {
    it('defaults Ogabassey to nigerian_electronics and other merchants to standard', () => {
      expect(resolveStorefrontConditionLabelPreset({ slug: 'ogabassey' })).toBe(
        'nigerian_electronics'
      );
      expect(resolveStorefrontConditionLabelPreset({ slug: 'acme' })).toBe(
        'standard'
      );
      expect(resolveStorefrontConditionLabelPreset(null)).toBe('standard');
    });

    it('honors explicit merchant overrides in both directions', () => {
      expect(
        resolveStorefrontConditionLabelPreset({
          slug: 'ogabassey',
          storefront_brand_settings: { condition_label_preset: 'standard' },
        })
      ).toBe('standard');
      expect(
        resolveStorefrontConditionLabelPreset({
          slug: 'acme',
          storefront_brand_settings: {
            condition_label_preset: 'nigerian_electronics',
          },
        })
      ).toBe('nigerian_electronics');
    });
  });

  describe('SEO title separator resolution', () => {
    it('defaults to pipe while returning undefined for explicit separator when unset', () => {
      expect(resolveStorefrontSeoTitleSeparator({ slug: 'acme' })).toBe('|');
      expect(
        resolveExplicitStorefrontSeoTitleSeparator({ slug: 'acme' })
      ).toBeUndefined();
    });

    it('returns configured em-dash and hyphen separators', () => {
      const merchant = {
        storefront_brand_settings: { seo_title_separator: '—' as const },
      };
      expect(resolveStorefrontSeoTitleSeparator(merchant)).toBe('—');
      expect(resolveExplicitStorefrontSeoTitleSeparator(merchant)).toBe('—');
    });
  });

  describe('chat, search zero-result, and negotiation copy resolvers', () => {
    it('extracts trimmed chat copy and business name', () => {
      expect(
        resolveStorefrontChatBrandSettings({
          business_name: '  Acme Gadgets  ',
          storefront_brand_settings: {
            assistant_name: '  Amina  ',
            chat_greeting: '  Welcome to Acme!  ',
            chat_fallback_copy: '  Try WhatsApp support.  ',
          },
        })
      ).toEqual({
        assistantName: 'Amina',
        errorFallback: 'Try WhatsApp support.',
        greeting: 'Welcome to Acme!',
        merchantName: 'Acme Gadgets',
      });
    });

    it('extracts zero-result heading and body and drops blank strings', () => {
      expect(
        resolveStorefrontZeroResultCopy({
          business_name: 'Acme Gadgets',
          storefront_brand_settings: {
            zero_result_heading: '  No match for "{query}"  ',
            zero_result_body: '   ',
          },
        })
      ).toEqual({
        body: undefined,
        heading: 'No match for "{query}"',
        merchantName: 'Acme Gadgets',
      });
    });

    it('extracts negotiation processing and non-negotiable overrides', () => {
      expect(
        resolveStorefrontNegotiationBrandCopy({
          storefront_brand_settings: {
            negotiation_processing_copy: 'Checking best store offer',
            negotiation_non_negotiable_copy: 'Fixed catalog price.',
          },
        })
      ).toEqual({
        nonNegotiableMessage: 'Fixed catalog price.',
        processingMessage: 'Checking best store offer',
      });
    });
  });

  describe('AI discovery settings', () => {
    it('requires explicit is_published === true and respects allow_agent_discovery: false', () => {
      expect(isStorefrontAgentDiscoveryAllowed(null)).toBe(false);
      expect(
        isStorefrontAgentDiscoveryAllowed({ storefront_brand_settings: {} })
      ).toBe(false);
      expect(
        isStorefrontAgentDiscoveryAllowed({
          is_published: undefined,
          storefront_brand_settings: { allow_agent_discovery: true },
        })
      ).toBe(false);
      expect(
        isStorefrontAgentDiscoveryAllowed({
          is_published: false,
          storefront_brand_settings: null,
        })
      ).toBe(false);
      expect(
        isStorefrontAgentDiscoveryAllowed({
          is_published: null,
          storefront_brand_settings: null,
        })
      ).toBe(false);
      expect(
        isStorefrontAgentDiscoveryAllowed({
          is_published: true,
          storefront_brand_settings: {},
        })
      ).toBe(true);
      expect(
        isStorefrontAgentDiscoveryAllowed({
          is_published: true,
          storefront_brand_settings: { allow_agent_discovery: false },
        })
      ).toBe(false);
      expect(
        isStorefrontAgentDiscoveryAllowed({
          is_published: true,
          storefront_brand_settings: { allow_agent_discovery: true },
        })
      ).toBe(true);
      // Present-but-invalid non-boolean values fail closed rather than re-enabling discovery.
      for (const malformed of ['false', 'true', 0, 1, null, {}]) {
        expect(
          isStorefrontAgentDiscoveryAllowed({
            is_published: true,
            storefront_brand_settings: {
              allow_agent_discovery: malformed as unknown as boolean,
            },
          })
        ).toBe(false);
      }
    });

    it('returns trimmed llms_summary when configured', () => {
      expect(
        resolveStorefrontLlmsSummary({
          storefront_brand_settings: {
            llms_summary: '  Certified phones & laptops in Lagos.  ',
          },
        })
      ).toBe('Certified phones & laptops in Lagos.');
    });

    it('builds a no-store 404 response with full CDN cache headers and Vary: Accept when disabled', async () => {
      const response = buildAgentDiscoveryDisabledResponse();
      expect(response.status).toBe(404);
      expect(response.headers.get('Cache-Control')).toBe(
        'no-store, max-age=0, must-revalidate'
      );
      expect(response.headers.get('CDN-Cache-Control')).toBe('no-store');
      expect(response.headers.get('Vercel-CDN-Cache-Control')).toBe('no-store');
      expect(response.headers.get('Vary')).toBe('Accept');
      expect(response.headers.get('X-Robots-Tag')).toContain('noindex');
      expect(await response.text()).toContain('Agent discovery is disabled');

      const jsonResponse = buildAgentDiscoveryDisabledResponse({
        contentType: 'application/json',
      });
      expect(jsonResponse.status).toBe(404);
      expect(jsonResponse.headers.get('Content-Type')).toContain(
        'application/json'
      );
      expect(jsonResponse.headers.get('CDN-Cache-Control')).toBe('no-store');
      expect(await jsonResponse.json()).toEqual({
        error: 'Agent discovery is disabled for this storefront.',
      });
    });

    it('fails closed on storefront hosts when lookup fails or tenant is unresolved while allowing platform hosts', () => {
      expect(
        shouldBlockStorefrontAgentDiscovery({
          isStorefrontHost: false,
          lookupFailed: false,
          merchant: null,
        })
      ).toBe(false);
      expect(
        shouldBlockStorefrontAgentDiscovery({
          isStorefrontHost: true,
          lookupFailed: true,
          merchant: null,
        })
      ).toBe(true);
      expect(
        shouldBlockStorefrontAgentDiscovery({
          isStorefrontHost: true,
          lookupFailed: false,
          merchant: null,
        })
      ).toBe(true);
      expect(
        shouldBlockStorefrontAgentDiscovery({
          isStorefrontHost: true,
          lookupFailed: false,
          merchant: {
            is_published: undefined,
            storefront_brand_settings: { allow_agent_discovery: true },
          },
        })
      ).toBe(true);
      expect(
        shouldBlockStorefrontAgentDiscovery({
          isStorefrontHost: true,
          lookupFailed: false,
          merchant: {
            is_published: true,
            storefront_brand_settings: { allow_agent_discovery: false },
          },
        })
      ).toBe(true);
      expect(
        shouldBlockStorefrontAgentDiscovery({
          isStorefrontHost: true,
          lookupFailed: false,
          merchant: {
            is_published: true,
            storefront_brand_settings: { allow_agent_discovery: true },
          },
        })
      ).toBe(false);
    });
  });
});
