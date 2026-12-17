import { render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { PublishProductsDialog } from './publish-products-dialog';

vi.mock('./gaming-selection-preview', () => ({
  GamingSelectionPreview: ({ integrationId }: { integrationId: string }) => (
    <section aria-label="Gaming selection preview">{integrationId}</section>
  ),
}));
vi.mock('./jumia-mapping-draft-panel', () => ({
  JumiaMappingDraftPanel: ({ integrationId }: { integrationId: string }) => (
    <section aria-label="Jumia mapping draft">{integrationId}</section>
  ),
}));

const integrationId = 'c4485970-8a52-4687-95d9-84984b37129f';
const connected = {
  id: integrationId,
  shop_id: 'shop-a',
  country_code: 'NG',
  marketplace_key: 'ng-retail',
  is_active: true,
};
const props = {
  merchantId: 'synthetic-merchant',
  integrationId,
  connection: connected,
  open: true,
  onOpenChange: vi.fn(),
};

it('shows a scrollable batch wizard with no direct-submit publisher', () => {
  render(<PublishProductsDialog {...props} />);
  expect(
    screen.getByRole('dialog', { name: 'Prepare a Jumia batch' })
  ).toHaveClass('max-h-[calc(100dvh-2rem)]', 'overflow-y-auto');
  expect(
    screen.getByRole('region', { name: 'Jumia mapping draft' })
  ).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Submit products' })).toBeNull();
  expect(
    screen.queryByPlaceholderText('Search your active products')
  ).toBeNull();
});

it('preserves the frozen preview while replacing the mapping editor on a shop change', () => {
  const { rerender } = render(<PublishProductsDialog {...props} />);
  const preview = screen.getByRole('region', {
    name: 'Gaming selection preview',
  });
  const mapping = screen.getByRole('region', { name: 'Jumia mapping draft' });
  rerender(
    <PublishProductsDialog
      {...props}
      connection={{ ...connected, shop_id: 'shop-b' }}
    />
  );
  expect(screen.getByRole('region', { name: 'Gaming selection preview' })).toBe(
    preview
  );
  expect(screen.getByRole('region', { name: 'Jumia mapping draft' })).not.toBe(
    mapping
  );
  expect(screen.getByText(/Shop shop-b/)).toBeVisible();
});

it('does not mount the mapping editor outside Nigeria', () => {
  render(
    <PublishProductsDialog
      {...props}
      connection={{ ...connected, country_code: 'KE' }}
    />
  );
  expect(
    screen.queryByRole('region', { name: 'Jumia mapping draft' })
  ).toBeNull();
});

it('discloses a shared OAuth destination hold before collecting mapping edits', () => {
  render(
    <PublishProductsDialog
      {...props}
      connection={{
        id: props.integrationId,
        shop_id: 'shop-a',
        country_code: 'NG',
        marketplace_key: 'oauth',
        is_active: true,
      }}
    />
  );
  expect(screen.getByText(/shared OAuth/)).toBeVisible();
  expect(
    screen.queryByRole('region', { name: 'Jumia mapping draft' })
  ).toBeNull();
});
