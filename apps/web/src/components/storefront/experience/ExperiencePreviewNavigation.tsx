import type { PublicProduct, RouteState } from '@baci/shared/experience';
import type { ExperienceFrameLaunch } from './experience-frame-types';
import { buildPreviewDestination } from './experience-preview-destination';

interface ExperiencePreviewNavigationProps {
  canonicalBase: string;
  routes: ExperienceFrameLaunch['routes'];
  products?: PublicProduct[];
  initialRoute?: RouteState;
  onNavigate: (href: string) => void;
}

export function ExperiencePreviewNavigation({
  canonicalBase,
  routes,
  products,
  initialRoute,
  onNavigate,
}: ExperiencePreviewNavigationProps) {
  const base = canonicalBase.replace(/\/$/, '');
  return (
    <nav aria-label="Preview routes">
      {routes.map((route) => {
        const dest = buildPreviewDestination(
          routes,
          route,
          products,
          initialRoute
        );
        return (
          <button
            type="button"
            key={route.path}
            disabled={dest === null}
            onClick={() => {
              if (dest !== null) onNavigate(base + dest);
            }}
          >
            {route.view}
          </button>
        );
      })}
    </nav>
  );
}
