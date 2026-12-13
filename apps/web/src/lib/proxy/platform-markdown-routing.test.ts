import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  isPlatformMarkdownRoutingEligible,
  runPlatformMarkdownRoutingStage,
} from '@/lib/proxy/platform-markdown-routing';

const mockResolveRetiredSlugRedirect = vi.fn();

vi.mock('@/lib/proxy/retired-slug', () => ({
  resolveRetiredSlugRedirect: (...args: unknown[]) =>
    mockResolveRetiredSlugRedirect(...args),
}));

function makePlatformRequest(
  path: string,
  options?: { method?: string; accept?: string }
) {
  const headers: Record<string, string> = {
    host: 'usebaci.com',
    'user-agent': 'TestAgent/1.0',
  };
  if (options?.accept) {
    headers.accept = options.accept;
  }
  return new NextRequest(`https://usebaci.com${path}`, {
    method: options?.method ?? 'GET',
    headers,
  });
}

describe('platform-markdown-routing', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockResolveRetiredSlugRedirect.mockResolvedValue(null);
  });

  it('rewrites uppercase platform markdown paths like /pricing.MD to canonical lowercase mirrors', async () => {
    const request = makePlatformRequest('/pricing.MD');

    expect(
      isPlatformMarkdownRoutingEligible('/pricing.MD', 'usebaci.com', request)
    ).toBe(true);

    const response = await runPlatformMarkdownRoutingStage(
      request,
      '/pricing.MD',
      'usebaci.com',
      'TestAgent/1.0'
    );

    expect(response?.status).toBe(200);
    expect(response?.headers.get('x-middleware-rewrite')).toBe(
      'https://usebaci.com/pricing.md'
    );
    expect(response?.headers.get('vary')).toContain('Accept');
  });

  it('rewrites mixed-case storefront explicit .MD paths and returns markdown 404 for platform-root .MD paths', async () => {
    const storefrontReq = makePlatformRequest('/ogabassey/about.MD');
    const storefrontRes = await runPlatformMarkdownRoutingStage(
      storefrontReq,
      '/ogabassey/about.MD',
      'usebaci.com',
      'TestAgent/1.0'
    );
    expect(storefrontRes?.status).toBe(200);
    expect(storefrontRes?.headers.get('x-middleware-rewrite')).toBe(
      'https://usebaci.com/api/llm/ogabassey/about'
    );

    const platformRootReq = makePlatformRequest('/blog/best-phones.MD');
    const platformRootRes = await runPlatformMarkdownRoutingStage(
      platformRootReq,
      '/blog/best-phones.MD',
      'usebaci.com',
      'TestAgent/1.0'
    );
    expect(platformRootRes?.status).toBe(404);
    expect(platformRootRes?.headers.get('content-type')).toContain(
      'text/markdown'
    );
    expect(platformRootRes?.headers.get('cache-control')).toBe('no-store');
  });

  it('does not rewrite non-GET/HEAD requests on explicit .md URLs', async () => {
    for (const method of ['POST', 'PUT', 'DELETE']) {
      const request = makePlatformRequest('/ogabassey/about.md', { method });
      expect(
        isPlatformMarkdownRoutingEligible(
          '/ogabassey/about.md',
          'usebaci.com',
          request
        )
      ).toBe(false);

      const response = await runPlatformMarkdownRoutingStage(
        request,
        '/ogabassey/about.md',
        'usebaci.com',
        'TestAgent/1.0'
      );
      expect(response).toBeNull();
    }
  });

  it('negotiates platform and storefront markdown mirrors on Accept: text/markdown', async () => {
    const pricingReq = makePlatformRequest('/pricing', {
      accept: 'text/markdown',
    });
    const pricingRes = await runPlatformMarkdownRoutingStage(
      pricingReq,
      '/pricing',
      'usebaci.com',
      'TestAgent/1.0'
    );
    expect(pricingRes?.headers.get('x-middleware-rewrite')).toBe(
      'https://usebaci.com/pricing.md'
    );

    const storefrontReq = makePlatformRequest('/ogabassey/phones', {
      accept: 'text/markdown',
    });
    const storefrontRes = await runPlatformMarkdownRoutingStage(
      storefrontReq,
      '/ogabassey/phones',
      'usebaci.com',
      'TestAgent/1.0'
    );
    expect(storefrontRes?.headers.get('x-middleware-rewrite')).toBe(
      'https://usebaci.com/api/llm/ogabassey/phones'
    );
  });

  it('never rewrites MAIN_APP_ROUTES such as /dashboard or /staff to /api/llm on explicit .md or negotiated markdown', async () => {
    for (const appPath of ['/dashboard', '/staff']) {
      const explicitRes = await runPlatformMarkdownRoutingStage(
        makePlatformRequest(`${appPath}.md`),
        `${appPath}.md`,
        'usebaci.com',
        'TestAgent/1.0'
      );
      expect(explicitRes?.status).toBe(404);
      expect(explicitRes?.headers.get('x-middleware-rewrite')).toBeNull();
      expect(mockResolveRetiredSlugRedirect).not.toHaveBeenCalled();

      const negotiatedRes = await runPlatformMarkdownRoutingStage(
        makePlatformRequest(appPath, { accept: 'text/markdown' }),
        appPath,
        'usebaci.com',
        'TestAgent/1.0'
      );
      expect(negotiatedRes).toBeNull();
      expect(mockResolveRetiredSlugRedirect).not.toHaveBeenCalled();
    }
  });

  it('lowercases known static segments for mixed-case explicit .MD and negotiated markdown requests', async () => {
    const explicitMixed = await runPlatformMarkdownRoutingStage(
      makePlatformRequest('/Ogabassey/About.MD'),
      '/Ogabassey/About.MD',
      'usebaci.com',
      'TestAgent/1.0'
    );
    expect(explicitMixed?.headers.get('x-middleware-rewrite')).toBe(
      'https://usebaci.com/api/llm/ogabassey/about'
    );

    const negotiatedMixed = await runPlatformMarkdownRoutingStage(
      makePlatformRequest('/Ogabassey/About', { accept: 'text/markdown' }),
      '/Ogabassey/About',
      'usebaci.com',
      'TestAgent/1.0'
    );
    expect(negotiatedMixed?.headers.get('x-middleware-rewrite')).toBe(
      'https://usebaci.com/api/llm/ogabassey/about'
    );
  });

  it('marks lowercase and mixed-case platform .md mirrors and strips spoofed markers on negotiated canonical URLs', async () => {
    const lowercaseMirror = await runPlatformMarkdownRoutingStage(
      makePlatformRequest('/features.md'),
      '/features.md',
      'usebaci.com',
      'TestAgent/1.0'
    );
    expect(
      lowercaseMirror?.headers.get(
        'x-middleware-request-x-baci-markdown-mirror'
      )
    ).toBe('explicit');

    const uppercaseMirror = await runPlatformMarkdownRoutingStage(
      makePlatformRequest('/FEATURES.MD'),
      '/FEATURES.MD',
      'usebaci.com',
      'TestAgent/1.0'
    );
    expect(
      uppercaseMirror?.headers.get(
        'x-middleware-request-x-baci-markdown-mirror'
      )
    ).toBe('explicit');

    const spoofedNegotiated = new NextRequest('https://usebaci.com/features', {
      headers: {
        host: 'usebaci.com',
        'user-agent': 'TestAgent/1.0',
        accept: 'text/markdown',
        'x-baci-markdown-mirror': 'explicit',
      },
    });
    const negotiatedRes = await runPlatformMarkdownRoutingStage(
      spoofedNegotiated,
      '/features',
      'usebaci.com',
      'TestAgent/1.0'
    );
    expect(negotiatedRes?.headers.get('x-middleware-rewrite')).toBe(
      'https://usebaci.com/features.md'
    );
    expect(
      negotiatedRes?.headers.get('x-middleware-request-x-baci-markdown-mirror')
    ).toBeNull();
  });
});
