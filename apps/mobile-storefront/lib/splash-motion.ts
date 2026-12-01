import { recordCrashBreadcrumb } from '@/lib/crash-diagnostics';

export interface SplashMotionHideOptions {
  waitForLoop?: boolean;
  minDuration?: number;
  fade?: number;
  outro?: string;
}

export interface SplashMotionModule {
  hide: (options?: SplashMotionHideOptions) => Promise<void>;
  isVisible?: () => boolean;
  waitForIntro?: () => Promise<boolean>;
}

let cachedModule: SplashMotionModule | null | undefined;

export function resetSplashMotionLoaderForTest(): void {
  if (process.env.NODE_ENV === 'test') {
    cachedModule = undefined;
  }
}

function isSplashMotionModule(value: unknown): value is SplashMotionModule {
  return (
    typeof value === 'object' &&
    value !== null &&
    'hide' in value &&
    typeof (value as { hide?: unknown }).hide === 'function'
  );
}

export function getSplashMotion(): SplashMotionModule | null {
  if (cachedModule !== undefined) {
    return cachedModule;
  }

  try {
    // Lazy-require so a Nitro native module failure (e.g. an R8-stripped
    // HybridObject constructor) cannot throw at module evaluation time and
    // crash app/_layout.tsx before ErrorBoundary mounts.
    const loaded: unknown = require('react-native-splash-motion');
    const resolved: unknown =
      typeof loaded === 'object' && loaded !== null && 'default' in loaded
        ? (loaded as { default?: unknown }).default
        : loaded;

    if (isSplashMotionModule(resolved)) {
      cachedModule = resolved;
      return resolved;
    }

    cachedModule = null;
    recordCrashBreadcrumb('splash_motion:module_invalid');
    return null;
  } catch (error) {
    cachedModule = null;
    recordCrashBreadcrumb('splash_motion:load_failed', {
      message: error instanceof Error ? error.message : String(error),
    });
    return null;
  }
}
