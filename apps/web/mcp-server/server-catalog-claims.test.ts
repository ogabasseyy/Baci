import { describe, expect, it } from 'vitest';
import { mcpServerTestSupport } from './server-test-support';

const { getResultRecord, postMcpJsonRpc, startMcpServerWithPostgrest } = mcpServerTestSupport;

describe('MCP catalog claims', () => {
  it('proxies a transformed CDN product image to the widget', async () => {
    const server = await startMcpServerWithPostgrest({});
    try {
      const result = getResultRecord(await postMcpJsonRpc(server.baseUrl, {
        id: 101,
        method: 'tools/call',
        params: { name: 'search_products', arguments: { intent: { alternatives: [{}] }, limit: 10 } },
      }));
      expect(result.structuredContent).toMatchObject({
        products: expect.arrayContaining([
          expect.objectContaining({
            id: 'transformed-image-product',
            image: 'https://mcp.ogabassey.com/images/core-assets/products/phone.avif?v=2',
          }),
        ]),
      });
    } finally {
      await server.close();
    }
  });

  it('normalizes a configured MCP origin with a trailing slash for image URLs', async () => {
    const server = await startMcpServerWithPostgrest({ MCP_PUBLIC_ORIGIN: 'https://mcp.example.test/' });
    try {
      const result = getResultRecord(await postMcpJsonRpc(server.baseUrl, {
        id: 111, method: 'tools/call',
        params: { name: 'search_products', arguments: { intent: { alternatives: [{}] }, limit: 10 } },
      }));
      expect(result.structuredContent).toMatchObject({ products: expect.arrayContaining([
        expect.objectContaining({
          id: 'transformed-image-product',
          image: 'https://mcp.example.test/images/core-assets/products/phone.avif?v=2',
        }),
      ]) });
      expect(JSON.stringify(result)).not.toContain('mcp.example.test//images');
    } finally {
      await server.close();
    }
  });

  it('reports offer stock and a successful empty variant lookup consistently', async () => {
    const server = await startMcpServerWithPostgrest({});
    try {
      const search = getResultRecord(await postMcpJsonRpc(server.baseUrl, {
        id: 102,
        method: 'tools/call',
        params: { name: 'search_products', arguments: { intent: { alternatives: [{}] }, limit: 10 } },
      }));
      expect(search.structuredContent).toMatchObject({
        products: expect.arrayContaining([
          expect.objectContaining({ id: 'condition-offer-product', in_stock: true, price: 80000, condition: 'used' }),
          expect.objectContaining({ id: 'variant-cheaper-than-parent', in_stock: true, price: 90000 }),
        ]),
      });
      expect(JSON.stringify(search.structuredContent)).not.toContain('variant-empty-product');
      expect(search.content).toEqual(expect.arrayContaining([
        expect.objectContaining({ text: expect.stringContaining('Used Offer Phone — ₦80,000') }),
      ]));
      const detail = getResultRecord(await postMcpJsonRpc(server.baseUrl, {
        id: 103,
        method: 'tools/call',
        params: { name: 'get_product', arguments: { product_id: 'condition-offer-product' } },
      }));
      expect(detail.structuredContent).toMatchObject({ products: [{ in_stock: true }] });
    } finally {
      await server.close();
    }
  });

  it('filters and sorts search cards by purchasable option price', async () => {
    const server = await startMcpServerWithPostgrest({});
    try {
      const result = getResultRecord(await postMcpJsonRpc(server.baseUrl, {
        id: 116,
        method: 'tools/call',
        params: { name: 'search_products', arguments: { intent: { alternatives: [{}] },
          max_price: 100000, sort: 'price_asc', limit: 2,
        } },
      }));
      const products = (result.structuredContent as { products: Array<{ id: string; price: number }> }).products;
      expect(products.map(({ id, price }) => ({ id, price }))).toEqual([
        { id: 'condition-offer-product', price: 80000 },
        { id: 'variant-cheaper-than-parent', price: 90000 },
      ]);
      expect(products.map(({ id }) => id)).not.toContain('variant-pricier-than-parent');
    } finally {
      await server.close();
    }
  });

  it('does not invent price trends or warranty terms from catalog prices', async () => {
    const server = await startMcpServerWithPostgrest({});
    try {
      const result = getResultRecord(
        await postMcpJsonRpc(server.baseUrl, {
          id: 12,
          method: 'tools/call',
          params: { name: 'search_products', arguments: { intent: { alternatives: [{}] }, limit: 2 } },
        })
      );
      expect(result.structuredContent).toMatchObject({
        products: expect.arrayContaining([
          expect.objectContaining({ price_status: 'discounted' }),
          expect.objectContaining({ image: 'https://mcp.ogabassey.com/images/core-assets/products/redmi-15-midnight-black.avif' }),
        ]),
      });
      expect(JSON.stringify(result)).not.toMatch(/price_trend|Standard Warranty/);
      expect(JSON.stringify(result)).not.toContain('images.example.test');
    } finally {
      await server.close();
    }
  });

  it('does not label untracked variant quantities as out of stock', async () => {
    const server = await startMcpServerWithPostgrest({});
    try {
      const result = getResultRecord(
        await postMcpJsonRpc(server.baseUrl, {
          id: 11,
          method: 'tools/call',
          params: {
            name: 'get_product_variants',
            arguments: { product_id: 'untracked-variant-product' },
          },
        })
      );
      expect(result.structuredContent).toMatchObject({
        variants: [{ availability: 'in_stock', stock_quantity: null }],
      });
      expect(JSON.stringify(result)).toContain('In Stock');
      expect(JSON.stringify(result)).not.toContain('Out of Stock');
    } finally {
      await server.close();
    }
  });

  it('uses tracked variant quantities when reporting product availability', async () => {
    const server = await startMcpServerWithPostgrest({});
    try {
      const result = getResultRecord(await postMcpJsonRpc(server.baseUrl, {
        id: 21,
        method: 'tools/call',
        params: { name: 'get_product', arguments: { product_id: 'variant-available-product' } },
      }));
      expect(result.structuredContent).toMatchObject({ products: [{ in_stock: true, stock_level: 'Last Units' }] });
      expect(JSON.stringify(result)).toContain('**Availability:** In Stock');
    } finally {
      await server.close();
    }
  });

  it('binds zero condition-offer allocations on untracked products while keeping base product sellable', async () => {
    const server = await startMcpServerWithPostgrest({});
    try {
      for (const name of ['get_product', 'get_product_variants']) {
        const result = getResultRecord(await postMcpJsonRpc(server.baseUrl, {
          id: 22,
          method: 'tools/call',
          params: { name, arguments: { product_id: 'untracked-offer-product' } },
        }));
        expect(result.structuredContent).toMatchObject({
          condition_offers: [{ availability: 'out_of_stock', stock_quantity: 0 }],
        });
        if (name === 'get_product') {
          expect(result.structuredContent).toMatchObject({
            products: [{ in_stock: true, base_in_stock: true, stock_level: 'In Stock' }],
          });
        }
      }
    } finally {
      await server.close();
    }
  });

  it('masks raw variant quantities for untracked products', async () => {
    const server = await startMcpServerWithPostgrest({});
    try {
      const result = getResultRecord(await postMcpJsonRpc(server.baseUrl, {
        id: 90,
        method: 'tools/call',
        params: { name: 'get_product', arguments: { product_id: 'untracked-variant-product' } },
      }));
      expect(result.structuredContent).toMatchObject({
        variants: [expect.objectContaining({ stock: null, availability: 'in_stock' })],
      });
    } finally {
      await server.close();
    }
  });

  it('preserves an object-shaped catalog image in product discovery', async () => {
    const server = await startMcpServerWithPostgrest({});
    try {
      const result = getResultRecord(await postMcpJsonRpc(server.baseUrl, {
        id: 23,
        method: 'tools/call',
        params: { name: 'search_products', arguments: { intent: { alternatives: [{}] }, limit: 10 } },
      }));
      expect(result.structuredContent).toMatchObject({ products: expect.arrayContaining([
        expect.objectContaining({
          id: 'object-image-product',
          image: 'https://mcp.ogabassey.com/images/core-assets/products/redmi-15-midnight-black.avif',
        }),
      ]) });
    } finally {
      await server.close();
    }
  });

  it('treats an untracked product as sellable and in stock', async () => {
    const server = await startMcpServerWithPostgrest({});
    try {
      const result = getResultRecord(
        await postMcpJsonRpc(server.baseUrl, {
          id: 13,
          method: 'tools/call',
          params: { name: 'get_product', arguments: { product_id: 'available-product' } },
        })
      );
      expect(result.structuredContent).toMatchObject({
        products: [{ in_stock: true, stock_confidence: 'high', stock_level: 'In Stock' }],
      });
      expect(JSON.stringify(result)).toContain('**Availability:** In Stock');
      expect(JSON.stringify(result)).toContain('https://ogabassey.com/products/test-phone');
      expect(JSON.stringify(result)).not.toContain('Out of Stock');
    } finally {
      await server.close();
    }
  });

  it('links a slugless product detail to its ID route', async () => {
    const server = await startMcpServerWithPostgrest({});
    try {
      const result = getResultRecord(await postMcpJsonRpc(server.baseUrl, {
        id: 125,
        method: 'tools/call',
        params: { name: 'get_product', arguments: { product_id: 'slugless-variant-product' } },
      }));
      expect(JSON.stringify(result)).toContain('https://ogabassey.com/products/slugless-variant-product');
      expect(JSON.stringify(result)).not.toContain('https://ogabassey.com/products/null');
    } finally {
      await server.close();
    }
  });

});
