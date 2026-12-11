import { render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { MerchantData } from '@/hooks/merchant/types';
import type { Product } from '@/lib/products';
import { DefaultProductPageClientEntry } from './default-product-page-client-entry';
import type { DefaultProductPageClientShellProps } from './default-product-page-client-shell';

const shellSpy = vi.fn<(props: DefaultProductPageClientShellProps) => void>();

vi.mock('./default-product-page-client-shell', () => ({
  DefaultProductPageClientShell: (
    props: DefaultProductPageClientShellProps
  ) => {
    shellSpy(props);
    return (
      <div data-testid="client-shell" data-product-id={props.product.id}>
        {props.semanticSections}
      </div>
    );
  },
}));

describe('DefaultProductPageClientEntry', () => {
  const product = { id: 'prod-1', name: 'Pixel Phone' } as Product;
  const merchant = { id: 'm-1', slug: 'acme' } as MerchantData;

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('lazy-loads DefaultProductPageClientShell and forwards all props', async () => {
    render(
      <DefaultProductPageClientEntry
        merchant={merchant}
        product={product}
        routingMode="domain"
        semanticSections={<section data-testid="semantic">Specs</section>}
        storeSlug="acme"
      />
    );

    await waitFor(() => {
      expect(screen.getByTestId('client-shell')).toBeInTheDocument();
    });

    expect(shellSpy).toHaveBeenCalledTimes(1);
    expect(shellSpy.mock.calls[0]?.[0]).toMatchObject({
      merchant,
      product,
      routingMode: 'domain',
      storeSlug: 'acme',
    });
    expect(screen.getByTestId('semantic')).toHaveTextContent('Specs');
  });

  it('works when optional merchant props are omitted', async () => {
    render(
      <DefaultProductPageClientEntry
        product={product}
        semanticSections={
          <section data-testid="semantic-min">Fallback</section>
        }
      />
    );

    await waitFor(() => {
      expect(screen.getByTestId('client-shell')).toHaveAttribute(
        'data-product-id',
        'prod-1'
      );
    });
    expect(shellSpy.mock.calls[0]?.[0].merchant).toBeUndefined();
  });
});
