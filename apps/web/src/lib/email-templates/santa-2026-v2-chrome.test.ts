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

it('protects every hero line over the fixed red gradient in Gmail and uses neutral fallback surfaces', () => {
  const hero = renderHeroBannerHtml({ brandName: 'Ogabassey' });
  for (const text of [
    'Big wishes.',
    'Santa price tags.',
    'Dec 13&ndash;31 &bull; Savings Challenge &bull; 30% Cheer Plan',
    'AI DEAL-MAKER',
  ]) {
    expect(hero).toContain(
      `<span class="gmail-blend-screen"><span class="gmail-blend-difference">${text}</span></span>`
    );
  }
  expect(hero).toContain('bgcolor="#242424"');
  expect(hero).toContain('bgcolor="#181818"');
  expect(hero).toContain('linear-gradient(#7F1D1D, #7F1D1D)');
  expect(hero).toContain('linear-gradient(#045736, #045736)');
  expect(hero).not.toContain('#FDE8E8');
});

it('keeps Santa in the second table cell on phones', () => {
  const hero = renderHeroBannerHtml({ brandName: 'Ogabassey' });
  expect(hero).not.toContain('stack-col');
  expect(hero).toMatch(
    /width="66%"[^>]*>[\s\S]*Santa price tags\.[\s\S]*<\/td>\s*<td width="34%"[^>]*>[\s\S]*&#127877;/
  );
});
