import { describe, expect, it } from 'vitest';
import { MARKDOWN_MIRROR_REQUEST_HEADER } from '@/lib/llms-markdown-mirror';
import { createStorefrontMarkdownResponder } from './storefront-markdown-responder';

describe('createStorefrontMarkdownResponder', () => {
  it('emits noindex and a canonical Link header for explicit .md mirrors', () => {
    const respond = createStorefrontMarkdownResponder({
      headers: new Headers({ [MARKDOWN_MIRROR_REQUEST_HEADER]: 'explicit' }),
    });

    const response = respond(
      '# iPhone 15\n',
      'https://ogabassey.com/phones/iphone-15'
    );

    expect(response.status).toBe(200);
    expect(response.headers.get('X-Robots-Tag')).toBe('noindex, noarchive');
    expect(response.headers.get('Link')).toBe(
      '<https://ogabassey.com/phones/iphone-15>; rel="canonical"'
    );
    expect(response.headers.get('Cache-Control')).toContain('no-store');
  });

  it('keeps negotiated markdown on the canonical URL indexable with no Link header', () => {
    const respond = createStorefrontMarkdownResponder({
      headers: new Headers({ accept: 'text/markdown' }),
    });

    const response = respond(
      '# iPhone 15\n',
      'https://ogabassey.com/phones/iphone-15'
    );

    expect(response.status).toBe(200);
    expect(response.headers.get('X-Robots-Tag')).toBe('noarchive');
    expect(response.headers.get('Link')).toBeNull();
    expect(response.headers.get('Cache-Control')).toContain('no-store');
  });

  it('ignores non-explicit mirror header values', () => {
    const respond = createStorefrontMarkdownResponder({
      headers: new Headers({ [MARKDOWN_MIRROR_REQUEST_HEADER]: 'true' }),
    });

    const response = respond('# FAQ\n', 'https://ogabassey.com/faq');

    expect(response.headers.get('X-Robots-Tag')).toBe('noarchive');
    expect(response.headers.get('Link')).toBeNull();
  });
});
