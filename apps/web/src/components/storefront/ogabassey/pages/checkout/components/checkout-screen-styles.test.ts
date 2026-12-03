import { describe, expect, it } from 'vitest';
import { checkoutScreenStyles } from './checkout-screen-styles';

describe('checkout presentation states', () => {
  it('retains active steps and invalid fields within the theme', () => {
    expect(checkoutScreenStyles).toContain('[data-active="true"]');
    expect(checkoutScreenStyles).toContain('[aria-invalid="true"]');
    expect(checkoutScreenStyles).toContain('--checkout-accent');
  });

  it('keeps neutral theme overrides within content and header', () => {
    expect(checkoutScreenStyles).toContain(
      '.ogabassey-checkout-page :is(.ogabassey-checkout-page__content, .ogabassey-checkout-page__header) .text-store-primary'
    );
  });
});
