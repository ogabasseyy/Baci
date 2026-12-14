import { render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import { GiftCardProductLayout } from './gift-card-product-layout';

vi.mock('next/link', () => ({
  default: ({ children, href }: { children: ReactNode; href: string }) => (
    <a href={href}>{children}</a>
  ),
}));

it('shows artwork, region and checkout in the product layout', () => {
  render(
    <GiftCardProductLayout
      brand="PlayStation Store"
      denomination={10}
      image="/catalog/playstation.jpg"
      catalogHref="/gift-cards"
    >
      <button type="button">Get wallet price</button>
    </GiftCardProductLayout>
  );
  expect(
    screen.getByRole('heading', { name: 'PlayStation Store US $10 Gift Card' })
  ).toBeVisible();
  expect(
    screen.getByRole('img', { name: 'PlayStation Store US $10 Gift Card' })
  ).toBeVisible();
  expect(screen.getByText('United States')).toBeVisible();
  expect(
    screen.getByRole('button', { name: 'Get wallet price' })
  ).toBeVisible();
});

it('keeps checkout usable when the catalog has no artwork', () => {
  render(
    <GiftCardProductLayout
      brand="Xbox Live"
      denomination={10}
      image={null}
      catalogHref="/gift-cards"
    >
      <button type="button">Get current price</button>
    </GiftCardProductLayout>
  );
  expect(screen.queryByRole('img')).toBeNull();
  expect(
    screen.getByRole('link', { name: /Xbox Live redemption instructions/ })
  ).toHaveAttribute('href', 'https://redeem.microsoft.com/');
  expect(
    screen.getByRole('button', { name: 'Get current price' })
  ).toBeVisible();
});
