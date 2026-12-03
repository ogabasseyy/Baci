import type {
  ExperienceFrameLaunch,
  ExperiencePreviewRouteView,
  PublishedExperienceFrameHost,
} from './experience-frame-types';
import {
  canonicalExperiencePath,
  type createNavigationPresentation,
  type PresentedCanonicalLink,
  splitExperienceOpenPath,
} from './experience-navigation-open';
import { createPreviewDispatcher } from './experience-preview-dispatch';
import type { createRouteCoordinator } from './experience-route-coordinator';

function isDynamicPreviewSegment(seg: string): boolean {
  return (
    /^\[[a-zA-Z_][a-zA-Z0-9_]*\]$/.test(seg) ||
    /^:[a-zA-Z_][a-zA-Z0-9_]*$/.test(seg)
  );
}

function matchDeclaredPreviewRoute(
  routes: ExperienceFrameLaunch['routes'],
  pathname: string
): {
  view: ExperiencePreviewRouteView;
  params: Record<string, string>;
} | null {
  const reqSegs = pathname === '/' ? [] : pathname.slice(1).split('/');
  const ranked = routes
    .map((route, idx) => {
      const segs = route.path === '/' ? [] : route.path.slice(1).split('/');
      const dynFlags = segs.map(isDynamicPreviewSegment);
      const staticCount = dynFlags.filter((d) => !d).length;
      return { route, idx, segs, dynFlags, staticCount };
    })
    .sort((a, b) => {
      if (b.staticCount !== a.staticCount) return b.staticCount - a.staticCount;
      const minLen = Math.min(a.dynFlags.length, b.dynFlags.length);
      for (let i = 0; i < minLen; i++) {
        if (a.dynFlags[i] !== b.dynFlags[i]) return a.dynFlags[i] ? 1 : -1;
      }
      return a.idx - b.idx;
    });
  for (const { route, segs, dynFlags } of ranked) {
    if (segs.length !== reqSegs.length) continue;
    const params: Record<string, string> = {};
    const matches = segs.every((part, idx) => {
      const seg = reqSegs[idx] ?? '';
      if (dynFlags[idx]) {
        if (!seg) return false;
        const paramName = part.startsWith(':')
          ? part.slice(1)
          : part.slice(1, -1);
        params[paramName] = seg;
        return true;
      }
      return part === seg;
    });
    if (matches) return { view: route.view, params };
  }
  return null;
}

/** Private commerce stays simulated; published requests use the trusted host. */
export function createFrameDispatcher({
  host,
  launch,
  nav,
  setLink,
  routes,
}: {
  host?: PublishedExperienceFrameHost;
  launch: ExperienceFrameLaunch;
  nav: ReturnType<typeof createNavigationPresentation>;
  setLink: (link: PresentedCanonicalLink | null) => void;
  routes: ReturnType<typeof createRouteCoordinator>;
}) {
  return host
    ? async (request: import('@baci/shared/experience').BridgeRequest) => {
        if (request.method === 'navigation.open') {
          const { pathname, suffix } = splitExperienceOpenPath(
            String(request.args.path)
          );
          const path = await host.resolveNavigation(pathname);
          const presented = nav.presentCanonicalLink(
            {
              requestId: request.requestId,
              path: `${path}${suffix}`,
            },
            path
          );
          setLink(presented);
          return { status: 'ok' as const, value: { presented: true } };
        }
        return await host.dispatch(request);
      }
    : createPreviewDispatcher(launch.bootstrap, {
        open(path, requestId) {
          const presented = nav.presentCanonicalLink({ requestId, path });
          setLink(presented);
          return Promise.resolve({
            status: 'ok',
            value: { presented: true },
          });
        },
        go(path) {
          nav.cancel();
          setLink(null);
          const { pathname, suffix } = splitExperienceOpenPath(path);
          canonicalExperiencePath(
            launch.canonicalBase,
            launch.routes.map((r) => r.path),
            pathname,
            { privatePreview: true }
          );
          const matched = matchDeclaredPreviewRoute(launch.routes, pathname);
          return routes
            .transitionRoute(
              `${pathname}${suffix}`,
              async () => launch.bootstrap.catalog.revision,
              matched?.view ?? pathname,
              matched?.params ?? {}
            )
            .then((route) => ({ status: 'ok' as const, value: route }));
        },
      });
}
