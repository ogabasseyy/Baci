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
    <nav
      aria-label="Preview routes"
      className="flex gap-1 overflow-x-auto bg-violet-50 px-3 py-1 text-violet-950"
    >
      {routes.map((route) => {
        const dest = buildPreviewDestination(
          routes,
          route,
          products,
          initialRoute
        );
        return (
          <button
            className="min-h-11 rounded-lg px-3 text-sm font-semibold capitalize hover:bg-violet-100 disabled:opacity-50"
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
