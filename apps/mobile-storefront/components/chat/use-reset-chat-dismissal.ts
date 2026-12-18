import { useEffect, useRef } from 'react';
export function useResetChatDismissal(
  pathname: string | null,
  resetChatDismissal: () => void
) {
  const previousPathnameRef = useRef<string | null>(null);
  const isHomeRoute =
    pathname === '/' || pathname === '/(tabs)' || pathname === '/(tabs)/';

  useEffect(() => {
    const previousPathname = previousPathnameRef.current;
    const wasHomeRoute =
      previousPathname === '/' ||
      previousPathname === '/(tabs)' ||
      previousPathname === '/(tabs)/';

    if (isHomeRoute && previousPathname !== null && !wasHomeRoute) {
      resetChatDismissal();
    }

    previousPathnameRef.current = pathname ?? null;
  }, [isHomeRoute, pathname, resetChatDismissal]);
}
