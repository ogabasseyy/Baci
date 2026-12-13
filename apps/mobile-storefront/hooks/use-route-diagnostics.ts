import * as Sentry from '@sentry/react-native';
import { useSegments } from 'expo-router';
import { useEffect, useRef } from 'react';
import { trackScreen } from '@/services/analytics-core';

/** File-system route patterns exclude customer IDs, slugs and search params. */
export function useRouteDiagnostics(): void {
  const route = `/${useSegments().join('/')}`;
  const previousRoute = useRef<string | undefined>(undefined);

  useEffect(() => {
    if (previousRoute.current === route) return;
    const from = previousRoute.current;
    previousRoute.current = route;
    const category =
      route === '/cart'
        ? 'cart'
        : route === '/(tabs)/cart-tab'
          ? 'cart_tab'
          : ['/', '/(tabs)', '/(tabs)/index'].includes(route)
            ? 'home'
            : 'other';
    console.info('[StartupRoute]', 'route', category);
    try {
      Sentry.setTag('route', route);
      Sentry.addBreadcrumb({
        category: 'navigation',
        message: 'route_changed',
        level: 'info',
        data: { ...(from ? { from } : {}), to: route },
      });
    } catch {
      // Navigation must still work when the native SDK is unavailable.
    }
    try {
      trackScreen(route, from ? { previous_screen: from } : undefined);
    } catch {
      // Analytics screen capture is best-effort and must never interrupt navigation.
    }
  }, [route]);
}
