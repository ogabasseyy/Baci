import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { BlogLegacyContent } from './BlogLegacyContent';

describe('BlogLegacyContent', () => {
  it('removes the repeated hero but preserves other inline images', () => {
    render(
      <BlogLegacyContent
        featuredImageUrl="https://example.com/hero.jpg"
        html={
          '<img src="https://example.com/hero.jpg" alt="Hero"><p>Article body</p><img src="https://example.com/detail.jpg" alt="Detail">'
        }
      />
    );

    expect(screen.queryByRole('img', { name: 'Hero' })).not.toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'Detail' })).toBeInTheDocument();
    expect(screen.getByText('Article body')).toBeInTheDocument();
    expect(screen.getByTestId('blog-post-legacy-content')).toHaveClass(
      'prose-baci'
    );
  });

  it('injects spaced mid-article ad slots into multi-paragraph HTML articles', () => {
    const fifteenParas = Array.from(
      { length: 15 },
      (_, idx) => `<p>Paragraph ${idx + 1}</p>`
    ).join('');

    render(
      <BlogLegacyContent
        html={fifteenParas}
        renderInArticleAdSlot={(slotIndex) => (
          <aside
            aria-label={`Inline ad ${slotIndex + 1}`}
            data-testid="legacy-inline-ad"
          />
        )}
      />
    );

    const ads = screen.getAllByTestId('legacy-inline-ad');
    expect(ads).toHaveLength(2);
    expect(ads[0]).toHaveAttribute('aria-label', 'Inline ad 1');
    expect(ads[1]).toHaveAttribute('aria-label', 'Inline ad 2');

    const p3 = screen.getByText('Paragraph 3');
    const p4 = screen.getByText('Paragraph 4');
    const p11 = screen.getByText('Paragraph 11');
    const p12 = screen.getByText('Paragraph 12');

    expect(
      p3.compareDocumentPosition(ads[0]) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
    expect(
      ads[0].compareDocumentPosition(p4) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
    expect(
      p11.compareDocumentPosition(ads[1]) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
    expect(
      ads[1].compareDocumentPosition(p12) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
  });

  it('preserves sanitization in JSDOM when heading attributes contain id=... payloads', () => {
    const { container } = render(
      <BlogLegacyContent html='<h2 title="id=x onmouseover=alert(1)//">Heading</h2><p>Body</p>' />
    );

    const heading = container.querySelector('h2');
    expect(heading).not.toBeNull();
    expect(heading?.getAttribute('id')).toBe('heading');
    expect(heading?.getAttribute('onmouseover')).toBeNull();
    expect(heading?.getAttribute('title')).toBe('id=x onmouseover=alert(1)//');
  });

  it('preserves fetchpriority="high" on the first trusted body image across ad-split chunks', () => {
    const htmlWithPriorityImage = [
      '<p><img src="https://cdn.ogabassey.com/body-hero.jpg" alt="Body Hero" fetchpriority="high"></p>',
      '<p>Paragraph 2</p>',
      '<p>Paragraph 3</p>',
      '<p>Paragraph 4</p>',
      '<p>Paragraph 5</p>',
    ].join('');

    render(
      <BlogLegacyContent
        html={htmlWithPriorityImage}
        renderInArticleAdSlot={(slotIndex) => (
          <aside data-testid={`ad-${slotIndex}`} />
        )}
        trustedPriorityImageSources={[
          'https://cdn.ogabassey.com/body-hero.jpg',
        ]}
      />
    );

    expect(
      screen
        .getByRole('img', { name: 'Body Hero' })
        .getAttribute('fetchpriority')
    ).toBe('high');
  });
});
