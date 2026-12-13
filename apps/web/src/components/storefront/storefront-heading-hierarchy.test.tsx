import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { render, waitFor } from '@testing-library/react';
import type { AnchorHTMLAttributes, ImgHTMLAttributes, ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CheckoutOrderDocuments } from '@/app/(storefront)/[slug]/(commerce)/checkout/success/checkout-order-documents';
import { WishListPageClient } from '@/app/(storefront)/[slug]/(commerce)/wishlist/wishlist-client';
import { StorefrontFooter } from '@/components/storefront/footer';
import { Hero } from '@/components/storefront/ogabassey/redesign/access-home-hero';
import { OwnershipSections } from '@/components/storefront/ogabassey/redesign/ownership-sections';

vi.mock('next/link', () => ({
  default: ({
    prefetch: _prefetch,
    children,
    ...props
  }: AnchorHTMLAttributes<HTMLAnchorElement> & {
    prefetch?: boolean;
    children?: ReactNode;
  }) => <a {...props}>{children}</a>,
}));

vi.mock('next/image', () => ({
  default: ({
    alt,
    fill: _fill,
    sizes: _sizes,
    src: _src,
  }: ImgHTMLAttributes<HTMLImageElement> & {
    fill?: boolean;
    sizes?: string;
  }) => <span role="img" aria-label={alt ?? ''} />,
}));

vi.mock('next/navigation', () => ({
  useParams: () => ({ slug: 'ogabassey' }),
}));

vi.mock('framer-motion', () => ({
  motion: {
    div: ({ children, ...props }: { children?: ReactNode }) => (
      <div {...props}>{children}</div>
    ),
  },
}));

vi.mock(
  '@/components/storefront/ogabassey/components/mobile-lcp-hero-image',
  () => ({
    MobileLcpHeroImage: ({ alt }: { alt: string; src: string }) => (
      <span role="img" aria-label={alt} />
    ),
  })
);

vi.mock('@/hooks/use-merchant-client', () => ({
  useMerchant: () => ({
    basePath: '/ogabassey',
    merchant: {
      business_name: 'Ogabassey',
      pages: { about: 'About', contact: 'Contact', faq: 'FAQ' },
      support_email: 'support@ogabassey.com',
      support_phone: '+2348000000000',
      business_address: 'Lagos',
    },
  }),
}));

vi.mock('@/lib/routes', () => ({
  asRoute: (value: string) => value,
}));

vi.mock('@/contexts/customer-auth-context', () => ({
  useCustomerAuth: () => ({
    customer: { email: 'shopper@example.com' },
    isAuthenticated: true,
  }),
}));

vi.mock('@/hooks/cart', () => ({
  useCart: () => ({ addToCart: vi.fn() }),
}));

vi.mock('@/hooks/use-currency', () => ({
  useCurrencyWithCountry: () => ({
    formatCurrency: (amount: number) => `₦${amount.toLocaleString('en-US')}`,
  }),
}));

vi.mock('@/hooks/use-toast', () => ({
  useToast: () => ({ toast: vi.fn() }),
}));

const MOCK_WISHLIST_ITEMS = [
  {
    id: 'wish-1',
    created_at: '2026-12-01T00:00:00Z',
    product_id: 'prod-1',
    products: {
      id: 'prod-1',
      name: 'iPhone 16 Pro Max',
      slug: 'iphone-16-pro-max',
      description: 'Flagship smartphone',
      price: 1_850_000,
      images: ['https://cdn.ogabassey.com/iphone16.jpg'],
      stock_quantity: 5,
      status: 'active',
      category: 'Smartphones',
      categories: { id: 'cat-1', name: 'Smartphones', slug: 'smartphones' },
    },
  },
];

function getHeadingSequence(container: HTMLElement): number[] {
  return Array.from(container.querySelectorAll('h1, h2, h3, h4, h5, h6')).map(
    (heading) => Number(heading.tagName.slice(1))
  );
}

function expectSequentialHeadings(container: HTMLElement): number[] {
  const levels = getHeadingSequence(container);
  expect(levels.length).toBeGreaterThanOrEqual(2);
  expect(levels[0]).toBe(1);
  expect(levels.filter((level) => level === 1)).toHaveLength(1);
  for (let i = 1; i < levels.length; i += 1) {
    expect(levels[i]).toBeLessThanOrEqual(levels[i - 1] + 1);
  }
  return levels;
}

