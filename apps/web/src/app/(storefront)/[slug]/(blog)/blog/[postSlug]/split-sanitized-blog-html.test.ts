import { describe, expect, it } from 'vitest';
import { sanitizeForSafeHtml } from '@/components/ui/sanitized-html';
import { parseHtmlTagAttributes, scanHtmlTokens } from './html-tag-scanner';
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

  it('never breaks attribute quotes or introduces event handlers when title contains id=... or >', () => {
    const raw = sanitizeForSafeHtml(
      '<h2 title="id=x onmouseover=alert(1)// a > b">Safe Heading</h2>',
      { normalizeHeadingHierarchy: true }
    );

    const { headings, html } = prepareSanitizedBlogHtmlHeadings(raw);
    const tokens = scanHtmlTokens(html);
    const openHeading = tokens.find(
      (token) => token.tagName === 'h2' && !token.isClosing
    );
    const attrs = parseHtmlTagAttributes(openHeading?.attrSlice ?? '');

    expect(headings).toEqual([
      { id: 'safe-heading', level: 2, text: 'Safe Heading' },
    ]);
    expect(attrs).toEqual([
      { name: 'title', value: 'id=x onmouseover=alert(1)// a > b' },
      { name: 'id', value: 'safe-heading' },
      { name: 'class', value: 'scroll-mt-24' },
    ]);
  });

  it('preserves valid fragment-linked heading ids verbatim — even after an unanchored heading with the same text — while slugifying whitespace ids', () => {
    const raw = sanitizeForSafeHtml(
      '<h2>Camera</h2><h2 id="camera">Detailed camera specs</h2><h2 id="Camera_Specs">Camera Specs</h2><h2 id="Custom ID With Spaces!">Don&#x27;t &mdash; Won&#39;t Fail&hellip;</h2>'
    );
    const { headings, html } = prepareSanitizedBlogHtmlHeadings(raw);

    expect(headings).toEqual([
      {
        id: 'camera-2',
        level: 2,
        text: 'Camera',
      },
      {
        id: 'camera',
        level: 2,
        text: 'Detailed camera specs',
      },
      {
        id: 'Camera_Specs',
        level: 2,
        text: 'Camera Specs',
      },
      {
        id: 'custom-id-with-spaces',
        level: 2,
        text: "Don't — Won't Fail…",
      },
    ]);
    expect(html).toContain(
      '<h2 id="camera-2" class="scroll-mt-24">Camera</h2>'
    );
    expect(html).toContain(
      '<h2 id="camera" class="scroll-mt-24">Detailed camera specs</h2>'
    );
    expect(html).toContain('id="Camera_Specs"');
    expect(html).toContain('id="custom-id-with-spaces"');
  });

  it('preserves injected heading ids and scroll-mt-24 across ad-split re-sanitization', () => {
    const raw = sanitizeForSafeHtml(
      '<h2>Intro Section</h2><p>P1</p><p>P2</p><p>P3</p><h2>Deep Dive</h2><p>P4</p><p>P5</p>'
    );
    const prepared = prepareSanitizedBlogHtmlHeadings(raw);
    const chunks = splitSanitizedBlogHtmlForInlineAds(prepared.html, true);

    expect(chunks).toHaveLength(2);
    expect(chunks[0]).toContain(
      '<h2 id="intro-section" class="scroll-mt-24">Intro Section</h2>'
    );
    expect(chunks[1]).toContain(
      '<h2 id="deep-dive" class="scroll-mt-24">Deep Dive</h2>'
    );
  });
});

describe('splitSanitizedBlogHtmlForInlineAds', () => {
  it('splits long sanitized HTML cleanly at top-level </p> boundaries without breaking nested blockquotes, tables, or > inside attributes', () => {
    expect(
      scanHtmlTokens('<p title="5 > 3 comparison">Paragraph 1</p>')
    ).toHaveLength(2);

    const raw = sanitizeForSafeHtml(
      [
        '<p title="5 > 3 comparison">Paragraph 1</p>',
        '<blockquote><p>Quoted paragraph should not count as top-level split</p></blockquote>',
        '<p>Paragraph 2</p>',
        '<p>Paragraph 3</p>',
        '<table><tbody><tr><td><p>Cell paragraph</p></td></tr></tbody></table>',
        '<p>Paragraph 4</p>',
      ].join('')
    );

    const chunks = splitSanitizedBlogHtmlForInlineAds(raw, true);

    expect(chunks).toHaveLength(2);
    expect(chunks[0]).toContain(
      '<p title="5 &gt; 3 comparison">Paragraph 1</p>'
    );
    expect(chunks[0]).toContain('<p>Paragraph 3</p>');
    expect(chunks[0]).not.toContain('<p>Paragraph 4</p>');
    expect(chunks[1]).toContain('<table>');
    expect(chunks[1]).toContain('<p>Paragraph 4</p>');
  });

  it('unwraps a single outer wrapper div while preserving wrapper class and deduplicating wrapper id', () => {
    const plainWrapped = sanitizeForSafeHtml(
      '<div><p>P1</p><p>P2</p><p>P3</p><p>P4</p><p>P5</p></div>'
    );
    expect(splitSanitizedBlogHtmlForInlineAds(plainWrapped, true)).toEqual([
      '<p>P1</p><p>P2</p><p>P3</p>',
      '<p>P4</p><p>P5</p>',
    ]);

    const attributedWrapped = sanitizeForSafeHtml(
      '<div id="wp-body" class="wp-entry"><p>P1</p><p>P2</p><p>P3</p><p>P4</p><p>P5</p></div>'
    );
    expect(splitSanitizedBlogHtmlForInlineAds(attributedWrapped, true)).toEqual(
      [
        '<div id="wp-body" class="wp-entry"><p>P1</p><p>P2</p><p>P3</p></div>',
        '<div class="wp-entry"><p>P4</p><p>P5</p></div>',
      ]
    );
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
