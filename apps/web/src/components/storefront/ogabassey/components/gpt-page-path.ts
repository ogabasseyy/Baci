// Keep the current route available before the first ad slot loads GPT.
// Only the loaded ad runtime needs the targeting taxonomy.
let currentPath = '/';
let refreshTargeting: (() => void) | undefined;

export function getGoogleAdManagerPath() {
  return currentPath;
}

export function setGoogleAdManagerPath(pathname?: string | null) {
  if (typeof window === 'undefined') return;
  currentPath = pathname || '/';
  refreshTargeting?.();
}

export function registerTargetingRefresh(refresh: () => void) {
  refreshTargeting = refresh;
}
