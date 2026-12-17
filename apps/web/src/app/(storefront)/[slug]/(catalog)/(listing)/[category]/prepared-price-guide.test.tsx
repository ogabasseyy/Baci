import { render, screen, within } from '@testing-library/react';
import { expect, it } from 'vitest';
import { PreparedPriceGuide } from './prepared-price-guide';
import type { Listing } from './price-guide-rows';

const phone: Listing = {
  id: 'a',
  slug: 'pixel-8',
  name: 'Pixel 8',
  category_slug: 'smartphones',
  condition: 'New',
  availability: 'InStock',
  price: 300000,
  product_key_specs: { ram_gb: 8, storage_gb: 128 },
};
const props = { prefix: '', label: 'Google Pixel' };
it('omits the comparison for fewer than two products', () => {
  const view = render(<PreparedPriceGuide {...props} products={[]} />);
  expect(view.container).toBeEmptyDOMElement();
  view.rerender(<PreparedPriceGuide {...props} products={[phone]} />);
  expect(view.container).toBeEmptyDOMElement();
});
it('avoids advertising parent specs at the variant starting price', () => {
  render(
    <PreparedPriceGuide
      {...props}
      products={[
        { ...phone, has_variants: true },
        { ...phone, id: 'b', slug: 'pixel-9', name: 'Pixel 9', price: 400000 },
      ]}
    />
  );
  expect(
    screen.getByRole('button', { name: 'Show floating controls' })
  ).toBeInTheDocument();
  const [first, second] = screen.getAllByRole('rowheader');
  expect(first).toHaveTextContent('Compare configurations');
  expect(first).not.toHaveTextContent('GB');
  expect(second).toHaveTextContent('8 GB RAM · 128 GB storage');
  expect(within(first).getByRole('link')).toHaveAttribute(
    'href',
    '/smartphones/pixel-8'
  );
});
