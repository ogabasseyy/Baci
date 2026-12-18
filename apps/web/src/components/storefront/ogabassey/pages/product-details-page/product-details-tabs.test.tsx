import { fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type { NormalizedProductDetails } from './product-details-helpers';
import { ProductDetailsTabs } from './product-details-tabs';
import type { ProductDetailsActiveTab } from './use-product-details-state';

const mockReviewsSection = vi.hoisted(() => vi.fn());

vi.mock('@/components/storefront/reviews-section', () => ({
  ReviewsSection: (props: {
    productId: string;
    productName: string;
    className?: string;
  }) => {
    mockReviewsSection(props);
    return (
      <section id="reviews" data-testid="live-reviews-section">
        <h2>Customer Reviews</h2>
        <span>Reviews for {props.productName}</span>
      </section>
    );
  },
}));

function buildDescriptionSlot(html: string): ReactNode {
  return (
    <div className="ogabassey-pdp-tabs__rich-text">
      {html.replace(/<[^>]+>/g, '')}
    </div>
  );
}

function buildProductData(
  overrides: Partial<NormalizedProductDetails> = {}
): NormalizedProductDetails {
  return {
    id: 'prod-1',
    name: 'Test Product',
    slug: 'test-product',
    price: '₦10,000',
    rawPrice: 10000,
    image: 'https://example.com/img.jpg',
    images: ['https://example.com/img.jpg'],
    description: '<p>This is the product description.</p>',
    brand: 'TestBrand',
    condition: 'new',
    rating: 4,
    reviewCount: 12,
    specs: [
      { label: 'Color', value: 'Black' },
      { label: 'Weight', value: '200g' },
    ],
    detailedSpecs: [
      {
        category: 'General',
        items: [
          { label: 'Brand', value: 'TestBrand' },
          { label: 'Condition', value: 'New' },
        ],
      },
    ],
    colors: [],
    colorImages: {},
    storage: ['128GB'],
    platforms: [],
    displaySize: '6.1 inches',
    ram: '8GB',
    ...overrides,
  };
}

function renderTabs(
  activeTab: ProductDetailsActiveTab = 'description',
  overrides: Partial<NormalizedProductDetails> = {},
  descriptionSlot?: ReactNode
) {
  const onSelectTab = vi.fn();
  const productData = buildProductData(overrides);
  const slot = descriptionSlot ?? buildDescriptionSlot(productData.description);

  render(
    <ProductDetailsTabs
      activeTab={activeTab}
      descriptionSlot={slot}
      normalizedReviewRatingWidth="80%"
      onSelectTab={onSelectTab}
      productData={productData}
      storeSlug="test-store"
    />
  );

  return { onSelectTab, productData };
}

describe('ProductDetailsTabs — tab list', () => {
  it('renders all four tab buttons and reflects reviewCount', () => {
    renderTabs('description', { reviewCount: 42 });

    expect(
      screen.getByRole('tab', { name: 'Description' })
    ).toBeInTheDocument();
    expect(
      screen.getByRole('tab', { name: 'Specifications' })
    ).toBeInTheDocument();
    expect(
      screen.getByRole('tab', { name: 'Reviews (42)' })
    ).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /compare/i })).toBeInTheDocument();
  });

  it('marks the active tab aria-selected=true and calls onSelectTab on click', () => {
    const { onSelectTab } = renderTabs('specs');

    expect(
      screen.getByRole('tab', { name: 'Specifications' })
    ).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tab', { name: 'Description' })).toHaveAttribute(
      'aria-selected',
      'false'
    );

    fireEvent.click(screen.getByRole('tab', { name: 'Reviews (12)' }));
    expect(onSelectTab).toHaveBeenCalledWith('reviews');
  });
});

describe('ProductDetailsTabs — description tab panel', () => {
  it('renders the server-composed description slot and Key Highlights', () => {
    renderTabs(
      'description',
      {},
      <p>Great product with long battery life.</p>
    );

    expect(
      screen.getByRole('tabpanel', { name: 'Description' })
    ).toBeInTheDocument();
    expect(
      screen.getByText('Great product with long battery life.')
    ).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { name: 'Key Highlights' })
    ).toBeInTheDocument();
    expect(screen.getByText('Color:')).toBeInTheDocument();
    expect(screen.getByText('Black')).toBeInTheDocument();
  });

  it('renders product field fallbacks in Key Highlights when specs array is empty', () => {
    renderTabs('description', {
      specs: [],
      displaySize: '6.7 inches',
      ram: '12GB',
      storage: ['256GB'],
      condition: 'open_box',
      brand: 'Samsung',
    });

    expect(screen.getByText('6.7 inches Display')).toBeInTheDocument();
    expect(screen.getByText('12GB RAM')).toBeInTheDocument();
    expect(screen.getByText('256GB Storage')).toBeInTheDocument();
    expect(screen.getByText('Condition: Open Box')).toBeInTheDocument();
    expect(screen.getByText('Samsung Official Warranty')).toBeInTheDocument();
  });
});

describe('ProductDetailsTabs — specs tab panel', () => {
  it('renders detailed spec categories and items when activeTab is "specs"', () => {
    renderTabs('specs', {
      detailedSpecs: [
        {
          category: 'Display',
          items: [{ label: 'Resolution', value: '2532 x 1170' }],
        },
      ],
    });

    expect(
      screen.getByRole('tabpanel', { name: 'Specifications' })
    ).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { name: 'Display', level: 3 })
    ).toBeInTheDocument();
    expect(screen.getByText('Resolution')).toBeInTheDocument();
    expect(screen.getByText('2532 x 1170')).toBeInTheDocument();
  });
});

describe('ProductDetailsTabs — reviews tab panel', () => {
  it('mounts the live ReviewsSection inside the reviews tabpanel', async () => {
    mockReviewsSection.mockClear();
    renderTabs('reviews', { id: 'prod-99', name: 'iPhone 13 Pro' });

    expect(
      screen.getByRole('tabpanel', { name: /reviews/i })
    ).toBeInTheDocument();
    expect(
      await screen.findByTestId('live-reviews-section')
    ).toBeInTheDocument();
    expect(mockReviewsSection).toHaveBeenCalledWith(
      expect.objectContaining({
        productId: 'prod-99',
        productName: 'iPhone 13 Pro',
      })
    );
  });

  it('keeps #reviews anchor on the tabs container when description tab is active', () => {
    renderTabs('description');
    expect(document.getElementById('reviews')).not.toBeNull();
  });
});
