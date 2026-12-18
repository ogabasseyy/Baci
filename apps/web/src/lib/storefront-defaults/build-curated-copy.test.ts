import { describe, expect, it } from 'vitest';
import { buildCuratedCopy } from './build-curated-copy';
import { forbiddenCuratedStorefrontClaims } from './curated-claim-test-support';
import { curatedProfileCases } from './curated-profile-cases.test-support';

describe('buildCuratedCopy', () => {
  it.each(
    curatedProfileCases
  )('uses the safe profile vocabulary for $businessType', ({
    businessType,
    subject,
    shopNavLabel,
  }) => {
    const copy = buildCuratedCopy({
      businessName: 'North Star',
      businessType,
      country: 'Nigeria',
    });
    expect(copy.hero.title).toBe(
      businessType === 'electronics'
        ? 'Tech for your everyday.'
        : `Explore ${subject} from North Star`
    );
    expect(copy.header.navigationLinks[1]).toEqual({
      label: shopNavLabel,
      url: '/products',
    });
    expect(copy.features.title).toBe(`Browse ${subject}`);
    expect(copy.header.navigationLinks).toEqual([
      { label: 'Home', url: '/' },
      expect.objectContaining({ url: '/products' }),
      { label: 'About', url: '/about' },
    ]);
    expect(copy.header.ctaButton).toEqual({
      show: false,
      text: 'Get Started',
      url: '/signup',
    });
    expect(copy.products.title).toBe('Explore products');
    expect(copy.newsletter.title).toBe('Updates from North Star');
    expect(copy.footer.quickLinks).toHaveLength(4);
    expect(copy.footer).toMatchObject({
      brandName: 'North Star',
      copyrightText: '© North Star. All rights reserved.',
      quickLinksLabel: 'Quick Links',
      socialLinksLabel: 'Follow Us',
    });
    expect(copy.features.items).toHaveLength(3);
    const serializedCopy = JSON.stringify(copy).toLowerCase();
    for (const claim of forbiddenCuratedStorefrontClaims)
      expect(serializedCopy).not.toContain(claim);
  });
});
it('gives the category a distinct introduction and a separate story', () => {
  const make = (businessType: string) =>
    buildCuratedCopy({
      businessType,
      businessName: 'Orbit Studio',
      country: 'Nigeria',
    });
  const tech = make('electronics');
  expect(tech.hero.subtitle).not.toContain('Orbit Studio');
  expect(tech.hero.subtitle).not.toEqual(make('fashion').hero.subtitle);
  expect(tech.story.content).not.toContain(tech.hero.title);
});
