import { describe, expect, it } from 'vitest';
import { mcpServerTestSupport } from './server-test-support';

const { getResultRecord, getResultTools, postMcpJsonRpc, startMcpServerWithPostgrest } = mcpServerTestSupport;

describe('MCP policy and widget responses', () => {
  it('opens the storefront from the widget origin instead of server JSON', async () => {
    const server = await startMcpServerWithPostgrest({});
    try {
      const response = await fetch(server.baseUrl, { redirect: 'manual' });
      expect(response.status).toBe(302);
      expect(response.headers.get('location')).toBe('https://ogabassey.com');
    } finally {
      await server.close();
    }
  });

  it('points policy questions to the current public pages without hard-coded promises', async () => {
    const server = await startMcpServerWithPostgrest({});
    try {
      for (const [topic, path] of [
        ['shipping', 'shipping'],
        ['returns', 'returns'],
        ['contact', 'contact'],
      ]) {
        const result = getResultRecord(
          await postMcpJsonRpc(server.baseUrl, {
            id: 10,
            method: 'tools/call',
            params: { name: 'get_store_info', arguments: { topic } },
          })
        );
        expect(JSON.stringify(result)).toContain(`https://ogabassey.com/${path}`);
        expect(JSON.stringify(result)).not.toMatch(/international|pay on delivery|within 24 hours/i);
      }

      const generalResult = getResultRecord(
        await postMcpJsonRpc(server.baseUrl, {
          id: 11,
          method: 'tools/call',
          params: { name: 'get_store_info', arguments: { topic: 'general' } },
        })
      );
      const generalJson = JSON.stringify(generalResult);
      expect(generalJson).toContain('Ogabassey Services Limited');
      expect(generalJson).toContain('https://ogabassey.com/repairs');
      expect(generalJson).toContain('https://ogabassey.com/swap');
      expect(generalJson).toContain('https://ogabassey.com/imei-check');
      expect(generalJson).toContain('https://ogabassey.com/about');
    } finally {
      await server.close();
    }
  });

  it('limits widget images and cart redirects to Ogabassey origins', async () => {
    const server = await startMcpServerWithPostgrest({});
    try {
      const resource = getResultRecord(
        await postMcpJsonRpc(server.baseUrl, {
          id: 0,
          method: 'resources/read',
          params: { uri: 'ui://widget/store-v5.html' },
        })
      );
      expect(resource.contents).toEqual([
        expect.objectContaining({
          uri: 'ui://widget/store-v5.html',
          mimeType: 'text/html;profile=mcp-app',
          _meta: expect.objectContaining({
            ui: expect.objectContaining({
              csp: {
                connectDomains: [],
                resourceDomains: ['https://mcp.ogabassey.com'],
              },
            }),
            'openai/widgetCSP': expect.objectContaining({
              redirect_domains: ['https://ogabassey.com'],
            }),
          }),
        }),
      ]);
      const tools = getResultTools(await postMcpJsonRpc(server.baseUrl, {
        id: 1,
        method: 'tools/list',
        params: {},
      }));
      expect(tools.find((tool) => tool.name === 'render_ogabassey_catalog')?._meta)
        .toMatchObject({ 'openai/outputTemplate': 'ui://widget/store-v5.html' });
    } finally {
      await server.close();
    }
  });

  it('serves the same validated premium widget through the render endpoint', async () => {
    const server = await startMcpServerWithPostgrest({});
    try {
      const resource = getResultRecord(await postMcpJsonRpc(server.baseUrl, {
        id: 91,
        method: 'resources/read',
        params: { uri: 'ui://widget/store-v5.html' },
      }));
      const contents = resource.contents as Array<{ text: string }>;
      expect(contents[0].text).toContain('.mode-fullscreen .products-grid--single');
      expect(contents[0].text).toContain('.products-grid--single .product-card');
      const render = await fetch(`${server.baseUrl}/mcp/render/store`);
      expect(render.status).toBe(200);
      expect(await render.text()).toBe(contents[0].text);
    } finally {
      await server.close();
    }
  });

  it('withholds a numeric delivery quote when the public policy has no rate schedule', async () => {
    const server = await startMcpServerWithPostgrest({});
    try {
      const tools = getResultTools(
        await postMcpJsonRpc(server.baseUrl, {
          id: 1,
          method: 'tools/list',
          params: {},
        })
      );
      const shipping = tools.find((tool) => tool.name === 'get_delivery_fee_info');
      expect(shipping?.description).toContain('live GIG Logistics');
      expect(shipping?.inputSchema.properties).not.toHaveProperty('address');
      expect(shipping?.inputSchema.properties).not.toHaveProperty('estimated_weight');

      const result = getResultRecord(
        await postMcpJsonRpc(server.baseUrl, {
          id: 2,
          method: 'tools/call',
          params: {
            name: 'get_delivery_fee_info',
            arguments: { state: 'Lagos' },
          },
        })
      );
      expect(result.structuredContent).toMatchObject({
        fee: null,
        policy_url: 'https://ogabassey.com/shipping',
        quote_available: false,
        status: 'needs_items',
      });
      expect(JSON.stringify(result)).not.toMatch(/GIGL|Topship|₦[0-9]|same day/i);
    } finally {
      await server.close();
    }
  });

});

it('keeps the submitted-review v4 widget resource available alongside the standard v5 resource', async () => {
  const server = await startMcpServerWithPostgrest({});
  try {
    const read = async (uri: string) => getResultRecord(await postMcpJsonRpc(server.baseUrl, { id: 121, method: 'resources/read', params: { uri } }));
    const current = await read('ui://widget/store-v5.html');
    const legacy = await read('ui://widget/store-v4.html');
    expect(legacy.contents).toEqual([expect.objectContaining({uri: 'ui://widget/store-v4.html', mimeType: 'text/html+skybridge'})]);
    const legacyHtml = (legacy.contents as Array<{text: string}>)[0].text;
    const currentHtml = (current.contents as Array<{text: string}>)[0].text;
    expect(legacyHtml).toContain('data-ogabassey-legacy-widget="true"');
    expect(currentHtml).not.toContain('data-ogabassey-legacy-widget="true"');
    expect(legacyHtml.replace(' data-ogabassey-legacy-widget="true"', '')).toEqual(currentHtml);
  } finally { await server.close(); }
});
