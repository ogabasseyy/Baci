import type { withPostHogConfig } from '@posthog/nextjs-config';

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
