import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ListingPriceGuide } from './listing-price-guide';

const pixel = {
  id: 'a',
  slug: 'pixel-8',
  name: 'Google Pixel 8',
  price: 340000,
  condition: 'Used',
  category_slug: 'smartphones',
  availability: 'InStock' as const,
  product_key_specs: { ram_gb: 8, storage_gb: 128 },
};
const other = {
  ...pixel,
  id: 'b',
  slug: 'pixel-9',
  name: 'Google Pixel 9',
  price: 510000,
  condition: 'New',
};
const props = {
  label: 'Google Pixel',
  prefix: '/ogabassey',
  products: [other, pixel],
};
describe('Listing price guide', () => {
  it('orders real prices without changing cards and links to the product', () => {
    render(<ListingPriceGuide {...props} />);
    const row = within(screen.getAllByRole('row')[1]);
    expect(row.getByRole('link', { name: pixel.name })).toHaveAttribute(
      'href',
      '/ogabassey/smartphones/pixel-8'
    );
    expect(row.getByText(/8 GB RAM/)).toHaveTextContent('128 GB');
    expect(props.products[0]).toBe(other);
    expect(
      screen.getByText(/Listed prices.*₦340,000 to ₦510,000/)
    ).toBeTruthy();
  });
  it('omits sparse, invalid, duplicate and unavailable offers', () => {
    const { container } = render(
      <ListingPriceGuide
        {...props}
        products={[
          pixel,
          pixel,
          { ...other, price: Number.NaN },
          { ...other, price: 0 },
          { ...other, availability: 'OutOfStock' },
        ]}
      />
    );
    expect(container).toBeEmptyDOMElement();
  });
  it('separates Redmi from other Xiaomi models without creating a second route', () => {
    render(
      <ListingPriceGuide
        {...props}
        redmi
        products={[
          { ...pixel, name: 'Redmi Note 15' },
          { ...other, name: 'Xiaomi 15T' },
        ]}
      />
    );
    expect(screen.getByRole('link', { name: /Redmi prices/ })).toHaveAttribute(
      'href',
      '#redmi-prices'
    );
    expect(
      within(screen.getByRole('table', { name: /Redmi phones/ })).queryByText(
        'Xiaomi 15T'
      )
    ).toBeNull();
  });
});

it('does not pair a multi-condition starting price with parent specs', () => {
  render(
    <ListingPriceGuide
      {...props}
      products={[{ ...pixel, has_condition_offers: true }, other]}
    />
  );
  const row = screen.getAllByRole('row')[1];
  expect(row).toHaveTextContent('Compare conditions');
  expect(row).not.toHaveTextContent('GB RAM');
});
it('keeps ties together and links every budget to a table', () => {
  render(
    <ListingPriceGuide
      {...props}
      products={Array.from({ length: 14 }, (_, i) => ({
        ...pixel,
        id: String(i),
        slug: `pixel-${i}`,
        price: i < 8 ? 50000 : 120000,
      }))}
    />
  );
  const links = within(screen.getByRole('navigation')).getAllByRole('link');
  expect(links).toHaveLength(2);
  for (const link of links)
    expect(
      document.getElementById(link.getAttribute('href')?.slice(1) ?? '')
    ).toContainElement(screen.getAllByRole('table')[links.indexOf(link)]);
});

it('keeps repeated row styling out of the server response', () => {
  const { container } = render(<ListingPriceGuide {...props} />);
  expect(container.querySelectorAll('tbody [class]').length).toBe(0);
  expect(screen.getAllByRole('rowheader')).toHaveLength(2);
});
