'use client';

import { type ReactNode, useState } from 'react';
import { ExperienceShellRuntime } from './ExperienceShellRuntime';
import { ExperienceShellContext } from './experience-shell-context';
import { createExperienceShellController } from './experience-shell-controller';

export function ExperienceShell({
  children,
  merchantSlug,
}: {
  children: ReactNode;
  merchantSlug: string;
}) {
  const [controller] = useState(createExperienceShellController);
  return (
    <ExperienceShellContext.Provider value={controller}>
      <ExperienceShellRuntime
        controller={controller}
        merchantSlug={merchantSlug}
      />
      {children}
    </ExperienceShellContext.Provider>
  );
}
