import { describe, expect, it } from 'vitest';
import {
  buildBlogPostSchemaGraph,
  buildBlogPostStructuredData,
} from './blog-post-structured-data';

function collectEntitiesWithId(
  value: unknown,
  targetId: string
): Record<string, unknown>[] {
  const matches: Record<string, unknown>[] = [];
  const visit = (node: unknown) => {
    if (!node || typeof node !== 'object') {
      return;
    }
    if (Array.isArray(node)) {
      for (const item of node) {
        visit(item);
      }
      return;
    }
    const record = node as Record<string, unknown>;
    if (record['@id'] === targetId) {
      matches.push(record);
    }
    for (const child of Object.values(record)) {
      visit(child);
    }
  };
  visit(value);
  return matches;
}

describe('buildBlogPostSchemaGraph', () => {
  it('defines the organization @id entity once and references it from BlogPosting publisher', () => {
    const structuredData = buildBlogPostStructuredData({
      author: {
        name: 'Bolakale',
        url: 'https://ogabassey.com/blog/author/bolakale',
      },
      baseUrl: 'https://ogabassey.com',
      blogIndexUrl: 'https://ogabassey.com/blog',
      content: '<p>Buying guide.</p>',
      merchant: {
        business_name: 'Ogabassey',
        logo_url: 'https://cdn.ogabassey.com/logo.png',
        slug: 'ogabassey',
        social_media: { instagram: '@ogabassey' },
      },
      post: {
        author_name: 'Bolakale',
        category: 'Smartphones',
        published_at: '2026-06-25T08:00:00.000Z',
        title: 'Best Phones in Nigeria',
      },
      postUrl: 'https://ogabassey.com/blog/best-phones-in-nigeria',
    });

    const graph = buildBlogPostSchemaGraph(structuredData);
    const orgId = 'https://ogabassey.com#organization';
    const occurrences = collectEntitiesWithId(graph, orgId);
    const definingNodes = occurrences.filter((entry) => '@type' in entry);

    expect(graph['@context']).toBe('https://schema.org');
    expect(graph['@graph']).toHaveLength(2);
    expect(definingNodes).toHaveLength(1);
    expect(definingNodes[0]).toMatchObject({
      '@type': 'OnlineStore',
      '@id': orgId,
      name: 'Ogabassey',
    });

    const postNode = graph['@graph'][1] as Record<string, unknown>;
    expect(postNode['@context']).toBeUndefined();
    expect(postNode.publisher).toEqual({ '@id': orgId });
    expect(postNode.author).toMatchObject({
      '@type': 'Person',
      name: 'Bolakale',
    });
  });

  it('collapses organization author to an @id reference on house-authored posts', () => {
    const structuredData = buildBlogPostStructuredData({
      author: {
        name: 'Ogabassey',
        url: 'https://ogabassey.com',
      },
      baseUrl: 'https://ogabassey.com',
      blogIndexUrl: 'https://ogabassey.com/blog',
      content: '<p>Editorial guide.</p>',
      merchant: {
        business_name: 'Ogabassey',
        logo_url: null,
        slug: 'ogabassey',
        social_media: null,
      },
      post: {
        author_name: null,
        category: 'Buying Guides',
        published_at: '2026-06-25T08:00:00.000Z',
        title: 'Editorial Guide',
      },
      postUrl: 'https://ogabassey.com/blog/editorial-guide',
    });

    const graph = buildBlogPostSchemaGraph(structuredData);
    const orgId = 'https://ogabassey.com#organization';
    const definingNodes = collectEntitiesWithId(graph, orgId).filter(
      (entry) => '@type' in entry
    );

    expect(definingNodes).toHaveLength(1);
    const postNode = graph['@graph'][1] as Record<string, unknown>;
    expect(postNode.publisher).toEqual({ '@id': orgId });
    expect(postNode.author).toEqual({ '@id': orgId });
  });

  it('preserves the fallback publisher logo on the organization node when merchant.logo_url is null', () => {
    const structuredData = buildBlogPostStructuredData({
      author: {
        name: 'Bolakale',
        url: 'https://ogabassey.com/blog/author/bolakale',
      },
      baseUrl: 'https://ogabassey.com',
      blogIndexUrl: 'https://ogabassey.com/blog',
      content: '<p>Guide.</p>',
      merchant: {
        business_name: 'Ogabassey',
        logo_url: null,
        slug: 'ogabassey',
        social_media: null,
      },
      post: {
        author_name: 'Bolakale',
        published_at: '2026-06-25T08:00:00.000Z',
        title: 'Buying Guide',
      },
      postUrl: 'https://ogabassey.com/blog/buying-guide',
    });

    expect(structuredData.organizationSchema.logo).toBeUndefined();

    const graph = buildBlogPostSchemaGraph(structuredData);
    const orgNode = graph['@graph'][0] as Record<string, unknown>;
    expect(orgNode.logo).toEqual({
      '@type': 'ImageObject',
      url: 'https://ogabassey.com/logo.png',
    });
  });

  it('does not transplant organization author image onto the canonical org node', () => {
    const structuredData = buildBlogPostStructuredData({
      author: {
        image: 'https://cdn.ogabassey.com/authors/editorial-team.jpg',
        name: 'Ogabassey',
        type: 'Organization',
        url: 'https://ogabassey.com/editorial',
      },
      baseUrl: 'https://ogabassey.com',
      blogIndexUrl: 'https://ogabassey.com/blog',
      content: '<p>Editorial.</p>',
      merchant: {
        business_name: 'Ogabassey',
        logo_url: null,
        slug: 'ogabassey',
        social_media: null,
      },
      post: {
        author_name: null,
        published_at: '2026-06-25T08:00:00.000Z',
        title: 'Editorial',
      },
      postUrl: 'https://ogabassey.com/blog/editorial',
    });

    const graph = buildBlogPostSchemaGraph(structuredData);
    const orgNode = graph['@graph'][0] as Record<string, unknown>;
    const postNode = graph['@graph'][1] as Record<string, unknown>;
    expect(orgNode.image).toBeUndefined();
    expect(orgNode.url).toBe('https://ogabassey.com');
    expect(orgNode.logo).toEqual({
      '@type': 'ImageObject',
      url: 'https://ogabassey.com/logo.png',
    });
    expect(postNode.author).toEqual({
      '@id': 'https://ogabassey.com#organization',
    });
  });
});
