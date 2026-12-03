import { describe, expect, it } from 'vitest';
import { prepareLegacyBlogPostMarkup } from './prepare-legacy-blog-post-markup';

describe('prepareLegacyBlogPostMarkup', () => {
  it('deduplicates a repeated featured hero image, normalizes heading hierarchy, and extracts SSR ToC items', () => {
    const result = prepareLegacyBlogPostMarkup({
      featuredImageUrl: 'https://cdn.ogabassey.com/hero.jpg',
      html: [
        '<img src="https://cdn.ogabassey.com/hero.jpg" alt="Duplicate Hero">',
        '<h1>Top Level Normalized To H2</h1>',
        '<p>Intro paragraph</p>',
        '<img src="https://cdn.ogabassey.com/inline.jpg" alt="Inline Photo" fetchpriority="high">',
      ].join(''),
      trustedPriorityImageSources: ['https://cdn.ogabassey.com/inline.jpg'],
    });

    expect(result.headings).toEqual([
      {
        id: 'top-level-normalized-to-h2',
        level: 2,
        text: 'Top Level Normalized To H2',
      },
    ]);
    expect(result.html).not.toContain('Duplicate Hero');
    expect(result.html).toContain(
      '<h2 id="top-level-normalized-to-h2" class="scroll-mt-24">Top Level Normalized To H2</h2>'
    );
    expect(result.html).toContain('fetchpriority="high"');
  });
});
