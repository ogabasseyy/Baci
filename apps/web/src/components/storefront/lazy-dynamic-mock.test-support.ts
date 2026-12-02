import type { ComponentType } from 'react';
import { vi } from 'vitest';

type DynamicModule =
  | ComponentType<Record<string, unknown>>
  | { default: ComponentType<Record<string, unknown>> };

/**
 * Lazy `next/dynamic` test mock that only invokes the dynamic import loader
 * when the wrapped component actually mounts, avoiding Next's CJS React copy
 * inside Vitest while preserving real lazy-loading semantics.
 */
export async function createLazyDynamicMock(
  onLoad?: (loaderSource: string) => void
) {
  const react = await vi.importActual<typeof import('react')>('react');

  return {
    default: (loader: () => Promise<DynamicModule>) => {
      return function LazyDynamicMock(props: Record<string, unknown>) {
        const [Resolved, setResolved] = react.useState<ComponentType<
          Record<string, unknown>
        > | null>(null);

        react.useEffect(() => {
          let active = true;
          onLoad?.(loader.toString());
          void loader().then((loaded) => {
            const Component =
              typeof loaded === 'function' ? loaded : loaded.default;
            if (active) {
              setResolved(() => Component);
            }
          });
          return () => {
            active = false;
          };
        }, []);

        return Resolved ? react.createElement(Resolved, props) : null;
      };
    },
  };
}
