import { render, screen } from '@testing-library/react';
import type { ComponentProps, ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import { GiftCardCatalogDetails } from './gift-card-catalog-details';

vi.mock('next/link', () => ({
  default: ({
    children,
    ...props
  }: ComponentProps<'a'> & { children: ReactNode }) => (
    <a {...props}>{children}</a>
  ),
}));

it('groups denominations by brand and links to the correct digital quote', () => {
  render(
    <GiftCardCatalogDetails
      prefix=""
      cards={[
        { brand: 'Xbox Live', id: '2068', denomination: 10, usdCents: 1000 },
        { brand: 'Xbox Live', id: '2067', denomination: 5, usdCents: 500 },
        {
          brand: 'PlayStation Store',
          id: '2844',
          denomination: 10,
          usdCents: 1027,
        },
      ]}
    />
  );

  expect(screen.getAllByRole('heading', { name: 'Xbox Live' })).toHaveLength(1);
  expect(screen.getByText('US Microsoft or Xbox account')).toBeInTheDocument();
  expect(
    screen.getByRole('link', { name: /Redeem Xbox Live code/ })
  ).toHaveAttribute('target', '_blank');
  expect(
    screen
      .getAllByRole('link', { name: /US \$.+ Xbox Live/ })
      .map((link) => link.textContent)
  ).toEqual(['US $5', 'US $10']);
  expect(
    screen.getByRole('link', { name: 'US $10 Xbox Live' })
  ).toHaveAttribute('href', '/gift-cards?selection=2068#gift-card-price');
  expect(
    screen.getByRole('link', { name: 'US $10 PlayStation Store' })
  ).toHaveAttribute(
    'href',
    '/gift-cards/buy/playstation-store-us-gift-card-10'
  );
});
