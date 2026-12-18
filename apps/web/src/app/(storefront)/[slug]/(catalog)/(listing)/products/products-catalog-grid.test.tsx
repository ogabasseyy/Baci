import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { getCachedStorefrontProductIndex } from '@/lib/cached-storefront-product-index';
import { ProductsCatalogGrid } from './products-catalog-grid';

type GridProducts = Awaited<
  ReturnType<typeof getCachedStorefrontProductIndex>
>['products'];

interface MockCardProps {
  formattedPrice: string;
  pathPrefix: string;
  imagePriority?: boolean;
  imageLoading?: 'eager' | 'lazy';
  posInSet?: number;
  setSize?: number;
  product: GridProducts[number];
}

const mockCardSpy = vi.fn<(props: MockCardProps) => void>();

vi.mock('./product-index-card', () => ({
  ProductIndexCard: (props: MockCardProps) => {
    mockCardSpy(props);
    return (
      <article data-testid={`product-card-${props.product.id}`}>
        <span>{props.product.name}</span>
        <span>{props.formattedPrice}</span>
      </article>
    );
  },
}));

function makeProduct(index: number): GridProducts[number] {
  return {
    id: `prod-${index}`,
    name: `Product ${index}`,
    slug: `product-${index}`,
    price: 100 * (index + 1),
  } as GridProducts[number];
}

describe('ProductsCatalogGrid', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders accessible group landmarks and prioritizes first-screen images when enabled', () => {
    const products = [0, 1, 2, 3, 4].map(makeProduct);

    render(
      <ProductsCatalogGrid
        formatPrice={(price) => `NGN ${price}`}
        pathPrefix="/ogabassey"
        prioritizeFirstImage
        products={products}
        rangeStart={13}
        totalCount={48}
      />
    );

    expect(
      screen.getByRole('heading', { name: 'Product Catalog' })
    ).toBeInTheDocument();
    expect(
      screen.getByRole('group', { name: 'Product Catalog' })
    ).toBeInTheDocument();

    expect(mockCardSpy).toHaveBeenCalledTimes(5);
    expect(mockCardSpy.mock.calls[0]?.[0]).toMatchObject({
      formattedPrice: 'NGN 100',
      pathPrefix: '/ogabassey',
      imagePriority: true,
      imageLoading: 'eager',
      posInSet: 13,
      setSize: 48,
    });
    expect(mockCardSpy.mock.calls[1]?.[0]).toMatchObject({
      imagePriority: false,
      imageLoading: 'eager',
      posInSet: 14,
    });
    expect(mockCardSpy.mock.calls[2]?.[0]).toMatchObject({
      imagePriority: false,
      imageLoading: undefined,
      posInSet: 15,
    });
    expect(mockCardSpy.mock.calls[3]?.[0]).toMatchObject({
      imagePriority: false,
      imageLoading: undefined,
      posInSet: 16,
    });
    expect(mockCardSpy.mock.calls[4]?.[0]).toMatchObject({
      imagePriority: false,
      imageLoading: undefined,
      posInSet: 17,
    });
  });

  it('disables image priority and eager loading when prioritizeFirstImage is false', () => {
    const products = [0, 1].map(makeProduct);

    render(
      <ProductsCatalogGrid
        formatPrice={(price) => `$${price}`}
        pathPrefix=""
        prioritizeFirstImage={false}
        products={products}
        rangeStart={1}
        totalCount={2}
      />
    );

    expect(mockCardSpy.mock.calls[0]?.[0]).toMatchObject({
      imagePriority: false,
      imageLoading: undefined,
      posInSet: 1,
      setSize: 2,
    });
    expect(mockCardSpy.mock.calls[1]?.[0]).toMatchObject({
      imagePriority: false,
      imageLoading: undefined,
      posInSet: 2,
      setSize: 2,
    });
  });

  it('renders an empty group container when products array is empty', () => {
    render(
      <ProductsCatalogGrid
        formatPrice={(price) => `$${price}`}
        pathPrefix=""
        prioritizeFirstImage
        products={[]}
        rangeStart={1}
        totalCount={0}
      />
    );

    const group = screen.getByRole('group', { name: 'Product Catalog' });
    expect(group).toBeEmptyDOMElement();
    expect(mockCardSpy).not.toHaveBeenCalled();
  });
});
