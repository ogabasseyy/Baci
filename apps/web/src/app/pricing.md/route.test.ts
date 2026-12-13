import { describe, expect, it } from 'vitest';
import { MARKDOWN_MIRROR_REQUEST_HEADER } from '@/lib/llms-markdown-mirror';
import { GET } from './route';

describe('GET /pricing.md', () => {
  it('noindexes explicit /pricing.md mirrors and points canonical to /pricing', async () => {
    const response = GET(
      new Request('https://usebaci.com/pricing.md', {
        headers: { [MARKDOWN_MIRROR_REQUEST_HEADER]: 'explicit' },
      })
    );

    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('text/markdown');
    expect(response.headers.get('x-robots-tag')).toBe('noindex, noarchive');
    expect(response.headers.get('link')).toBe(
      '<https://usebaci.com/pricing>; rel="canonical"'
    );
    expect(response.headers.get('vary')).toBe(
      `Accept, ${MARKDOWN_MIRROR_REQUEST_HEADER}`
    );
    expect(await response.text()).toContain('https://usebaci.com');
  });

  it('keeps negotiated /pricing markdown indexable', () => {
    const response = GET(
      new Request('https://usebaci.com/pricing.md', {
        headers: { accept: 'text/markdown' },
      })
    );

    expect(response.headers.get('x-robots-tag')).toBe('noarchive');
    expect(response.headers.get('link')).toBeNull();
  });
});
