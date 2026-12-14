import { readdirSync } from 'node:fs';
import { expect, it } from 'vitest';
import { readStorefrontFile } from '../../storefront-css-partition-read';

it('loads the category stylesheet for direct downloads and category fallbacks', () => {
  expect(readStorefrontFile('[slug]/app/layout.tsx')).toContain(
    'StorefrontEagerListingCssLayout'
  );
  expect(readStorefrontFile('storefront-listing.css')).toContain(
    '@source "./[slug]/app/page.tsx";'
  );
});

it('includes the extracted badge classes wherever the footer is scanned', () => {
  const sheets = readdirSync('src/app/(storefront)').filter(
    (name) =>
      name.endsWith('.css') &&
      readStorefrontFile(name).includes('/FooterAppPayments.tsx')
  );
  expect(sheets).toContain('storefront-home.css');
  for (const sheet of sheets) {
    expect(readStorefrontFile(sheet), sheet).toContain('/AppStoreBadges.tsx');
  }
});
