import type { RouteState } from '@baci/shared/experience';
import { splitExperienceOpenPath } from './experience-navigation-open';
import type { ExperienceShellController } from './experience-shell-controller';

export function baseExperienceRoutePathname(canonicalPath: string): string {
  return canonicalPath.split(/[?#]/)[0] || '/';
}

export function extractExperienceRouteSuffix(canonicalPath: string): string {
  const cut = canonicalPath.search(/[?#]/);
  return cut === -1 ? '' : canonicalPath.slice(cut);
}

function parseBrowserSuffixForRoute(
  canonicalBase: string,
  expectedPathname: string
): string | null {
  if (typeof window === 'undefined') return null;
  const basePath = new URL(canonicalBase).pathname.replace(/\/$/, '');
  const locPath = window.location.pathname;
  const relative =
    locPath === basePath
      ? '/'
      : locPath.startsWith(`${basePath}/`)
        ? locPath.slice(basePath.length)
        : null;
  if (relative !== expectedPathname) return null;
  const rawSearch = window.location.search ?? '';
  const rawHash = window.location.hash ?? '';
  try {
    return splitExperienceOpenPath(`${relative}${rawSearch}${rawHash}`).suffix;
  } catch {
    try {
      return splitExperienceOpenPath(`${relative}${rawSearch}`).suffix;
    } catch {
      return '';
    }
  }
}

export function createHostSuffixSync(controller: ExperienceShellController) {
  let trackedPath = '';
  let trackedSuffix = '';
  let listening = false;

  const syncFromWindowLocation = (bumpEpoch = true): RouteState | null => {
    const snap = controller.getSnapshot();
    if (!snap?.active) return null;
    const curRoute = snap.data.bootstrap.route;
    const basePath = baseExperienceRoutePathname(curRoute.canonicalPath);
    const nextSuffix = parseBrowserSuffixForRoute(
      snap.data.launch.canonicalBase,
      basePath
    );
    if (nextSuffix === null) return null;
    trackedPath = basePath;
    trackedSuffix = nextSuffix;
    return controller.syncRouteSuffix(basePath, nextSuffix, bumpEpoch);
  };

  const onHistoryChange = () => {
    syncFromWindowLocation(true);
  };

  const ensureListeners = () => {
    if (listening || typeof window === 'undefined') return;
    listening = true;
    window.addEventListener('popstate', onHistoryChange);
    window.addEventListener('hashchange', onHistoryChange);
  };

  const dispose = () => {
    if (!listening || typeof window === 'undefined') return;
    listening = false;
    window.removeEventListener('popstate', onHistoryChange);
    window.removeEventListener('hashchange', onHistoryChange);
  };

  return {
    start: ensureListeners,
    recordNavigation(destination: string, suffix: string) {
      trackedPath = destination;
      trackedSuffix = suffix;
      ensureListeners();
    },
    currentSuffixFor(destination: string, currentCanonicalPath: string) {
      if (trackedPath !== baseExperienceRoutePathname(currentCanonicalPath)) {
        trackedSuffix = '';
      }
      const routeSuffix = extractExperienceRouteSuffix(currentCanonicalPath);
      const snap = controller.getSnapshot();
      const browserSuffix = snap?.active
        ? (parseBrowserSuffixForRoute(
            snap.data.launch.canonicalBase,
            destination
          ) ?? '')
        : '';
      const candidate =
        trackedPath === destination
          ? trackedSuffix || routeSuffix || browserSuffix
          : routeSuffix || browserSuffix;
      if (!candidate) return '';
      try {
        return splitExperienceOpenPath(`${destination}${candidate}`).suffix;
      } catch {
        return candidate;
      }
    },
    commitSuffix(
      destination: string,
      suffix: string,
      beforeEpoch: number
    ): RouteState | null {
      trackedPath = destination;
      trackedSuffix = suffix;
      ensureListeners();
      const afterEpoch =
        controller.getSnapshot()?.data.bootstrap.route.epoch ?? beforeEpoch;
      return controller.syncRouteSuffix(
        destination,
        suffix,
        afterEpoch === beforeEpoch
      );
    },
    syncFromWindowLocation,
    dispose,
  };
}
