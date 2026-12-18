import { render, screen } from '@testing-library/react';
import { resolvePdpRsc } from './page.ppr-shell.test-fixtures';
import { CategoryProductPage } from './page.ppr-shell.test-support';
import './page.ppr-shell.test-support';
import { expect, it } from 'vitest';
import { CategoryProductPageContent } from './category-product-page-content';
import {
  mockPermanentRedirect,
  resetPdpPprShellMocks,
} from './page.ppr-shell.test-support';

it('propagates a failed detail read without issuing a canonical redirect', async () => {
  resetPdpPprShellMocks();
  const error = new Error('detail read failed');
  await expect(
    CategoryProductPageContent({
      slug: 'teststore',
      searchParams: Promise.resolve({}),
      productResultPromise: Promise.reject(error),
    })
  ).rejects.toBe(error);
  expect(mockPermanentRedirect).not.toHaveBeenCalled();
});

it('keeps product details outside the interactive commerce provider', async () => {
  resetPdpPprShellMocks();
  render(
    await resolvePdpRsc(
      await CategoryProductPage({
        params: Promise.resolve({
          slug: 'teststore',
          category: 'laptops',
          productSlug: 'hp-laptop-14-ep0063nia',
        }),
        searchParams: Promise.resolve({}),
      })
    )
  );
  expect(screen.getByTestId('critical-commerce-provider')).not.toContainElement(
    screen.getByRole('region', { name: 'Product details' })
  );
});
