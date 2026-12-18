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
      style={{
        display: 'flex',
        gap: 6,
        overflowX: 'auto',
        background: '#f4f6fa',
        padding: '6px 12px',
        alignItems: 'center',
        font: '600 13px system-ui,sans-serif',
      }}
    >
      <p
        className="sr-only"
        style={{
          position: 'absolute',
          width: 1,
          height: 1,
          overflow: 'hidden',
          clipPath: 'inset(50%)',
        }}
      >
        Private preview · synthetic commerce
      </p>
      {routes.map((route) => {
        const dest = buildPreviewDestination(
          routes,
          route,
          products,
          initialRoute
        );
        return (
          <button
            style={{
              whiteSpace: 'nowrap',
              textTransform: 'capitalize',
              border: 0,
              borderRadius: 12,
              minHeight: 44,
              padding: '0 14px',
              font: 'inherit',
              background: 'white',
              color: '#24334a',
              opacity: dest === null ? 0.5 : 1,
              cursor: dest === null ? 'default' : 'pointer',
            }}
            type="button"
            key={route.path}
            disabled={dest === null}
            onClick={() => {
              if (dest !== null) onNavigate(base + dest);
            }}
          >
            {route.view === 'editorial' &&
            /^\/pages\/[a-z0-9-]+$/.test(route.path)
              ? route.path.slice(7).replaceAll('-', ' ')
              : route.view}
          </button>
        );
      })}
    </nav>
  );
}
