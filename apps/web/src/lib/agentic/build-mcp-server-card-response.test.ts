import { beforeEach, describe, expect, it, vi } from 'vitest';
import { resolveStorefrontAgentMerchant } from '@/lib/agentic/resolve-storefront-agent-merchant';
import { createMcpServerCardResponse } from './build-mcp-server-card-response';

vi.mock('@/lib/agentic/resolve-storefront-agent-merchant', () => ({
  resolveStorefrontAgentMerchant: vi.fn(),
}));

describe('createMcpServerCardResponse', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('serves the Ogabassey MCP server card with no-store headers on published ogabassey.com', async () => {
    vi.mocked(resolveStorefrontAgentMerchant).mockResolvedValue({
      hostname: 'ogabassey.com',
      isOgabasseyHost: true,
      isStorefrontHost: true,
      lookupFailed: false,
      merchant: {
        id: 'm-1',
        slug: 'ogabassey',
        business_name: 'Ogabassey',
        is_published: true,
      } as never,
    });

    const response = await createMcpServerCardResponse(
      new Request('https://ogabassey.com/.well-known/mcp/server-card.json', {
        headers: { host: 'ogabassey.com' },
      })
    );
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe(
      'no-store, max-age=0, must-revalidate'
    );
    expect(response.headers.get('cdn-cache-control')).toBe('no-store');
    expect(response.headers.get('vercel-cdn-cache-control')).toBe('no-store');
    expect(body.name).toBe('com.ogabassey/store');
    expect(body.serverInfo.name).toBe('ogabassey-store');
    expect(body.url).toBe('https://mcp.ogabassey.com/mcp');
    expect(body.remotes).toEqual([
      {
        type: 'streamable-http',
        url: 'https://mcp.ogabassey.com/mcp',
      },
    ]);
    expect(body.icon).toBeUndefined();
    expect(body.icons).toBeUndefined();
  });

  it('includes branded HTTPS icon and SEP-2127 icons from merchant assets while ignoring non-HTTPS URLs', async () => {
    vi.mocked(resolveStorefrontAgentMerchant).mockResolvedValue({
      hostname: 'ogabassey.com',
      isOgabasseyHost: true,
      isStorefrontHost: true,
      lookupFailed: false,
      merchant: {
        id: 'm-1',
        slug: 'ogabassey',
        business_name: 'Ogabassey',
        is_published: true,
        favicon_apple_touch_url:
          'https://cdn.ogabassey.com/favicon/apple-touch-icon.png',
        logo_url: 'https://cdn.ogabassey.com/uploads/logo.png',
        favicon_png_32_url: 'http://insecure.example.com/favicon-32.png',
        favicon_svg_url: 'https://cdn.ogabassey.com/favicon/icon.svg',
      } as never,
    });

    const response = await createMcpServerCardResponse(
      new Request('https://ogabassey.com/.well-known/mcp/server-card.json', {
        headers: { host: 'ogabassey.com' },
      })
    );
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.icon).toBe(
      'https://cdn.ogabassey.com/favicon/apple-touch-icon.png'
    );
    expect(body.icons).toEqual([
      {
        src: 'https://cdn.ogabassey.com/favicon/apple-touch-icon.png',
        mimeType: 'image/png',
        sizes: ['180x180'],
      },
      {
        src: 'https://cdn.ogabassey.com/uploads/logo.png',
        mimeType: 'image/png',
      },
      {
        src: 'https://cdn.ogabassey.com/favicon/icon.svg',
        mimeType: 'image/svg+xml',
        sizes: ['any'],
      },
    ]);
  });

  it('returns 404 when a storefront opts out or is a non-Ogabassey host', async () => {
    vi.mocked(resolveStorefrontAgentMerchant).mockResolvedValueOnce({
      hostname: 'ogabassey.com',
      isOgabasseyHost: true,
      isStorefrontHost: true,
      lookupFailed: false,
      merchant: {
        id: 'm-1',
        slug: 'ogabassey',
        is_published: true,
        storefront_brand_settings: { allow_agent_discovery: false },
      } as never,
    });

    const optedOut = await createMcpServerCardResponse(
      new Request('https://ogabassey.com/.well-known/mcp/server-card.json')
    );
    expect(optedOut.status).toBe(404);

    vi.mocked(resolveStorefrontAgentMerchant).mockResolvedValueOnce({
      hostname: 'acme.example',
      isOgabasseyHost: false,
      isStorefrontHost: true,
      lookupFailed: false,
      merchant: {
        id: 'm-2',
        slug: 'acme',
        is_published: true,
      } as never,
    });

    const nonOgabassey = await createMcpServerCardResponse(
      new Request('https://acme.example/.well-known/mcp/server-card.json')
    );
    expect(nonOgabassey.status).toBe(404);
  });

  it('fails closed with a no-store 404 when called without a request', async () => {
    const response = await createMcpServerCardResponse();

    expect(response.status).toBe(404);
    expect(response.headers.get('cache-control')).toBe(
      'no-store, max-age=0, must-revalidate'
    );
    expect(response.headers.get('cdn-cache-control')).toBe('no-store');
    expect(response.headers.get('vercel-cdn-cache-control')).toBe('no-store');
    expect(response.headers.get('x-robots-tag')).toBe('noindex, noarchive');
    expect(resolveStorefrontAgentMerchant).not.toHaveBeenCalled();
  });
});
