import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { BlogContextualCommerceCallout } from './BlogContextualCommerceCallout';

describe('BlogContextualCommerceCallout', () => {
  it('renders IMEI checker, Swap trade-in, and Repairs links on Ogabassey phone battery/repair guides', () => {
    render(
      <BlogContextualCommerceCallout
        basePath="/ogabassey"
        category="Smartphones"
        enabled={true}
        slug="used-iphone-battery-health-guide"
        title="How to Check Used iPhone Battery Health Before Buying"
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

  it('renders IMEI and Swap without Repair on general phone display reviews', () => {
    render(
      <BlogContextualCommerceCallout
        basePath=""
        category="Smartphones"
        enabled={true}
        slug="samsung-galaxy-s25-display-review"
        title="Samsung Galaxy S25 Display & Camera Water Resistance Review"
      />
    );

    expect(
      screen.getByRole('link', { name: /Check IMEI & Lock Status/i })
    ).toHaveAttribute('href', '/imei-check');
    expect(
      screen.getByRole('link', { name: /Swap or Trade In Your Device/i })
    ).toHaveAttribute('href', '/swap');
    expect(
      screen.queryByRole('link', { name: /Book Certified Repair/i })
    ).not.toBeInTheDocument();
  });

  it('renders Swap without phone-only IMEI link on laptop buying guides', () => {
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

  it('renders nothing on unrelated software/industry news or non-Ogabassey merchants', () => {
    const { container: newsContainer } = render(
      <BlogContextualCommerceCallout
        basePath="/ogabassey"
        category="Tech News"
        enabled={true}
        slug="openai-developer-api-pricing-announcement"
        title="OpenAI Announces New Cloud API Pricing Tiers"
      />
    );
    expect(newsContainer).toBeEmptyDOMElement();

    const { container: softwareUpgradeContainer } = render(
      <BlogContextualCommerceCallout
        basePath="/ogabassey"
        category="Buying Guides"
        enabled={true}
        slug="cloud-crm-software-upgrade-swap-guide"
        title="How to Upgrade and Swap Your Cloud CRM Software"
      />
    );
    expect(softwareUpgradeContainer).toBeEmptyDOMElement();

    const { container: otherStoreContainer } = render(
      <BlogContextualCommerceCallout
        basePath="/other-store"
        category="Smartphones"
        enabled={false}
        slug="iphone-guide"
        title="iPhone Guide"
      />
    );
    expect(otherStoreContainer).toBeEmptyDOMElement();
  });
});
