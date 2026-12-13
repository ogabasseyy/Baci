import { describe, expect, it } from 'vitest';
import { MARKDOWN_MIRROR_REQUEST_HEADER } from '@/lib/llms-markdown-mirror';
import { GET } from './route';

describe('GET /features.md', () => {
  it('noindexes explicit /features.md mirrors and points canonical to /features', async () => {
    const response = GET(
      new Request('https://usebaci.com/features.md', {
        headers: { [MARKDOWN_MIRROR_REQUEST_HEADER]: 'explicit' },
      })
    );

    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('text/markdown');
    expect(response.headers.get('x-robots-tag')).toBe('noindex, noarchive');
    expect(response.headers.get('link')).toBe(
      '<https://usebaci.com/features>; rel="canonical"'
    );
    expect(response.headers.get('vary')).toBe(
      `Accept, ${MARKDOWN_MIRROR_REQUEST_HEADER}`
    );
    expect(await response.text()).toContain('https://usebaci.com');
  });

  it('keeps negotiated /features markdown indexable', () => {
    const response = GET(
      new Request('https://usebaci.com/features.md', {
        headers: { accept: 'text/markdown' },
      })
    );

    expect(response.headers.get('x-robots-tag')).toBe('noarchive');
    expect(response.headers.get('link')).toBeNull();
  });
});
