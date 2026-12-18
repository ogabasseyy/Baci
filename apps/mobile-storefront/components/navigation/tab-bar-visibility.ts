export function shouldHideTabBarForRoute(routeName: string): boolean {
  return routeName === 'cart' || routeName === 'cart-tab';
}
