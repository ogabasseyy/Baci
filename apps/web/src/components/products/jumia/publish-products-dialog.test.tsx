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

const props = {
  merchantId: 'synthetic-merchant',
  integrationId: 'synthetic-integration',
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
  rerender(<PublishProductsDialog {...props} integrationId="another-shop" />);
  expect(screen.getByRole('region', { name: 'Gaming selection preview' })).toBe(
    preview
  );
  expect(screen.getByRole('region', { name: 'Jumia mapping draft' })).not.toBe(
    mapping
  );
  expect(preview).toHaveTextContent('another-shop');
});

it('does not mount the mapping editor outside Nigeria', () => {
  render(<PublishProductsDialog {...props} countryCode="KE" />);
  expect(
    screen.queryByRole('region', { name: 'Jumia mapping draft' })
  ).toBeNull();
});
