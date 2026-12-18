import { describe, expect, it } from 'vitest';
import {
  decodeBasicHtmlEntities,
  parseHtmlTagAttributes,
  scanHtmlTokens,
  serializeHtmlTagAttributes,
  stripHtmlTagsToPlainText,
  upsertHtmlTagAttribute,
} from './html-tag-scanner';

describe('html-tag-scanner', () => {
  it('scans balanced, void, self-closing, commented, and quote-protected > tags', () => {
    const tokens = scanHtmlTokens(
      '<!-- ignored <p> --><div data-expr="5 > 3" title=\'2 > 1\'><img src="a.jpg"><br/></div><unterminated'
    );

    expect(
      tokens.map((t) => ({
        isClosing: t.isClosing,
        isSelfClosing: t.isSelfClosing,
        tagName: t.tagName,
      }))
    ).toEqual([
      { isClosing: false, isSelfClosing: false, tagName: 'div' },
      { isClosing: false, isSelfClosing: true, tagName: 'img' },
      { isClosing: false, isSelfClosing: true, tagName: 'br' },
      { isClosing: true, isSelfClosing: false, tagName: 'div' },
    ]);
  });

  it('parses double-quoted, single-quoted, unquoted, and boolean attributes without matching inside values', () => {
    const parsed = parseHtmlTagAttributes(
      ' title="id=fake onclick=evil()" data-mode=\'dark\' tabindex=0 disabled / '
    );

    expect(parsed).toEqual([
      { name: 'title', value: 'id=fake onclick=evil()' },
      { name: 'data-mode', value: 'dark' },
      { name: 'tabindex', value: '0' },
      { name: 'disabled', value: '' },
    ]);
  });

  it('upserts and serializes escaped attributes while dropping invalid attribute names', () => {
    const upserted = upsertHtmlTagAttribute(
      upsertHtmlTagAttribute(
        [{ name: 'title', value: 'Quote " & <tag>' }],
        'id',
        'intro'
      ),
      'id',
      'updated-intro'
    );

    expect(
      serializeHtmlTagAttributes([
        ...upserted,
        { name: '123-invalid', value: 'ignored' },
      ])
    ).toBe(' title="Quote &quot; &amp; &lt;tag&gt;" id="updated-intro"');
  });

  it('decodes named, decimal, hex, and out-of-range numeric entities and strips tags cleanly', () => {
    expect(
      decodeBasicHtmlEntities(
        'Don&#39;t &mdash; &#x27;quote&#x27; &#0; &#x110000; &#xd800; &copy;'
      )
    ).toBe("Don't — 'quote'    ©");

    expect(
      stripHtmlTagsToPlainText('<h2>Camera &amp; <span> Battery </span></h2>')
    ).toBe('Camera & Battery');
  });
});
