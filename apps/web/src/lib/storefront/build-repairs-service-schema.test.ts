import { describe, expect, it } from 'vitest';
import { buildRepairsServiceSchema } from './build-repairs-service-schema';

describe('buildRepairsServiceSchema', () => {
  it('builds Ogabassey Repair Service and FAQPage JSON-LD when visible FAQ is rendered', () => {
    const schema = buildRepairsServiceSchema({
      merchantName: 'Ogabassey',
      isOgabassey: true,
      includeFaq: true,
      storeBaseUrl: 'https://ogabassey.com/',
      repairsUrl: 'https://ogabassey.com/repairs/',
      country: 'NG',
    });

    const graph = schema['@graph'];
    expect(graph).toHaveLength(2);
    expect(graph[0]).toMatchObject({
      '@type': 'Service',
      '@id': 'https://ogabassey.com/repairs#repair-service',
      name: 'Ogabassey Repair Service',
      serviceType: 'Consumer Electronics Repair',
      provider: {
        '@type': 'Organization',
        '@id': 'https://ogabassey.com/#online-store',
        name: 'Ogabassey',
      },
      areaServed: [
        { '@type': 'City', name: 'Lagos' },
        { '@type': 'Country', name: 'NG' },
      ],
    });
    expect(graph[1]).toMatchObject({
      '@type': 'FAQPage',
      '@id': 'https://ogabassey.com/repairs#faq',
    });
  });

  it('omits FAQPage when visible FAQ content is not rendered on generic repair storefronts', () => {
    const schema = buildRepairsServiceSchema({
      merchantName: 'Accra Tech',
      isOgabassey: false,
      includeFaq: false,
      storeBaseUrl: 'https://accratech.gh',
      repairsUrl: 'https://accratech.gh/repairs',
      country: 'GH',
    });

    const graph = schema['@graph'];
    expect(graph).toHaveLength(1);
    expect(graph[0]).toMatchObject({
      '@type': 'Service',
      name: 'Accra Tech Device Repair Service',
      areaServed: { '@type': 'Country', name: 'GH' },
    });
  });
});
