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

function matchDeclaredPreviewRoute(
  routes: ExperienceFrameLaunch['routes'],
  pathname: string
): {
  view: ExperiencePreviewRouteView;
  params: Record<string, string>;
} | null {
  const parts = pathname.split('/');
  const ranked = [...routes].sort((a, b) => {
    const countStatic = (p: string) =>
      p
        .split('/')
        .filter(
          (seg) =>
            seg.length > 0 && !seg.startsWith('[') && !seg.startsWith(':')
        ).length;
    return countStatic(b.path) - countStatic(a.path);
  });
  for (const route of ranked) {
    const pattern = route.path.split('/');
    if (pattern.length !== parts.length) continue;
    const params: Record<string, string> = {};
    const matches = pattern.every((part, idx) => {
      const seg = parts[idx] ?? '';
      if (/^\[[a-zA-Z_][a-zA-Z0-9_]*\]$/.test(part)) {
        if (!seg) return false;
        params[part.slice(1, -1)] = seg;
        return true;
      }
      if (/^:[a-zA-Z_][a-zA-Z0-9_]*$/.test(part)) {
        if (!seg) return false;
        params[part.slice(1)] = seg;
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
