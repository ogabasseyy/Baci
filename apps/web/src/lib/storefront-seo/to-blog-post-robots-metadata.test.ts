import { describe, expect, it } from 'vitest';
import { toBlogPostRobotsMetadata } from './to-blog-post-robots-metadata';

describe('toBlogPostRobotsMetadata', () => {
  it('emits Discover-ready index,follow directives when decision.index is true', () => {
    expect(
      toBlogPostRobotsMetadata({
        pageKind: 'blog_post',
        index: true,
        follow: true,
        blockers: [],
      })
    ).toEqual({
      index: true,
      follow: true,
      'max-image-preview': 'large',
      'max-snippet': -1,
      'max-video-preview': -1,
    });
  });

  it('emits bare noindex,follow without Discover preview directives when decision.index is false', () => {
    expect(
      toBlogPostRobotsMetadata({
        pageKind: 'blog_post',
        index: false,
        follow: true,
        blockers: ['blog_post_noindex'],
      })
    ).toEqual({
      index: false,
      follow: true,
    });
  });
});
