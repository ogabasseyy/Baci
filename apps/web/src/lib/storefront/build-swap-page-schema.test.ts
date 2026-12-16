import { describe, expect, it } from 'vitest';
import { buildSwapPageSchema } from './build-swap-page-schema';

describe('buildSwapPageSchema', () => {
  it('builds BreadcrumbList, Service, and FAQPage JSON-LD linked to #online-store', () => {
    const schema = buildSwapPageSchema({
      merchantName: 'Ogabassey',
      isOgabassey: true,
      storeBaseUrl: 'https://ogabassey.com',
      swapUrl: 'https://ogabassey.com/swap',
      country: 'NG',
    });

    const graph = schema['@graph'];
    expect(graph.map((node) => node['@type'])).toEqual([
      'BreadcrumbList',
      'Service',
      'FAQPage',
    ]);
    expect(graph[1]).toMatchObject({
      '@id': 'https://ogabassey.com/swap#swap-service',
      name: 'Ogabassey Swap & Trade-In',
      provider: { '@id': 'https://ogabassey.com/#online-store' },
    });
  });
});
