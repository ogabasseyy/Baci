import { withPostHogConfig } from '@posthog/nextjs-config';
import type { NextConfig } from 'next';

type ConfigContext = { defaultConfig: NextConfig };
type ConfigFactory = (
  phase: string,
  context?: ConfigContext
) => NextConfig | Promise<NextConfig>;
type ResolvableConfig =
  | NextConfig
  | ((
      phase: string,
      context: ConfigContext
    ) => NextConfig | Promise<NextConfig>);

export type PostHogNextConfigOptions = Parameters<typeof withPostHogConfig>[1];

/** Pin event-mode release binding unless the caller explicitly overrides it. */
export function resolvePostHogNextConfigOptions(
  options?: PostHogNextConfigOptions
): PostHogNextConfigOptions | undefined {
  if (!options) {
    return undefined;
  }

  return options.sourcemaps
    ? {
        ...options,
        sourcemaps: {
          releaseMode: 'event',
          ...options.sourcemaps,
        },
      }
    : options;
}

/** Compose once, then resolve the object or async factory for each Next phase. */
export function composePostHogNextConfig(
  config: NextConfig,
  options?: PostHogNextConfigOptions
): ConfigFactory {
  const resolvedOptions = resolvePostHogNextConfigOptions(options);
  // The vendor declaration says NextConfig, but the enabled runtime returns
  // an async function. Preserve that real contract at this boundary.
  const composed = (
    resolvedOptions ? withPostHogConfig(config, resolvedOptions) : config
  ) as ResolvableConfig;

  return (phase, context = { defaultConfig: {} }) =>
    typeof composed === 'function' ? composed(phase, context) : composed;
}
