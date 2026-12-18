import { describe, expect, it } from 'vitest';
import { buildStoreShareLinks } from './store-share-links';

describe('buildStoreShareLinks', () => {
  it('returns null when slug is missing or blank', () => {
    expect(buildStoreShareLinks(null, 'Kemi Style')).toBeNull();
    expect(buildStoreShareLinks('   ', 'Kemi Style')).toBeNull();
  });

  it('builds storefront URL, WhatsApp share link, and Instagram bio copy', () => {
    const links = buildStoreShareLinks('kemi-style', 'Kemi Style');

    expect(links).not.toBeNull();
    expect(links?.storeUrl).toBe('https://kemi-style.usebaci.com');
    expect(links?.whatsappShareUrl).toContain('https://wa.me/?text=');
    expect(decodeURIComponent(links?.whatsappShareUrl ?? '')).toContain(
      'https://kemi-style.usebaci.com'
    );
    expect(links?.instagramBioText).toBe(
      'Shop Kemi Style online: https://kemi-style.usebaci.com'
    );
  });

  it('falls back to slug when businessName is empty', () => {
    const links = buildStoreShareLinks('kemi-style', '  ');

    expect(links?.instagramBioText).toBe(
      'Shop kemi-style online: https://kemi-style.usebaci.com'
    );
  });

  it('prefers the merchant custom domain when configured', () => {
    const links = buildStoreShareLinks(
      'kemi-style',
      'Kemi Style',
      'https://kemistyle.com/'
    );

    expect(links?.storeUrl).toBe('https://kemistyle.com');
    expect(decodeURIComponent(links?.whatsappShareUrl ?? '')).toContain(
      'https://kemistyle.com'
    );
    expect(links?.instagramBioText).toBe(
      'Shop Kemi Style online: https://kemistyle.com'
    );
  });
});
