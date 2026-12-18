import { act, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  baseShellSnapshot,
  baseShellSnapshotWithoutCategories,
  getStorefrontShellSnapshot,
  getStorefrontShellSnapshotBase,
  ogabasseyLayoutProvidersEnabled,
  resetStorefrontLayoutTestState,
  StorefrontLayout,
  themeProviderDocumentScopes,
} from './layout.test-utils';

describe('storefront layout PPR shell chrome', () => {
  beforeEach(() => {
    resetStorefrontLayoutTestState();
  });

  it('exposes a main landmark on #main-content for native OgaBassey route sections without adding one to non-OgaBassey routes', async () => {
    vi.mocked(getStorefrontShellSnapshotBase).mockResolvedValue(
      baseShellSnapshotWithoutCategories
    );
    vi.mocked(getStorefrontShellSnapshot).mockResolvedValue(baseShellSnapshot);

    let unmount: () => void = () => undefined;
    const ui = StorefrontLayout({
      params: Promise.resolve({ slug: 'ogabassey.com' }),
      children: (
        <section>
          <h1>Galaxy S24 Ultra</h1>
        </section>
      ),
    });

    await act(async () => {
      ({ unmount } = render(ui));
      await Promise.resolve();
    });

    await waitFor(() => {
      expect(screen.getByRole('main')).toHaveAttribute('id', 'main-content');
    });

    const mainLandmark = screen.getByRole('main');
    expect(mainLandmark).toHaveClass('ogabassey-storefront-main');
    expect(mainLandmark).toContainElement(
      screen.getByRole('heading', { name: 'Galaxy S24 Ultra' })
    );

    unmount();

    const genericMerchant = {
      ...baseShellSnapshotWithoutCategories.merchant,
      slug: 'generic-store',
      custom_domain: undefined,
      template_id: 'modern',
    };
    vi.mocked(getStorefrontShellSnapshotBase).mockResolvedValue({
      ...baseShellSnapshotWithoutCategories,
      merchant: genericMerchant,
      routingMode: 'path',
      basePath: '/generic-store',
    });
    vi.mocked(getStorefrontShellSnapshot).mockResolvedValue({
      ...baseShellSnapshot,
      merchant: genericMerchant,
      routingMode: 'path',
      basePath: '/generic-store',
    });

    const genericUi = StorefrontLayout({
      params: Promise.resolve({ slug: 'generic-store' }),
      children: <main>Generic storefront body</main>,
    });

    await act(async () => {
      ({ unmount } = render(genericUi));
      await Promise.resolve();
    });

    await waitFor(() => {
      expect(themeProviderDocumentScopes.at(-1)).toBe(true);
    });

    expect(screen.getByRole('main')).toHaveTextContent(
      'Generic storefront body'
    );
    expect(ogabasseyLayoutProvidersEnabled.at(-1)).toBe(false);

    unmount();
  });

  it('enables OgabasseyLayoutProviders from resolved template_id for non-ogabassey identifiers', async () => {
    const customTemplateMerchant = {
      ...baseShellSnapshotWithoutCategories.merchant,
      slug: 'acme-gadgets',
      custom_domain: 'acme-gadgets.com',
      template_id: 'ogabassey',
    };
    vi.mocked(getStorefrontShellSnapshotBase).mockResolvedValue({
      ...baseShellSnapshotWithoutCategories,
      merchant: customTemplateMerchant,
      routingMode: 'domain',
      basePath: '',
    });
    vi.mocked(getStorefrontShellSnapshot).mockResolvedValue({
      ...baseShellSnapshot,
      merchant: customTemplateMerchant,
      routingMode: 'domain',
      basePath: '',
    });

    let unmount: () => void = () => undefined;
    const ui = StorefrontLayout({
      params: Promise.resolve({ slug: 'acme-gadgets.com' }),
      children: (
        <section>
          <h1>Acme Storefront</h1>
        </section>
      ),
    });

    await act(async () => {
      ({ unmount } = render(ui));
      await Promise.resolve();
    });

    await waitFor(() => {
      expect(ogabasseyLayoutProvidersEnabled.at(-1)).toBe(true);
    });

    unmount();
  });
});
