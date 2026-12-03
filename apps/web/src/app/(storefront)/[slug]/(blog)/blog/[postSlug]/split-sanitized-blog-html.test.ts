import { describe, expect, it } from 'vitest';
import { sanitizeForSafeHtml } from '@/components/ui/sanitized-html';
import {
  prepareSanitizedBlogHtmlHeadings,
  splitSanitizedBlogHtmlForInlineAds,
} from './split-sanitized-blog-html';

describe('prepareSanitizedBlogHtmlHeadings', () => {
  it('injects deterministic unique ids onto h2/h3/h4 tags and extracts clean ToC items', () => {
    const raw = sanitizeForSafeHtml(
      '<h2>Camera Quality &amp; Zoom</h2><p>Intro</p><h3>Night Mode</h3><h2>Camera Quality &amp; Zoom</h2>',
      { normalizeHeadingHierarchy: true }
    );

    const { headings, html } = prepareSanitizedBlogHtmlHeadings(raw);

    expect(headings).toEqual([
      {
        id: 'camera-quality-zoom',
        level: 2,
        text: 'Camera Quality & Zoom',
      },
      {
        id: 'night-mode',
        level: 3,
        text: 'Night Mode',
      },
      {
        id: 'camera-quality-zoom-2',
        level: 2,
        text: 'Camera Quality & Zoom',
      },
    ]);
    expect(html).toContain('id="camera-quality-zoom"');
    expect(html).toContain('id="night-mode"');
    expect(html).toContain('id="camera-quality-zoom-2"');
  });
});

describe('splitSanitizedBlogHtmlForInlineAds', () => {
  it('splits long sanitized HTML cleanly at top-level </p> boundaries without breaking nested blockquotes or tables', () => {
    const raw = sanitizeForSafeHtml(
      [
        '<p>Paragraph 1</p>',
        '<blockquote><p>Quoted paragraph should not count as top-level split</p></blockquote>',
        '<p>Paragraph 2</p>',
        '<p>Paragraph 3</p>',
        '<table><tbody><tr><td><p>Cell paragraph</p></td></tr></tbody></table>',
        '<p>Paragraph 4</p>',
      ].join('')
    );

    const chunks = splitSanitizedBlogHtmlForInlineAds(raw, true);

    expect(chunks).toHaveLength(2);
    expect(chunks[0]).toContain('<p>Paragraph 3</p>');
    expect(chunks[0]).not.toContain('<p>Paragraph 4</p>');
    expect(chunks[1]).toContain('<table>');
    expect(chunks[1]).toContain('<p>Paragraph 4</p>');
  });

  it('unwraps a single outer wrapper div so WordPress/imported wrappers still receive inline ad splits', () => {
    const raw = sanitizeForSafeHtml(
      '<div><p>P1</p><p>P2</p><p>P3</p><p>P4</p><p>P5</p></div>'
    );

    const chunks = splitSanitizedBlogHtmlForInlineAds(raw, true);

    expect(chunks).toHaveLength(2);
    expect(chunks[0]).toBe('<p>P1</p><p>P2</p><p>P3</p>');
    expect(chunks[1]).toBe('<p>P4</p><p>P5</p>');
  });

  it('returns a single chunk when disabled or fewer than 5 top-level blocks exist', () => {
    const raw = sanitizeForSafeHtml('<p>P1</p><p>P2</p><p>P3</p><p>P4</p>');
    expect(splitSanitizedBlogHtmlForInlineAds(raw, true)).toEqual([raw]);
    expect(
      splitSanitizedBlogHtmlForInlineAds(
        sanitizeForSafeHtml('<p>P1</p><p>P2</p><p>P3</p><p>P4</p><p>P5</p>'),
        false
      )
    ).toHaveLength(1);
  });
});
