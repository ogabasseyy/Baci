import type { ComponentType, ReactNode } from 'react';
import { vi } from 'vitest';

type DynamicModule =
  | ComponentType<Record<string, unknown>>
  | { default: ComponentType<Record<string, unknown>> };

interface DynamicMockOptions {
  loading?: () => ReactNode;
  ssr?: boolean;
}

/**
 * Lazy `next/dynamic` test mock that only invokes the dynamic import loader
 * when the wrapped component actually mounts, supports `loading` fallbacks,
 * and avoids Next's CJS React copy inside Vitest.
 */
export async function createLazyDynamicMock(
  onLoad?: (loaderSource: string) => void
) {
  const react = await vi.importActual<typeof import('react')>('react');

  return {
    default: (
      loader: () => Promise<DynamicModule>,
      options?: DynamicMockOptions
    ) => {
      return function LazyDynamicMock(props: Record<string, unknown>) {
        const [Resolved, setResolved] = react.useState<ComponentType<
          Record<string, unknown>
        > | null>(null);

        react.useEffect(() => {
          let active = true;
          onLoad?.(loader.toString());
          void loader()
            .then((loaded) => {
              const Component =
                typeof loaded === 'function' ? loaded : loaded.default;
              if (active) {
                setResolved(() => Component);
              }
            })
            .catch(() => undefined);
          return () => {
            active = false;
          };
        }, []);

        if (Resolved) {
          return react.createElement(Resolved, props);
        }

        return options?.loading ? options.loading() : null;
      };
    },
  };
}
