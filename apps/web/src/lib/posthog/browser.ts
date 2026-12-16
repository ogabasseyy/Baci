import posthog from 'posthog-js';
import {
  hasPostHogBrowserInitialized,
  markPostHogBrowserInitialized,
} from '@/lib/posthog/browser-state';
import { connectCheckoutRecorder } from '@/lib/posthog/checkout-recording-boundary';
import {
  getActiveCheckoutSessionRecording,
  isCheckoutPostHogSurface,
  isLightweightPostHogSurface,
  type PostHogSurfaceOptions,
  registerPostHogRecordingController,
  setActiveCheckoutSessionRecording,
  stopCheckoutSessionRecording,
  syncPostHogSessionRecording,
} from '@/lib/posthog/checkout-replay-lifecycle';
import { buildPostHogClientConfig } from '@/lib/posthog/client-config';
import { registerPostHogClientDistinctIdReader } from '@/lib/posthog/client-distinct-id';
import type { PostHogEnv } from '@/lib/posthog/config';
import { disablePostHogScrollContextReflow } from '@/lib/posthog/disable-scroll-reflow';
import { browserCapture as capture } from './browser-capture';

const MISSING_TOKEN_WARNING =
  '[PostHog] NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN is missing; web analytics and error capture are disabled.';
const POSTHOG_NODE_ENV = process.env.NODE_ENV;

let lastConfiguredPostHogLightweight: boolean | undefined;

export const { capturePostHogPageview, capturePostHogWebVitals } = capture;
export type { PostHogWebVitalsPayload } from './web-vitals-queue';

function isPostHogDevelopmentMode(env: PostHogEnv): boolean {
  return (env.NODE_ENV ?? POSTHOG_NODE_ENV) === 'development';
}

export type InitializePostHogBrowserOptions = PostHogSurfaceOptions;

type PostHogBrowserClientConfig = ReturnType<typeof buildPostHogClientConfig>;

function splitPostHogInitConfig(clientConfig: PostHogBrowserClientConfig) {
  const { advanced_disable_flags: advancedDisableFlags, ...initConfig } =
    clientConfig;

  return { advancedDisableFlags, initConfig };
}

type PostHogLoadedInstance = Parameters<
  NonNullable<PostHogBrowserClientConfig['loaded']>
>[0];

function applyPostHogFlagDisableConfig(
  posthogInstance: PostHogLoadedInstance,
  advancedDisableFlags: PostHogBrowserClientConfig['advanced_disable_flags'],
  expectedLightweight: boolean
) {
  if (
    advancedDisableFlags === true &&
    lastConfiguredPostHogLightweight === expectedLightweight
  ) {
    posthogInstance.set_config({ advanced_disable_flags: true });
  }
}

function isLeavingLightweightPostHogMode(
  previousLightweight: boolean | undefined,
  nextLightweight: boolean
) {
  return previousLightweight === true && nextLightweight === false;
}

function maybeReloadPostHogFeatureFlags(
  previousLightweight: boolean | undefined,
  nextLightweight: boolean
) {
  if (isLeavingLightweightPostHogMode(previousLightweight, nextLightweight)) {
    posthog.reloadFeatureFlags();
  }
}

function maybeReloadPostHogRemoteConfig(
  previousLightweight: boolean | undefined,
  nextLightweight: boolean
) {
  if (isLeavingLightweightPostHogMode(previousLightweight, nextLightweight)) {
    posthog._remoteConfigLoader?.load();
  }
}

export function initializePostHogBrowser(
  env: PostHogEnv = process.env,
  logger: Pick<Console, 'warn'> = console,
  options: InitializePostHogBrowserOptions = {}
) {
  const projectToken = env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN?.trim();

  if (!projectToken) {
    capture.setDisabled(true);

    if (isPostHogDevelopmentMode(env)) {
      logger.warn(MISSING_TOKEN_WARNING);
    }
    return;
  }

  capture.setDisabled(false);

  const lightweight = isLightweightPostHogSurface(options);
  // A checkout path alone is not enough: the store's checkout must have declared
  // itself recordable (server-decided, see shouldRecordCheckout).
  const sessionRecording = !lightweight && isCheckoutPostHogSurface(options);

  if (hasPostHogBrowserInitialized()) {
    if (
      lastConfiguredPostHogLightweight !== lightweight ||
      getActiveCheckoutSessionRecording() !== sessionRecording
    ) {
      const clientConfig = buildPostHogClientConfig(env, projectToken, {
        lightweight,
        sessionRecording,
      });
      const { loaded: _loaded, ...runtimeConfig } = clientConfig;
      const previousLightweight = lastConfiguredPostHogLightweight;
      const previousSessionRecording = getActiveCheckoutSessionRecording();
      posthog.set_config(runtimeConfig);
      disablePostHogScrollContextReflow(posthog, runtimeConfig);
      lastConfiguredPostHogLightweight = lightweight;
      if (previousSessionRecording === true && sessionRecording === false) {
        stopCheckoutSessionRecording(posthog);
      } else {
        syncPostHogSessionRecording(
          posthog,
          previousSessionRecording,
          sessionRecording
        );
        setActiveCheckoutSessionRecording(sessionRecording);
      }
      maybeReloadPostHogRemoteConfig(previousLightweight, lightweight);
      maybeReloadPostHogFeatureFlags(previousLightweight, lightweight);
    }
    return;
  }

  const clientConfig = buildPostHogClientConfig(env, projectToken, {
    lightweight,
    sessionRecording,
  });
  const { advancedDisableFlags, initConfig } =
    splitPostHogInitConfig(clientConfig);
  const clientLoaded = clientConfig.loaded;

  try {
    lastConfiguredPostHogLightweight = lightweight;
    registerPostHogRecordingController(posthog);
    setActiveCheckoutSessionRecording(sessionRecording);
    posthog.init(projectToken, {
      ...initConfig,
      loaded(posthogInstance) {
        applyPostHogFlagDisableConfig(
          posthogInstance,
          advancedDisableFlags,
          lightweight
        );
        disablePostHogScrollContextReflow(posthogInstance, initConfig);

        try {
          clientLoaded?.(posthogInstance);
        } catch (error) {
          if (isPostHogDevelopmentMode(env)) {
            logger.warn('[PostHog] client loaded callback failed.', error);
          }
        }

        capture.markReady();
      },
    });
    disablePostHogScrollContextReflow(posthog, initConfig);

    markPostHogBrowserInitialized();
    registerPostHogClientDistinctIdReader(() =>
      posthog.has_opted_out_capturing?.()
        ? undefined
        : posthog.get_distinct_id()
    );
    connectCheckoutRecorder({
      isRecordingConfigured: () => getActiveCheckoutSessionRecording() === true,
      refresh: () => initializePostHogBrowser(env, logger),
      stop: () => stopCheckoutSessionRecording(posthog),
    });
    capture.start();
  } catch (error) {
    capture.resetReady();
    lastConfiguredPostHogLightweight = undefined;
    setActiveCheckoutSessionRecording(undefined);
    throw error;
  }
}
