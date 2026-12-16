import { describe, expect, it } from 'vitest';
import {
  buildImeiCheckPageSchema,
  buildRepairsServiceSchema,
  buildSwapPageSchema,
} from './lifecycle-service-schemas';

describe('lifecycle-service-schemas', () => {
  it('builds Ogabassey Repair Service and FAQPage JSON-LD linked to #online-store', () => {
    const schema = buildRepairsServiceSchema({
      merchantName: 'Ogabassey',
      isOgabassey: true,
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

  it('scopes non-Ogabassey repair services to merchant name and country only', () => {
    const schema = buildRepairsServiceSchema({
      merchantName: 'Accra Tech',
      isOgabassey: false,
      storeBaseUrl: 'https://accratech.gh',
      repairsUrl: 'https://accratech.gh/repairs',
      country: 'GH',
    });

    const graph = schema['@graph'];
    expect(graph[0]).toMatchObject({
      name: 'Accra Tech Device Repair Service',
      areaServed: { '@type': 'Country', name: 'GH' },
    });
  });

  it('builds BreadcrumbList, Service, and FAQPage JSON-LD for /swap', () => {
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
