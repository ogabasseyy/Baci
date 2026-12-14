import { describe, expect, it } from 'vitest';
import type { MerchantData } from '@/hooks/merchant/types';
import {
  getOgabasseyBasePath,
  getOgabasseyLayoutStyle,
  shouldEnableOgabasseyGoogleStoreWidget,
  shouldHideOgabasseyFooterAd,
  shouldHideOgabasseyNavigation,
} from './storefront-layout-utils';

const baseMerchant: MerchantData = {
  id: 'merchant-1',
  user_id: 'user-1',
  business_name: 'Ogabassey',
  business_type: 'electronics',
  slug: 'ogabassey',
  custom_domain: 'ogabassey.com',
};

describe('storefront-layout-utils', () => {
  it('builds the storefront base path from the merchant slug for path-routed stores', () => {
    expect(getOgabasseyBasePath('ogabassey', 'path')).toBe('/ogabassey');
    expect(getOgabasseyBasePath(undefined, 'path')).toBe('/ogabassey');
  });

  it('returns an empty base path for domain-routed stores', () => {
    expect(getOgabasseyBasePath('ogabassey', 'domain')).toBe('');
  });

  it('enables the Google store widget for the Ogabassey storefront fallback case', () => {
    expect(shouldEnableOgabasseyGoogleStoreWidget(baseMerchant)).toBe(true);
  });

  it('respects explicit merchant widget preferences over the fallback domain check', () => {
    expect(
      shouldEnableOgabasseyGoogleStoreWidget({
        ...baseMerchant,
        feature_settings: {
          google_store_widget_enabled: false,
        },
      })
    ).toBe(false);
  });

  it('hides navigation for checkout and auth-like routes', () => {
    expect(shouldHideOgabasseyNavigation('/ogabassey/checkout')).toBe(true);
    expect(shouldHideOgabasseyNavigation('/ogabassey/account/login')).toBe(
      true
    );
    expect(shouldHideOgabasseyNavigation('/ogabassey/auth/reset')).toBe(true);
    expect(shouldHideOgabasseyNavigation('/ogabassey/products')).toBe(false);
    expect(shouldHideOgabasseyNavigation('/ogabassey/products', true)).toBe(
      true
    );
  });

  it('hides the footer ad slot on private transactional routes only', () => {
    expect(shouldHideOgabasseyFooterAd('/cart')).toBe(true);
    expect(shouldHideOgabasseyFooterAd('/ogabassey/cart')).toBe(true);
    expect(
      shouldHideOgabasseyFooterAd('/ogabassey/cart', '/ogabassey')
    ).toBe(true);
    expect(
      shouldHideOgabasseyFooterAd('/other-store/cart', '/other-store')
    ).toBe(true);
    expect(shouldHideOgabasseyFooterAd('/ogabassey.com/cart', '')).toBe(true);
    expect(
      shouldHideOgabasseyFooterAd(
        '/Ogabassey.COM/Account/Orders?tab=open',
        ''
      )
    ).toBe(true);
    expect(shouldHideOgabasseyFooterAd('/shop.example.com/checkout', '')).toBe(
      true
    );
    expect(shouldHideOgabasseyFooterAd('/account')).toBe(true);
    expect(shouldHideOgabasseyFooterAd('/orders/123')).toBe(true);
    expect(shouldHideOgabasseyFooterAd('/wallet')).toBe(true);
    expect(shouldHideOgabasseyFooterAd('/order-success')).toBe(true);
    expect(shouldHideOgabasseyFooterAd('/checkout')).toBe(true);
    expect(shouldHideOgabasseyFooterAd('/track-order')).toBe(true);
    expect(shouldHideOgabasseyFooterAd('/auth/login')).toBe(true);

    expect(shouldHideOgabasseyFooterAd('/')).toBe(false);
    expect(shouldHideOgabasseyFooterAd('/ogabassey.com', '')).toBe(false);
    expect(
      shouldHideOgabasseyFooterAd('/ogabassey.com/products/cart-organizer', '')
    ).toBe(false);
    expect(
      shouldHideOgabasseyFooterAd('/ogabassey.com/smartphones/iphone-16', '')
    ).toBe(false);
    expect(shouldHideOgabasseyFooterAd('/smartphones')).toBe(false);
    expect(shouldHideOgabasseyFooterAd('/smartphones/wallet-case')).toBe(
      false
    );
    expect(shouldHideOgabasseyFooterAd('/products/cart-organizer')).toBe(false);
    expect(
      shouldHideOgabasseyFooterAd('/ogabassey/products/cart-organizer')
    ).toBe(false);
    expect(shouldHideOgabasseyFooterAd(null)).toBe(false);
    expect(shouldHideOgabasseyFooterAd(undefined)).toBe(false);
  });

  it('builds the storefront style variables from merchant brand colors', () => {
    const style = getOgabasseyLayoutStyle({
      ...baseMerchant,
      brand_colors: {
        primary: '#111111',
        accent: '#eeeeee',
        background: '#ffffff',
      },
    }) as Record<string, string>;

    expect(style['--store-primary']).toBe('#111111');
    expect(style['--store-on-primary']).toBe('#FFFFFF');
    expect(style['--store-border']).toBe('rgba(17, 17, 17, 0.24)');
    expect(style['--store-accent']).toBe('#eeeeee');
    expect(style['--background']).toBe('0 0% 100%');
    expect(style['--foreground']).toBe('0 0% 0%');
  });

  it('falls back to the default storefront palette when merchant colors are absent', () => {
    const style = getOgabasseyLayoutStyle(undefined) as Record<string, string>;

    expect(style['--store-primary']).toBe('#d62027');
    expect(style['--store-on-primary']).toBe('#FFFFFF');
    expect(style['--store-border']).toBe('rgba(214, 32, 39, 0.24)');
    expect(style['--store-accent']).toBe('#d62027');
    expect(style['--background']).toBe('0 0% 100%');
    expect(style['--foreground']).toBe('240 10% 3.9%');
    expect(style['--card']).toBe('0 0% 100%');
    expect(style['--card-foreground']).toBe('240 10% 3.9%');
  });
});
