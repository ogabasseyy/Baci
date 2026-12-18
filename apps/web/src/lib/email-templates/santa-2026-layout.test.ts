import { describe, expect, it } from 'vitest';
import {
  renderSantaEmailHtml,
  renderSantaEmailText,
  resolveBrandConfig,
  resolveGreetingName,
} from './santa-2026-layout';

describe('santa-2026-layout', () => {
  it('resolves greeting names, brand defaults, and renders safe HTML & text layouts', () => {
    expect(resolveGreetingName('Ada Obi', false)).toBe('Ada Obi');
    expect(resolveGreetingName(null, true)).toBe('{{first_name}}');
    expect(resolveGreetingName(null, false)).toBe('there');

    const brand = resolveBrandConfig({ storeUrl: 'javascript:alert(1)' });
    expect(brand.storeUrl).toBe('https://ogabassey.com');

    const html = renderSantaEmailHtml({
      title: 'Test Title',
      previewText: 'Preview text',
      eyebrow: 'SANTA 2026',
      headline: 'Hello World',
      bodyParagraphs: ['Paragraph one'],
      ctaLabel: 'Open Store',
      ctaUrl: 'https://ogabassey.com/santa-savings',
      useMergeFields: true,
    });
    const text = renderSantaEmailText({
      title: 'Test Title',
      previewText: 'Preview text',
      eyebrow: 'SANTA 2026',
      headline: 'Hello World',
      bodyParagraphs: ['Paragraph one'],
      ctaLabel: 'Open Store',
      ctaUrl: 'https://ogabassey.com/santa-savings',
      useMergeFields: true,
    });

    expect(html).toContain('href="{{unsubscribe_url}}"');
    expect(text).toContain('Unsubscribe: {{unsubscribe_url}}');
    expect(html).not.toContain('<img');
  });
});
