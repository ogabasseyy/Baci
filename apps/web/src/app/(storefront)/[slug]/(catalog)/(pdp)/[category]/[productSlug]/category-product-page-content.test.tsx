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
