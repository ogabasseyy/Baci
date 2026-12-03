import { render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { BlogContextualCommerceCallout } from './BlogContextualCommerceCallout';

vi.mock('next/link', () => ({
  default: ({ children, href }: { children: ReactNode; href: string }) => (
    <a href={href}>{children}</a>
  ),
}));

describe('BlogContextualCommerceCallout', () => {
  it('renders IMEI checker, Swap trade-in, and Repairs links on Ogabassey phone/battery guides', () => {
    render(
      <BlogContextualCommerceCallout
        basePath="/ogabassey"
        category="Smartphones"
        enabled={true}
        slug="the-ultimate-checklist-for-buying-a-used-iphone-in-2025"
        title="The Ultimate Checklist for Buying a Used iPhone (Battery & Carrier Check)"
      />
    );

    expect(
      screen.getByRole('link', { name: /Check IMEI & Lock Status/i })
    ).toHaveAttribute('href', '/ogabassey/imei-check');
    expect(
      screen.getByRole('link', { name: /Swap or Trade In Your Device/i })
    ).toHaveAttribute('href', '/ogabassey/swap');
    expect(
      screen.getByRole('link', { name: /Book Certified Repair/i })
    ).toHaveAttribute('href', '/ogabassey/repairs');
  });

  it('renders Swap and All Products links on laptop/gaming buying guides without phone-only IMEI link', () => {
    render(
      <BlogContextualCommerceCallout
        basePath=""
        category="Laptops"
        enabled={true}
        slug="macbook-pro-m6-buying-guide"
        title="MacBook Pro M6 Buying Guide"
      />
    );

    expect(
      screen.queryByRole('link', { name: /Check IMEI/i })
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: /Swap or Trade In Your Device/i })
    ).toHaveAttribute('href', '/swap');
  });

  it('renders nothing when disabled for non-Ogabassey merchants', () => {
    const { container } = render(
      <BlogContextualCommerceCallout
        basePath="/other-store"
        category="Smartphones"
        enabled={false}
        slug="iphone-guide"
        title="iPhone Guide"
      />
    );

    expect(container).toBeEmptyDOMElement();
  });
});