describe('storefront composed heading hierarchy', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ items: MOCK_WISHLIST_ITEMS }),
      })
    );
  });

  it('maintains sequential headings across Hero, OwnershipSections, and StorefrontFooter in default mode', () => {
    const { container } = render(
      <>
        <main>
          <Hero slides={[]} basePath="/ogabassey" />
          <OwnershipSections basePath="/ogabassey" />
        </main>
        <StorefrontFooter />
      </>
    );

    const levels = expectSequentialHeadings(container);
    expect(levels).toContain(2);
    expect(levels).toContain(3);
  });

  it('maintains sequential headings across Hero (omitDocumentHeading), AccessBenefits, and StorefrontFooter', () => {
    const { container } = render(
      <>
        <main>
          <h1>Ogabassey — Phones, Laptops, Swaps &amp; Pay Small Small</h1>
          <Hero slides={[]} basePath="/ogabassey" omitDocumentHeading />
          <OwnershipSections basePath="/ogabassey" />
        </main>
        <StorefrontFooter />
      </>
    );

    const levels = expectSequentialHeadings(container);
    expect(levels[0]).toBe(1);
    expect(levels[1]).toBe(2);
  });

  it('renders sequential dynamic Title and ItemHeading levels in standalone and embedded Wishlist compositions', async () => {
    const standalone = render(
      <>
        <main>
          <WishListPageClient
            merchantCountry="NG"
            merchantPayoutCurrency="NGN"
          />
        </main>
        <StorefrontFooter />
      </>
    );

    await waitFor(() => {
      expect(standalone.container.textContent).toContain('iPhone 16 Pro Max');
    });
    const standaloneLevels = expectSequentialHeadings(standalone.container);
    expect(standaloneLevels).toContain(2);

    const embedded = render(
      <>
        <main>
          <h1>My Account</h1>
          <WishListPageClient
            embedded
            merchantCountry="NG"
            merchantPayoutCurrency="NGN"
          />
        </main>
        <StorefrontFooter />
      </>
    );

    await waitFor(() => {
      expect(embedded.container.textContent).toContain('iPhone 16 Pro Max');
    });
    const embeddedLevels = expectSequentialHeadings(embedded.container);
    expect(embeddedLevels).toContain(2);
    expect(embeddedLevels).toContain(3);
  });

  it('maintains sequential headings across CheckoutOrderDocuments and StorefrontFooter under a single h1', () => {
    const { container } = render(
      <>
        <main>
          <h1>Order Confirmed</h1>
          <CheckoutOrderDocuments
            isInvoice={false}
            getHref={(path) => `/ogabassey${path}`}
          />
        </main>
        <StorefrontFooter />
      </>
    );

    const levels = expectSequentialHeadings(container);
    expect(levels.slice(0, 2)).toEqual([1, 2]);
  });

  it('has no literal intra-file heading level skips across storefront TSX files (supplementing composed DOM tests above)', () => {
    const webSrcRoot = join(process.cwd(), 'src');
    const storefrontDirs = [
      join(webSrcRoot, 'app/(storefront)'),
      join(webSrcRoot, 'components/storefront'),
    ];
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const fullPath = join(dir, entry.name);
        if (entry.isDirectory()) {
          walk(fullPath);
        } else if (fullPath.endsWith('.tsx') && !fullPath.includes('.test.')) {
          files.push(fullPath);
        }
      }
    };
    for (const dir of storefrontDirs) {
      walk(dir);
    }

    const violations: string[] = [];
    // Static supplement scoped strictly to literal <h1>-<h6> tags within single
    // TSX files; dynamic heading components (Heading, Title, ItemHeading,
    // headingLevel props) are verified by the composed DOM tests above.
    for (const file of files) {
      const stripped = readFileSync(file, 'utf8')
        .replace(/\/\*[\s\S]*?\*\//g, (match) => match.replace(/[^\n]/g, ' '))
        .replace(/^\s*\/\/.*$/gm, '');
      const headings = [...stripped.matchAll(/<(h[1-6])(?:\s|>)/g)].map(
        (match) => ({
          level: Number(match[1].slice(1)),
          index: match.index ?? 0,
        })
      );
      if (
        file.endsWith('/page.tsx') &&
        headings.length > 0 &&
        headings[0].level > 1
      ) {
        const line = stripped.slice(0, headings[0].index).split('\n').length;
        violations.push(
          `${relative(webSrcRoot, file)}:${line} starts at h${headings[0].level} without preceding h1`
        );
      }
      for (let i = 1; i < headings.length; i += 1) {
        if (headings[i].level > headings[i - 1].level + 1) {
          const line = stripped.slice(0, headings[i].index).split('\n').length;
          violations.push(
            `${relative(webSrcRoot, file)}:${line} skips h${headings[i - 1].level} -> h${headings[i].level}`
          );
        }
      }
    }
    expect(violations).toEqual([]);
  });
});
