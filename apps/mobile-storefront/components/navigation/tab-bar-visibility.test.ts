import { describe, expect, it } from '@jest/globals';
import { shouldHideTabBarForRoute } from './tab-bar-visibility';

describe('shouldHideTabBarForRoute', () => {
  it.each<[string, boolean]>([
    ['cart', true],
    ['cart-tab', true],
    ['saved', false],
    ['', false],
  ])('handles route %j', (routeName, shouldHide) => {
    expect(shouldHideTabBarForRoute(routeName)).toBe(shouldHide);
  });
});
