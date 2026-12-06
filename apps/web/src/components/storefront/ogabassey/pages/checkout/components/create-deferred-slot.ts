import { type ComponentType, lazy, useState } from 'react';

/**
 * Create a deferred component slot whose resolved module caches synchronously
 * across remounts, while failed chunk imports stay isolated to the mount so
 * closing or retrying never replays a stale rejected promise.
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
    const [LazyComponent, setLazyComponent] = useState(load);
    if (Resolved) {
      return { Component: Resolved, retry: () => {} };
    }
    return {
      Component: LazyComponent,
      retry: () => setLazyComponent(load),
    };
  };
}
