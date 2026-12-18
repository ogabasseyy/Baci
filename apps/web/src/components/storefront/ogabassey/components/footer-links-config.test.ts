import { describe, expect, it } from 'vitest';
import {
  DEFAULT_OGABASSEY_SOCIAL_LINKS,
  MENU_LINKS,
  SOCIAL_ITEMS,
  SUPPORT_BASE_LINKS,
} from './footer-links-config';

describe('footer-links-config', () => {
  it('defines canonical menu and support base links with root-relative paths', () => {
    expect(MENU_LINKS.map(([, path]) => path)).toEqual([
      '/products',
      '/swap',
      '/imei-check',
      '/repairs',
      '/business',
      '/blog',
      '/about',
    ]);
    expect(SUPPORT_BASE_LINKS.map(([, path]) => path)).toEqual([
      '/track-order',
      '/faq',
      '/contact',
      '/terms',
      '/privacy',
    ]);
  });

  it('defines social platform metadata and HTTPS default Ogabassey social URLs', () => {
    expect(SOCIAL_ITEMS.map((item) => item.key)).toEqual([
      'instagram',
      'facebook',
      'tiktok',
      'twitter',
      'youtube',
      'linkedin',
      'snapchat',
    ]);

    for (const url of Object.values(DEFAULT_OGABASSEY_SOCIAL_LINKS)) {
      expect(url.startsWith('https://')).toBe(true);
    }
  });
});
