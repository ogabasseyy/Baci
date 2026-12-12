import { render, screen } from '@testing-library/react';
import './page.ppr-shell.test-support';
import { expect, it, vi } from 'vitest';
import { OGABASSEY_TEMPLATE_ID } from '@/config/templates';
import { mockMerchant } from '@/lib/cached-data.test-utils';
import {
  baseMerchant,
  categorizedDetailedProduct,
  resolvePdpRsc,
} from './page.ppr-shell.test-fixtures';
import { resetPdpPprShellMocks } from './page.ppr-shell.test-support';
import { renderCategoryProductShell } from './render-category-product-shell';

it('starts a single detail read and returns the shell while details and selection are pending', async () => {
  resetPdpPprShellMocks();
  const loadProductResult = vi.fn(() => new Promise<never>(() => {}));
  const shell = await renderCategoryProductShell({
    slug: baseMerchant.slug,
    productSlug: categorizedDetailedProduct.slug,
    merchant: {
      ...mockMerchant,
      slug: baseMerchant.slug,
      template_id: OGABASSEY_TEMPLATE_ID,
    },
    product: {
      ...categorizedDetailedProduct,
      compare_at_price: undefined,
      status: 'active',
      condition: 'new',
      image: '',
      imageLarge: '',
      imageHint: '',
      gtin: '',
      mpn: '',
    },
    loadProductResult,
    searchParams: new Promise<never>(() => {}),
    preloadedProductResourceKeyPromise: Promise.resolve(null),
  });
  render(
    await resolvePdpRsc(shell, { pruneSkippedContent: true, skipContent: true })
  );
  expect(
    screen.getByRole('heading', {
      level: 1,
      name: categorizedDetailedProduct.name,
    })
  ).toBeInTheDocument();
  expect(loadProductResult).toHaveBeenCalledOnce();
});
