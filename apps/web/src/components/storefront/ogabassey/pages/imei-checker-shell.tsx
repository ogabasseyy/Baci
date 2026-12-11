import type { ReactNode } from 'react';
import { imeiCheckerPageStyles } from './imei-checker-page-styles';

interface OgabasseyImeiCheckerShellProps {
  children: ReactNode;
  omitShell?: boolean;
}

export function OgabasseyImeiCheckerShell({
  children,
  omitShell = false,
}: OgabasseyImeiCheckerShellProps) {
  if (omitShell) {
    return children;
  }

  return (
    <div className="ogabassey-imei-page flex min-h-screen flex-col bg-[var(--store-background,#ffffff)] text-[var(--store-background-text,#111827)] pb-24 pt-4 md:pb-12 md:pt-8">
      <style href="ogabassey-imei-design" precedence="default">{imeiCheckerPageStyles}</style>
      <div className="ogabassey-imei-content w-full flex-1 px-4 md:px-6">
        {children}
      </div>
    </div>
  );
}
