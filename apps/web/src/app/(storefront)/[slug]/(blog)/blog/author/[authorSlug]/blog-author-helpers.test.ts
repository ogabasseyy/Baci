import { describe, expect, it } from 'vitest';
import {
  buildBlogAuthorSchemas,
  labelForProfileUrl,
} from './blog-author-helpers';

describe('labelForProfileUrl', () => {
  it('returns known social platform labels', () => {
    expect(labelForProfileUrl('https://www.instagram.com/baci')).toBe(
      'Instagram'
    );
    expect(labelForProfileUrl('https://linkedin.com/in/baci')).toBe('LinkedIn');
    expect(labelForProfileUrl('https://x.com/baci')).toBe('X');
    expect(labelForProfileUrl('https://twitter.com/baci')).toBe('X');
    expect(labelForProfileUrl('https://youtube.com/@baci')).toBe('YouTube');
    expect(labelForProfileUrl('https://www.tiktok.com/@baci')).toBe('TikTok');
  });

  it('strips www for unknown hosts and falls back for invalid URLs', () => {
    expect(labelForProfileUrl('https://www.example.com/profile')).toBe(
      'example.com'
    );
    expect(labelForProfileUrl('not-a-valid-url')).toBe('Profile');
  });
});

describe('buildBlogAuthorSchemas', () => {
  it('builds profilePage, breadcrumb, and paginated itemList schemas', () => {
    const result = buildBlogAuthorSchemas({
      author: {
        name: 'Ada Obi',
        title: 'Editor',
        bio: 'Tech writer',
      },
      authorPageUrl: 'https://shop.example/blog/author/ada-obi?page=2',
      baseUrl: 'https://shop.example',
      currentPage: 2,
      merchantBusinessName: 'Example Store',
      normalizedAuthorSlug: 'ada-obi',
      personImageUrl: 'https://cdn.example/ada.jpg',
      posts: [{ slug: 'post-1', title: 'First Post' }],
      sameAs: ['https://x.com/adaobi'],
      totalPosts: 13,
    });

    expect(result.profilePageSchema.mainEntity).toMatchObject({
      '@id': 'https://shop.example#author-ada-obi',
      name: 'Ada Obi',
      jobTitle: 'Editor',
      description: 'Tech writer',
      image: 'https://cdn.example/ada.jpg',
      sameAs: ['https://x.com/adaobi'],
    });
    expect(result.breadcrumbSchema.itemListElement).toHaveLength(3);
    expect(result.itemListSchema).toMatchObject({
      '@type': 'ItemList',
      numberOfItems: 13,
      itemListElement: [
        {
          '@type': 'ListItem',
          position: 13,
          url: 'https://shop.example/blog/post-1',
          name: 'First Post',
        },
      ],
    });
  });

  it('omits optional fields and itemListSchema when posts are empty', () => {
    const result = buildBlogAuthorSchemas({
      author: { name: 'Ada Obi' },
      authorPageUrl: 'https://shop.example/blog/author/ada-obi',
      baseUrl: 'https://shop.example',
      currentPage: 1,
      merchantBusinessName: 'Example Store',
      normalizedAuthorSlug: 'ada-obi',
      personImageUrl: '',
      posts: [],
      sameAs: [],
      totalPosts: 0,
    });

    expect(result.profilePageSchema.mainEntity).not.toHaveProperty('jobTitle');
    expect(result.profilePageSchema.mainEntity).not.toHaveProperty('image');
    expect(result.profilePageSchema.mainEntity).not.toHaveProperty('sameAs');
    expect(result.itemListSchema).toBeNull();
  });
});
