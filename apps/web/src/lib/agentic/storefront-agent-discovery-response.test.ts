import { describe, expect, it } from 'vitest';
import {
  buildAgentDiscoveryDisabledResponse,
  buildAgentDiscoveryUnavailableResponse,
  buildStorefrontAgentDiscoveryGateResponse,
} from './storefront-agent-discovery-response';

describe('storefront-agent-discovery-response', () => {
  it('builds no-store 404 disabled responses in text, markdown, and json formats', async () => {
    const plain = buildAgentDiscoveryDisabledResponse();
    expect(plain.status).toBe(404);
    expect(plain.headers.get('Content-Type')).toBe('text/plain; charset=utf-8');
    expect(plain.headers.get('Cache-Control')).toContain('no-store');
    expect(plain.headers.get('X-Robots-Tag')).toBe('noindex, noarchive');

    const json = buildAgentDiscoveryDisabledResponse({
      contentType: 'application/json',
    });
    expect(json.status).toBe(404);
    await expect(json.json()).resolves.toEqual({
      error: 'Agent discovery is disabled for this storefront.',
    });

    const md = buildAgentDiscoveryDisabledResponse({
      contentType: 'text/markdown',
    });
    expect(md.status).toBe(404);
    expect(md.headers.get('Content-Type')).toBe('text/markdown; charset=utf-8');
    await expect(md.text()).resolves.toContain('# Agent Discovery Disabled');
  });

  it('builds retryable no-store 503 responses with Retry-After and without noindex', async () => {
    const json = buildAgentDiscoveryUnavailableResponse({
      contentType: 'application/json',
    });
    expect(json.status).toBe(503);
    expect(json.headers.get('Retry-After')).toBe('60');
    expect(json.headers.get('Cache-Control')).toContain('no-store');
    expect(json.headers.get('X-Robots-Tag')).toBe('noarchive');
    await expect(json.json()).resolves.toEqual({
      error: 'Storefront discovery is temporarily unavailable.',
    });
  });

  it('gates storefront hosts cleanly across lookup failures, unpublished stores, opt-out, and allowed stores', () => {
    expect(
      buildStorefrontAgentDiscoveryGateResponse({ isStorefrontHost: false })
    ).toBeNull();
    expect(
      buildStorefrontAgentDiscoveryGateResponse(
        { isStorefrontHost: true, lookupFailed: true },
        { contentType: 'application/json' }
      )?.status
    ).toBe(503);
    expect(
      buildStorefrontAgentDiscoveryGateResponse(
        { isStorefrontHost: true, merchant: { is_published: false } },
        { contentType: 'application/json' }
      )?.status
    ).toBe(404);
    expect(
      buildStorefrontAgentDiscoveryGateResponse(
        {
          isStorefrontHost: true,
          merchant: {
            is_published: true,
            storefront_brand_settings: { allow_agent_discovery: false },
          },
        },
        { contentType: 'application/json' }
      )?.status
    ).toBe(404);
    expect(
      buildStorefrontAgentDiscoveryGateResponse({
        isStorefrontHost: true,
        merchant: {
          is_published: true,
          storefront_brand_settings: { allow_agent_discovery: true },
        },
      })
    ).toBeNull();
  });
});
