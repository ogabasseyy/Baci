import { describe, expect, it } from 'vitest';
import { buildBusinessPageSchema } from './build-business-page-schema';

describe('buildBusinessPageSchema', () => {
  it('builds BreadcrumbList, Corporate Buyback Service, Fleet Repair Service, and FAQPage JSON-LD', () => {
    const schema = buildBusinessPageSchema({
      merchantName: 'Ogabassey',
      isOgabassey: true,
      storeBaseUrl: 'https://ogabassey.com/',
      businessUrl: 'https://ogabassey.com/business/',
      country: 'NG',
    });

    const graph = schema['@graph'];
    expect(graph.map((node) => node['@type'])).toEqual([
      'BreadcrumbList',
      'Service',
      'Service',
      'FAQPage',
    ]);
    expect(graph[1]).toMatchObject({
      '@id': 'https://ogabassey.com/business#corporate-buyback',
      name: 'Ogabassey Corporate Device Buyback & Trade-In',
      provider: { '@id': 'https://ogabassey.com/#online-store' },
      areaServed: [
        { '@type': 'City', name: 'Lagos' },
        { '@type': 'Country', name: 'NG' },
      ],
    });
    expect(graph[2]).toMatchObject({
      '@id': 'https://ogabassey.com/business#fleet-repair',
      name: 'Ogabassey Repair Service — Business Fleet Maintenance',
    });
  });
});
