import './product-view-tracker.client.test-support';
import { render } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { OgabasseyPdpProductViewTracker } from './product-view-tracker.client';
import {
  loadTracker,
  mockUseMerchantSafe,
  productView,
} from './product-view-tracker.client.test-support';

describe('bugfix: ogabassey product page never reported product_view', () => {
  it('reports one product_view with the price currency supplied by the server', async () => {
    render(
      <OgabasseyPdpProductViewTracker
        currency="GHS"
        productId="prod-1"
        name="iPhone 15 Pro"
        price={1_250_000}
        category="Phones"
        loadTracker={loadTracker}
      />
    );

    await vi.waitFor(() => expect(productView).toHaveBeenCalledTimes(1));
    expect(productView).toHaveBeenCalledWith(
      'merchant-1',
      {
        id: 'prod-1',
        name: 'iPhone 15 Pro',
        price: 1_250_000,
        category: 'Phones',
      },
      'GHS'
    );
  });

  it('does not report again when the same product re-renders', async () => {
    const { rerender } = render(
      <OgabasseyPdpProductViewTracker
        currency="NGN"
        productId="prod-1"
        name="iPhone 15 Pro"
        price={1_250_000}
        loadTracker={loadTracker}
      />
    );
    await vi.waitFor(() => expect(productView).toHaveBeenCalledTimes(1));

    rerender(
      <OgabasseyPdpProductViewTracker
        currency="NGN"
        productId="prod-1"
        name="iPhone 15 Pro"
        price={1_250_000}
        loadTracker={loadTracker}
      />
    );
    await Promise.resolve();

    expect(productView).toHaveBeenCalledTimes(1);
  });

  it('reports again when the shopper moves to a different product', async () => {
    const { rerender } = render(
      <OgabasseyPdpProductViewTracker
        currency="NGN"
        productId="prod-1"
        name="iPhone 15 Pro"
        price={1_250_000}
        loadTracker={loadTracker}
      />
    );
    await vi.waitFor(() => expect(productView).toHaveBeenCalledTimes(1));

    rerender(
      <OgabasseyPdpProductViewTracker
        currency="NGN"
        productId="prod-2"
        name="Galaxy S24"
        price={950_000}
        loadTracker={loadTracker}
      />
    );

    await vi.waitFor(() => expect(productView).toHaveBeenCalledTimes(2));
    expect(productView).toHaveBeenLastCalledWith(
      'merchant-1',
      expect.objectContaining({ id: 'prod-2' }),
      'NGN'
    );
  });

  it('waits for prerender activation before reporting', async () => {
    Object.defineProperty(document, 'prerendering', {
      configurable: true,
      value: true,
    });
    try {
      render(
        <OgabasseyPdpProductViewTracker
          currency="NGN"
          productId="prod-1"
          name="iPhone 15 Pro"
          price={1_250_000}
          loadTracker={loadTracker}
        />
      );
      await Promise.resolve();
      expect(loadTracker).not.toHaveBeenCalled();

      Object.defineProperty(document, 'prerendering', {
        configurable: true,
        value: false,
      });
      document.dispatchEvent(new Event('prerenderingchange'));

      await vi.waitFor(() => expect(productView).toHaveBeenCalledTimes(1));
    } finally {
      Reflect.deleteProperty(document, 'prerendering');
    }
  });

  it('does nothing without a merchant', async () => {
    mockUseMerchantSafe.mockReturnValue(null);

    render(
      <OgabasseyPdpProductViewTracker
        currency="NGN"
        productId="prod-1"
        name="iPhone 15 Pro"
        price={1_250_000}
        loadTracker={loadTracker}
      />
    );
    await Promise.resolve();

    expect(loadTracker).not.toHaveBeenCalled();
  });
});
