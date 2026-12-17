import { render, screen, within } from '@testing-library/react';
import { expect, it } from 'vitest';
import { STOREFRONT_PRODUCTS_PER_PAGE } from '@/lib/storefront-pagination';
import { CategoryPriceGuide } from './category-price-guide';

function phone(id: number, manage_stock = false, stock = 0) {
  return {
    id,
    manage_stock,
    stock,
    slug: `phone-${id}`,
    name: `Phone ${id}`,
    category_slug: 'smartphones',
    description: '',
    image: '',
    price: 'compact',
    rawPrice: id * 100000,
  };
}
const props = {
  merchantSlug: 'ogabassey',
  currencyCode: 'NGN',
  categoryName: 'Smartphones',
  categoryPageProducts: [phone(1), phone(2, true, 1), phone(3, true)],
  currentPage: 1,
  filtered: false,
  baseUrl: 'https://ogabassey.com',
};
it.each([
  { merchantSlug: 'other' },
  { currencyCode: 'USD' },
  { currentPage: 2 },
  { filtered: true },
  { failed: true },
])('skips an ineligible category %j', (override) => {
  expect(
    render(<CategoryPriceGuide {...props} {...override} />).container
  ).toBeEmptyDOMElement();
});
it('uses raw prices, retains unlimited inventory and excludes depleted tracked stock', () => {
  render(<CategoryPriceGuide {...props} />);
  const table = within(screen.getByRole('table'));
  expect(table.getByRole('link', { name: 'Phone 1' })).toHaveAttribute(
    'href',
    'https://ogabassey.com/smartphones/phone-1'
  );
  expect(table.getByText('₦100,000')).toBeInTheDocument();
  expect(table.getByText('Phone 2')).toBeInTheDocument();
  expect(table.queryByText('Phone 3')).toBeNull();
});
it('limits the comparison to the first page before sorting', () => {
  const products = Array.from(
    { length: STOREFRONT_PRODUCTS_PER_PAGE + 1 },
    (_, i) => phone(STOREFRONT_PRODUCTS_PER_PAGE + 1 - i)
  );
  render(<CategoryPriceGuide {...props} categoryPageProducts={products} />);
  expect(screen.getAllByRole('rowheader')).toHaveLength(
    STOREFRONT_PRODUCTS_PER_PAGE
  );
  expect(screen.queryByText('Phone 1')).toBeNull();
});
