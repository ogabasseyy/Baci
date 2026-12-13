import type { ReactNode } from 'react';
import {
  connectionStyles,
  shopPaths,
} from '@/lib/builder-connector/connection-design';

export function ConnectionCard({ children }: { children: ReactNode }) {
  return (
    <main id="main-content" className="baci-connect">
      <style>{connectionStyles}</style>
      <div className="baci-card">
        <div className="baci-brand">Baci</div>
        <svg className="baci-shop" aria-hidden="true" viewBox="0 0 180 120">
          {shopPaths.map(([fill, d]) => (
            <path key={d} fill={fill} d={d} />
          ))}
        </svg>
        {children}
      </div>
    </main>
  );
}
