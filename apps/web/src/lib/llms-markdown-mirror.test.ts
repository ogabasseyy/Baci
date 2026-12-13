import { describe, expect, it } from 'vitest';
import { markdownResponse } from '@/lib/llms-markdown';
import {
  buildCanonicalLinkHeader,
  isMarkdownMirrorRequest,
  MARKDOWN_MIRROR_REQUEST_HEADER,
  setMarkdownMirrorRequestHeader,
} from '@/lib/llms-markdown-mirror';

describe('setMarkdownMirrorRequestHeader', () => {
  it.each([
    '/phones/iphone-15.md',
    '/index.html.md',
    '/ogabassey/About.MD',
  ])('marks explicit mirror path %s', (pathname) => {
    const headers = new Headers();
    setMarkdownMirrorRequestHeader(headers, pathname);
    expect(isMarkdownMirrorRequest({ headers })).toBe(true);
  });

  it('strips a client-supplied marker on negotiated canonical URLs', () => {
    const headers = new Headers({
      [MARKDOWN_MIRROR_REQUEST_HEADER]: 'explicit',
    });
    setMarkdownMirrorRequestHeader(headers, '/phones/iphone-15');
    expect(headers.has(MARKDOWN_MIRROR_REQUEST_HEADER)).toBe(false);
    expect(isMarkdownMirrorRequest({ headers })).toBe(false);
  });
});

describe('buildCanonicalLinkHeader', () => {
  it('builds an HTTP canonical Link value for absolute https URLs', () => {
    expect(buildCanonicalLinkHeader('https://ogabassey.com/phones/x')).toBe(
      '<https://ogabassey.com/phones/x>; rel="canonical"'
    );
  });

  it('percent-encodes characters that could break the Link target', () => {
    expect(buildCanonicalLinkHeader('https://shop.test/a b<c>; rel="x"')).toBe(
      '<https://shop.test/a%20b%3Cc%3E;%20rel=%22x%22>; rel="canonical"'
    );
  });

  it.each([
    '/relative',
    'javascript:alert(1)',
    'not a url',
  ])('rejects %s', (value) => {
    expect(buildCanonicalLinkHeader(value)).toBeNull();
  });
});

describe('markdownResponse indexing headers', () => {
  it('noindexes explicit mirrors and points them at the HTML canonical', () => {
    const response = markdownResponse('# iPhone 15\n', {
      noStore: true,
      mirrorCanonicalUrl: 'https://ogabassey.com/phones/iphone-15',
    });

    expect(response.headers.get('X-Robots-Tag')).toBe('noindex, noarchive');
    expect(response.headers.get('Link')).toBe(
      '<https://ogabassey.com/phones/iphone-15>; rel="canonical"'
    );
    expect(response.headers.get('Vary')).toBe('Accept');
    expect(response.headers.get('Cache-Control')).toContain('no-store');
  });

  it('never noindexes negotiated markdown served on the canonical URL', () => {
    const response = markdownResponse('# iPhone 15\n', { noStore: true });

    expect(response.headers.get('X-Robots-Tag')).toBe('noarchive');
    expect(response.headers.get('Link')).toBeNull();
  });

  it('still noindexes a mirror when the canonical URL is unusable', () => {
    const response = markdownResponse('# x\n', {
      mirrorCanonicalUrl: '/relative',
    });

    expect(response.headers.get('X-Robots-Tag')).toBe('noindex, noarchive');
    expect(response.headers.get('Link')).toBeNull();
  });

  it('appends deduplicated varyHeaders alongside Accept', () => {
    const response = markdownResponse('# Features\n', {
      varyHeaders: [
        'Accept',
        MARKDOWN_MIRROR_REQUEST_HEADER,
        MARKDOWN_MIRROR_REQUEST_HEADER.toUpperCase(),
        '  ',
      ],
    });

    expect(response.headers.get('Vary')).toBe(
      `Accept, ${MARKDOWN_MIRROR_REQUEST_HEADER}`
    );
  });
});
