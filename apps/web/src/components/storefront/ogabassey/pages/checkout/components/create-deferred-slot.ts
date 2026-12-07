import { type ComponentType, lazy, useState } from 'react';

/**
 * Create a deferred component slot whose resolved module caches synchronously
 * for future mounts while keeping one stable component identity per mount
 * and isolating failed chunk imports per mount so closing or retrying recovers.
 */
export function createDeferredSlot<P extends object>(
  loader: () => Promise<ComponentType<P>>
) {
  let Resolved: ComponentType<P> | null = null;
  const load = () =>
    lazy(async () => {
      const Component = await loader();
      Resolved = Component;
      return { default: Component };
    });

  return function useDeferredSlot(): {
    Component: ComponentType<P>;
    retry: () => void;
  } {
    const [Component, setComponent] = useState<ComponentType<P>>(
      () => Resolved ?? load()
    );
    return {
      Component,
      retry: () => setComponent(load),
    };
  };
}
