// @vitest-environment node

import { createHash } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CachedMerchant } from '@/lib/cached-data';

const mockGetMerchantByIdentifierOrAlias = vi.fn();

vi.mock('@/lib/get-merchant-by-identifier-or-alias', () => ({
  getMerchantByIdentifierOrAlias: (...args: unknown[]) =>
    mockGetMerchantByIdentifierOrAlias(...args),
}));

const ogabasseyMerchant = {
  id: 'merchant-ogabassey',
  business_name: 'Ogabassey',
  slug: 'ogabassey',
  template_id: 'ogabassey',
  custom_domain: 'ogabassey.com',
  is_published: true,
} as CachedMerchant;

const thirdPartyMerchant = {
  id: 'merchant-acme',
  business_name: 'Acme Store',
  slug: 'acme',
  custom_domain: 'merchant.example.com',
  is_published: true,
} as CachedMerchant;

describe('GET /.well-known/agent-skills/index.json', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetMerchantByIdentifierOrAlias.mockImplementation(
      async (identifier: string) => {
        if (identifier === 'ogabassey' || identifier === 'ogabassey.com') {
          return ogabasseyMerchant;
        }
        if (identifier === 'acme' || identifier === 'merchant.example.com') {
          return thirdPartyMerchant;
        }
        return null;
      }
    );
  });

  it('publishes a v0.2.0 agent skills index with a valid skill digest', async () => {
    const [{ GET }, { GET: getSkill }] = await Promise.all([
      import('./route'),
      import('../baci-storefront/SKILL.md/route'),
    ]);
    const request = new Request(
      'https://ogabassey.com/.well-known/agent-skills/index.json',
      {
        headers: { host: 'merchant.example.com' },
      }
    );

    const response = await GET(request);
    const body = await response.json();
    const skillResponse = await getSkill(request);
    const skillBody = await skillResponse.text();
    const digest = createHash('sha256').update(skillBody).digest('hex');

    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('application/json');
    expect(body).toEqual({
      $schema: 'https://schemas.agentskills.io/discovery/0.2.0/schema.json',
      skills: [
        {
          name: 'baci-storefront',
          type: 'skill-md',
          description:
            'Use when browsing, searching, comparing products, checking availability or delivery estimates, or preparing a guest cart on Acme Store via agent-commerce discovery.',
          url: '/.well-known/agent-skills/baci-storefront/SKILL.md',
          digest: `sha256:${digest}`,
        },
      ],
    });
    expect(body.skills[0].description).toMatch(/^Use when /);
    expect(body.skills[0].description).not.toMatch(/ogabassey/i);
    expect(response.headers.get('cache-control')).toBe(
      'no-store, max-age=0, must-revalidate'
    );
    expect(response.headers.get('cdn-cache-control')).toBe('no-store');
    expect(response.headers.get('vercel-cdn-cache-control')).toBe('no-store');
    expect(skillBody).toContain('https://merchant.example.com/llms.txt');
  });

  it('publishes Ogabassey-scoped skill description and matching digest on ogabassey.com', async () => {
    const [{ GET }, { GET: getSkill }] = await Promise.all([
      import('./route'),
      import('../baci-storefront/SKILL.md/route'),
    ]);
    const request = new Request(
      'https://ogabassey.com/.well-known/agent-skills/index.json',
      {
        headers: { host: 'ogabassey.com' },
      }
    );

    const response = await GET(request);
    const body = await response.json();
    const skillResponse = await getSkill(request);
    const skillBody = await skillResponse.text();
    const digest = createHash('sha256').update(skillBody).digest('hex');

    expect(body.skills[0].description).toMatch(/^Use when .*Ogabassey/);
    expect(body.skills[0].digest).toBe(`sha256:${digest}`);
  });

  it('ignores spoofed x-merchant-slug and x-forwarded-host headers on opted-out storefronts', async () => {
    mockGetMerchantByIdentifierOrAlias.mockImplementation(
      async (identifier: string) => {
        if (identifier === 'victim.example') {
          return {
            ...thirdPartyMerchant,
            slug: 'victim',
            custom_domain: 'victim.example',
            storefront_brand_settings: { allow_agent_discovery: false },
          } as CachedMerchant;
        }
        return ogabasseyMerchant;
      }
    );

    const { GET } = await import('./route');
    const response = await GET(
      new Request(
        'https://victim.example/.well-known/agent-skills/index.json',
        {
          headers: {
            host: 'victim.example',
            'x-merchant-slug': 'ogabassey',
            'x-custom-domain': 'ogabassey.com',
            'x-forwarded-host': 'ogabassey.com',
          },
        }
      )
    );

    expect(response.status).toBe(404);
    expect(response.headers.get('content-type')).toContain('application/json');
    expect(response.headers.get('cache-control')).toBe(
      'no-store, max-age=0, must-revalidate'
    );
    expect(response.headers.get('cdn-cache-control')).toBe('no-store');
    expect(response.headers.get('vercel-cdn-cache-control')).toBe('no-store');
    expect(await response.json()).toEqual({
      error: 'Agent discovery is disabled for this storefront.',
    });
    expect(mockGetMerchantByIdentifierOrAlias).toHaveBeenCalledWith(
      'victim.example'
    );
    expect(mockGetMerchantByIdentifierOrAlias).not.toHaveBeenCalledWith(
      'ogabassey'
    );
  });

  it('fails closed with retryable 503 when storefront merchant resolution fails', async () => {
    mockGetMerchantByIdentifierOrAlias.mockRejectedValueOnce(
      new Error('db unreachable')
    );

    const { GET } = await import('./route');
    const response = await GET(
      new Request(
        'https://merchant.example.com/.well-known/agent-skills/index.json',
        {
          headers: { host: 'merchant.example.com' },
        }
      )
    );

    expect(response.status).toBe(503);
    expect(response.headers.get('content-type')).toContain('application/json');
    expect(response.headers.get('cache-control')).toBe(
      'no-store, max-age=0, must-revalidate'
    );
    expect(response.headers.get('cdn-cache-control')).toBe('no-store');
    expect(response.headers.get('vercel-cdn-cache-control')).toBe('no-store');
    expect(response.headers.get('retry-after')).toBe('60');
  });

  it('does not advertise repairs on platform hosts when no merchant is resolved and keeps digest in sync with SKILL.md', async () => {
    const [{ GET }, { GET: getSkill }] = await Promise.all([
      import('./route'),
      import('../baci-storefront/SKILL.md/route'),
    ]);
    const request = new Request(
      'https://usebaci.com/.well-known/agent-skills/index.json',
      { headers: { host: 'usebaci.com' } }
    );

    const response = await GET(request);
    const body = await response.json();
    const skillResponse = await getSkill(request);
    const skillBody = await skillResponse.text();
    const digest = createHash('sha256').update(skillBody).digest('hex');

    expect(response.status).toBe(200);
    expect(body.skills[0].digest).toBe(`sha256:${digest}`);
    expect(skillBody).not.toContain('agent-repairs.jsonl');
  });
});
