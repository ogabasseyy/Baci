import { describe, expect, it } from 'vitest';
import {
  renderBrandWordmarkHtml,
  renderFooterBarHtml,
  renderHeaderBarHtml,
  renderHeroBannerHtml,
} from './santa-2026-v2-chrome';

describe('santa-2026-v2-chrome', () => {
  it('renders pure-CSS Ogabassey wordmark, hero, header, and footer with zero img tags', () => {
    const header = renderHeaderBarHtml({
      brandName: 'Ogabassey',
      headerBadge: 'SANTA 2026',
    });
    const hero = renderHeroBannerHtml({ brandName: 'Ogabassey' });
    const footer = renderFooterBarHtml({
      brandName: 'Ogabassey',
      storeUrl: 'https://ogabassey.com',
      replyToEmail: 'support@ogabassey.com',
      unsubscribeUrl: '{{unsubscribe_url}}',
      copyrightYear: 2026,
    });

    expect(header).toContain('ga</span>');
    expect(header).toContain('bassey</span>');
    expect(hero).toContain('Big wishes.');
    expect(footer).toContain('href="{{unsubscribe_url}}"');
    expect(`${header}${hero}${footer}`).not.toContain('<img');
    expect(renderBrandWordmarkHtml('Other Store')).toContain('Other Store');
  });
});
