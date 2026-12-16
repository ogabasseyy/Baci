import { describe, expect, it } from 'vitest';
import { buildImeiCheckPageSchema } from './build-imei-check-page-schema';

describe('buildImeiCheckPageSchema', () => {
  it('builds BreadcrumbList, WebApplication, Service, and FAQPage JSON-LD for /imei-check', () => {
    const schema = buildImeiCheckPageSchema({
      merchantName: 'Ogabassey',
      isOgabassey: true,
      storeBaseUrl: 'https://ogabassey.com',
      imeiCheckUrl: 'https://ogabassey.com/imei-check',
      country: 'NG',
    });

    const graph = schema['@graph'];
    expect(graph.map((node) => node['@type'])).toEqual([
      'BreadcrumbList',
      'WebApplication',
      'Service',
      'FAQPage',
    ]);
    expect(graph[1]).toMatchObject({
      '@id': 'https://ogabassey.com/imei-check#imei-checker',
      applicationCategory: 'UtilitiesApplication',
      provider: { '@id': 'https://ogabassey.com/#online-store' },
    });
  });
});
