import { describe, expect, it } from 'vitest';
import { MARKDOWN_MIRROR_REQUEST_HEADER } from '@/lib/llms-markdown-mirror';
import { GET } from './route';

describe('GET /index.html.md', () => {
  it('returns indexable platform markdown when negotiated on the canonical URL', async () => {
    const response = GET(new Request('https://usebaci.com/index.html.md'));
    const body = await response.text();

    expect(response.headers.get('content-type')).toContain('text/markdown');
    expect(response.headers.get('x-robots-tag')).toBe('noarchive');
    expect(response.headers.get('link')).toBeNull();
    expect(response.headers.get('vary')).toBe(
      `Accept, ${MARKDOWN_MIRROR_REQUEST_HEADER}`
    );
    expect(body).toContain('# Baci');
    expect(body).toContain('https://usebaci.com/onboarding');
  });

  it('noindexes explicit /index.html.md mirror requests and points canonical to /', () => {
    const response = GET(
      new Request('https://usebaci.com/index.html.md', {
        headers: { [MARKDOWN_MIRROR_REQUEST_HEADER]: 'explicit' },
      })
    );

    expect(response.headers.get('x-robots-tag')).toBe('noindex, noarchive');
    expect(response.headers.get('link')).toBe(
      '<https://usebaci.com/>; rel="canonical"'
    );
  });
});
