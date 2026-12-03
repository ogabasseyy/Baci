import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { StorefrontMerchantProvider } from '@/hooks/merchant/storefront-merchant-provider';
import type {
  MerchantData,
  StorefrontShellSnapshot,
} from '@/hooks/merchant/types';
import { useMerchantSafe } from '@/hooks/use-merchant-client';
import { CategoryPageMerchantFallbackProvider } from './category-page-merchant-fallback-provider';

const FALLBACK_MERCHANT: MerchantData = {
  id: 'merchant-1',
  user_id: '',
  business_name: 'OgaBassey',
  business_type: 'electronics',
  slug: 'ogabassey',
  country: 'NG',
  payout_currency: 'NGN',
};

const FULL_OUTER_MERCHANT: MerchantData = {
  ...FALLBACK_MERCHANT,
  support_email: 'support@ogabassey.com',
  template_id: 'ogabassey-v2',
  is_published: true,
  brand_colors: {
    primary: '#d62027',
    background: '#ffffff',
    accent: '#f87171',
  },
  feature_settings: {
    blog_enabled: true,
    pay_on_delivery_enabled: true,
  },
};

function ContextProbe() {
  const ctx = useMerchantSafe();
  return (
    <pre data-testid="context-probe">
      {JSON.stringify({
        loading: ctx?.loading ?? null,
        basePath: ctx?.basePath ?? null,
        routingMode: ctx?.routingMode ?? null,
        navCount: ctx?.navigationCategories.length ?? 0,
        merchant: ctx?.merchant ?? null,
      })}
    </pre>
  );
}

describe('CategoryPageMerchantFallbackProvider', () => {
  it('uses the minimal fallback slice while the outer shell bridge has not hydrated', () => {
    render(
      <StorefrontMerchantProvider loading shellSnapshot={null} slug="">
        <CategoryPageMerchantFallbackProvider
          fallbackMerchant={FALLBACK_MERCHANT}
          fallbackRoutingMode="path"
          fallbackSlug="ogabassey"
        >
          <ContextProbe />
        </CategoryPageMerchantFallbackProvider>
      </StorefrontMerchantProvider>
    );

    const parsed = JSON.parse(
      screen.getByTestId('context-probe').textContent ?? '{}'
    );
    expect(parsed).toEqual({
      loading: true,
      basePath: '/ogabassey',
      routingMode: 'path',
      navCount: 0,
      merchant: FALLBACK_MERCHANT,
    });
  });

  it('defers to the full outer shellSnapshot once the root layout bridge hydrates', () => {
    const outerSnapshot: StorefrontShellSnapshot = {
      merchant: FULL_OUTER_MERCHANT,
      routingMode: 'domain',
      basePath: '',
      navigationCategories: [{ name: 'Phones', slug: 'phones' }],
    };

    const { rerender } = render(
      <StorefrontMerchantProvider loading shellSnapshot={null} slug="">
        <CategoryPageMerchantFallbackProvider
          fallbackMerchant={FALLBACK_MERCHANT}
          fallbackRoutingMode="path"
          fallbackSlug="ogabassey"
        >
          <ContextProbe />
        </CategoryPageMerchantFallbackProvider>
      </StorefrontMerchantProvider>
    );

    rerender(
      <StorefrontMerchantProvider
        loading={false}
        shellSnapshot={outerSnapshot}
        slug="ogabassey"
      >
        <CategoryPageMerchantFallbackProvider
          fallbackMerchant={FALLBACK_MERCHANT}
          fallbackRoutingMode="path"
          fallbackSlug="ogabassey"
        >
          <ContextProbe />
        </CategoryPageMerchantFallbackProvider>
      </StorefrontMerchantProvider>
    );

    const parsed = JSON.parse(
      screen.getByTestId('context-probe').textContent ?? '{}'
    );
    expect(parsed).toEqual({
      loading: false,
      basePath: '',
      routingMode: 'domain',
      navCount: 1,
      merchant: FULL_OUTER_MERCHANT,
    });
  });

  it('defaults loading to false when rendered outside an outer StorefrontMerchantProvider', () => {
    render(
      <CategoryPageMerchantFallbackProvider
        fallbackMerchant={FALLBACK_MERCHANT}
        fallbackRoutingMode="path"
        fallbackSlug="ogabassey"
      >
        <ContextProbe />
      </CategoryPageMerchantFallbackProvider>
    );

    const parsed = JSON.parse(
      screen.getByTestId('context-probe').textContent ?? '{}'
    );
    expect(parsed).toEqual({
      loading: false,
      basePath: '/ogabassey',
      routingMode: 'path',
      navCount: 0,
      merchant: FALLBACK_MERCHANT,
    });
  });
});
