// @vitest-environment node

import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';

describe('GET /.well-known/agent-skills/index.json', () => {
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
            'Use when browsing, searching, comparing products, checking availability or delivery estimates, or preparing a guest cart on a Baci-powered storefront via agent-commerce and MCP discovery.',
          url: '/.well-known/agent-skills/baci-storefront/SKILL.md',
          digest: `sha256:${digest}`,
        },
      ],
    });
    expect(body.skills[0].description).toMatch(/^Use when /);
    expect(body.skills[0].description).not.toMatch(/ogabassey/i);
    expect(response.headers.get('cache-control')).toContain('max-age=3600');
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
});
