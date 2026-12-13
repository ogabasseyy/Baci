import { describe, expect, it } from 'vitest';
import { MARKDOWN_MIRROR_REQUEST_HEADER } from '@/lib/llms-markdown-mirror';
import { createPlatformMarkdownResponse } from './platform-markdown-response';

describe('createPlatformMarkdownResponse', () => {
  it('noindexes explicit .md mirrors, sets canonical Link, and varies on the mirror marker', async () => {
    const request = new Request('https://www.usebaci.com/features.md', {
      headers: { [MARKDOWN_MIRROR_REQUEST_HEADER]: 'explicit' },
    });

    const response = createPlatformMarkdownResponse(
      request,
      '/features',
      (origin) => `# Features (${origin})\n`
    );

    expect(response.status).toBe(200);
    expect(await response.text()).toBe(
      '# Features (https://www.usebaci.com)\n'
    );
    expect(response.headers.get('X-Robots-Tag')).toBe('noindex, noarchive');
    expect(response.headers.get('Link')).toBe(
      '<https://usebaci.com/features>; rel="canonical"'
    );
    expect(response.headers.get('Vary')).toBe(
      `Accept, ${MARKDOWN_MIRROR_REQUEST_HEADER}`
    );
    expect(response.headers.get('Cache-Control')).toBe(
      'public, max-age=3600, s-maxage=3600'
    );
  });

  it('keeps negotiated markdown indexable with no Link header while varying on the mirror marker', async () => {
    const request = new Request('https://usebaci.com/features.md', {
      headers: { accept: 'text/markdown' },
    });

    const response = createPlatformMarkdownResponse(
      request,
      '/features',
      () => '# Features\n'
    );

    expect(response.status).toBe(200);
    expect(response.headers.get('X-Robots-Tag')).toBe('noarchive');
    expect(response.headers.get('Link')).toBeNull();
    expect(response.headers.get('Vary')).toBe(
      `Accept, ${MARKDOWN_MIRROR_REQUEST_HEADER}`
    );
  });

  it('formats the homepage canonical URL with trailing slash', () => {
    const request = new Request('https://usebaci.com/index.html.md', {
      headers: { [MARKDOWN_MIRROR_REQUEST_HEADER]: 'explicit' },
    });

    const response = createPlatformMarkdownResponse(
      request,
      '/',
      () => '# Baci\n'
    );

    expect(response.headers.get('Link')).toBe(
      '<https://usebaci.com/>; rel="canonical"'
    );
  });
});
