import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { CatalogJumiaWizard } from './catalog-jumia-wizard';

vi.mock('./gaming-selection-preview', () => ({
  GamingSelectionPreview: () => null,
}));
vi.mock('./jumia-mapping-draft-panel', () => ({
  JumiaMappingDraftPanel: () => <section aria-label="Mapping editor" />,
}));

const selected = {
  id: 'c4485970-8a52-4687-95d9-84984b37129f',
  shop_id: 'shop-b',
  shop_name: 'Shop B',
  country_code: 'NG',
  marketplace_key: 'ng-retail',
  is_active: true,
};
const other = {
  ...selected,
  id: '4033ff8a-a060-4dba-86d3-d78a622af097',
  shop_id: 'shop-a',
  shop_name: 'Shop A',
};
const props = {
  merchantId: 'synthetic-merchant',
  integrationId: selected.id,
  integrations: [other, selected],
  open: true,
  onClose: vi.fn(),
};

it('opens the selected shop rather than the first and forwards dismissal', async () => {
  const user = userEvent.setup();
  const onClose = vi.fn();
  render(<CatalogJumiaWizard {...props} onClose={onClose} />);
  expect(screen.getByText(/Shop shop-b/)).toBeVisible();
  expect(screen.getByRole('region', { name: 'Mapping editor' })).toBeVisible();
  await user.keyboard('{Escape}');
  expect(onClose).toHaveBeenCalledOnce();
});

it('keeps staging blocked if the selected shop disappears', () => {
  render(<CatalogJumiaWizard {...props} integrations={[other]} />);
  expect(screen.getByText(/connection is not eligible/)).toBeVisible();
  expect(screen.queryByRole('region', { name: 'Mapping editor' })).toBeNull();
});

it.each([
  { open: false },
  { merchantId: undefined },
  { integrationId: null },
])('does not mount the wizard without an active catalog selection: %o', (change) => {
  render(<CatalogJumiaWizard {...props} {...change} />);
  expect(screen.queryByRole('dialog')).toBeNull();
});
