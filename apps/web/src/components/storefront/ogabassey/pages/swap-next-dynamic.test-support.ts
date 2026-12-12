import type { ComponentType, ReactNode } from 'react';
import { lazy, Suspense, createElement } from 'react';

export const dynamicMockState: {
  loadingFallback: null | (() => ReactNode);
} = {
  loadingFallback: null,
};

export function createNextDynamicMock() {
  return {
    default: (
      loader: () => Promise<
        | ComponentType<Record<string, unknown>>
        | { default: ComponentType<Record<string, unknown>> }
      >,
      options?: { loading?: () => ReactNode }
    ) => {
      dynamicMockState.loadingFallback = options?.loading ?? null;
      const LazyComponent = lazy(async () => {
        const resolved = await loader();
        return typeof resolved === 'function'
          ? { default: resolved }
          : resolved;
      });
      const Fallback = options?.loading;
      return function DynamicComponent(props: Record<string, unknown>) {
        return createElement(
          Suspense,
          { fallback: Fallback ? createElement(Fallback) : null },
          createElement(LazyComponent, props)
        );
      };
    },
  };
}
