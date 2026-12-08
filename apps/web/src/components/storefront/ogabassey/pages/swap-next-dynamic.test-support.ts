import type { ComponentType, ReactNode } from 'react';
import { createElement, lazy, Suspense } from 'react';

type DynamicLoaderResult =
  | ComponentType<never>
  | { default: ComponentType<never> };

export const dynamicMockState: {
  loadingFallback: null | (() => ReactNode);
  loaderOverride: null | (() => Promise<DynamicLoaderResult>);
} = {
  loadingFallback: null,
  loaderOverride: null,
};

export function createNextDynamicMock() {
  return {
    default: (
      loader: () => Promise<DynamicLoaderResult>,
      options?: { loading?: () => ReactNode }
    ) => {
      dynamicMockState.loadingFallback = options?.loading ?? null;
      const LazyComponent = lazy(async () => {
        const effectiveLoader = dynamicMockState.loaderOverride ?? loader;
        const resolved = await effectiveLoader();
        return typeof resolved === 'function'
          ? { default: resolved as ComponentType<Record<string, unknown>> }
          : (resolved as { default: ComponentType<Record<string, unknown>> });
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
