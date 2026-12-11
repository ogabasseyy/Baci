import Constants from 'expo-constants';
import PostHog from 'posthog-react-native';
import { createLogger } from '@/lib/logger';
import {
  type AnalyticsProperties,
  sanitizeAnalyticsCaptureEvent,
  sanitizeAnalyticsProperties,
} from './analytics-privacy';
import { buildAnalyticsTracingHostnames } from './analytics-tracing-hostnames';
import {
  clearPendingAnalyticsEvents,
  drainPendingAnalyticsEvents,
  enqueuePendingAnalyticsEvent,
} from './pending-analytics-events';

const log = createLogger('Analytics');

const POSTHOG_API_KEY = Constants.expoConfig?.extra?.posthogApiKey || '';
const POSTHOG_HOST =
  Constants.expoConfig?.extra?.posthogHost || 'https://eu.i.posthog.com';
const APP_VERSION = Constants.expoConfig?.version;
const API_URL = Constants.expoConfig?.extra?.apiUrl;
const MERCHANT_ID = Constants.expoConfig?.extra?.merchantId;
const MERCHANT_SLUG = Constants.expoConfig?.extra?.merchantSlug;
const MERCHANT_DOMAIN = Constants.expoConfig?.extra?.merchantDomain;

let posthogClient: PostHog | null = null;
let analyticsUnavailable = false;

function getAnalyticsSuperProperties(): AnalyticsProperties {
  return (
    sanitizeAnalyticsProperties({
      app_surface: 'mobile-storefront',
      release_version: APP_VERSION,
      merchant_id: MERCHANT_ID,
      merchant_slug: MERCHANT_SLUG,
      merchant_domain: MERCHANT_DOMAIN,
    }) ?? {}
  );
}

function runPostHogSafely(action: string, operation: () => unknown): boolean {
  try {
    const result = operation();
    if (result && typeof (result as PromiseLike<unknown>).then === 'function') {
      void Promise.resolve(result).catch((error) => {
        log.warn(`PostHog ${action} failed:`, error);
      });
    }
    return true;
  } catch (error) {
    log.warn(`PostHog ${action} failed:`, error);
    return false;
  }
}

function registerAnalyticsSuperProperties(): void {
  if (!posthogClient) return;
  const client = posthogClient;
  runPostHogSafely('register', () =>
    client.register(getAnalyticsSuperProperties())
  );
}

function hasFilteredValue(value: unknown): boolean {
  if (value === '[Filtered]') return true;
  if (typeof value === 'string') return value.includes('[Filtered]');
  if (Array.isArray(value)) return value.some(hasFilteredValue);
  if (value && typeof value === 'object') {
    return Object.values(value).some(hasFilteredValue);
  }
  return false;
}

function sanitizeAnalyticsPersonProperties(
  properties: Record<string, unknown> | undefined
): AnalyticsProperties {
  const sanitized = sanitizeAnalyticsProperties(properties) ?? {};
  return Object.entries(sanitized).reduce<AnalyticsProperties>(
    (filteredProperties, [key, value]) => {
      if (!hasFilteredValue(value)) filteredProperties[key] = value;
      return filteredProperties;
    },
    {}
  );
}

export function initAnalytics(): void {
  if (!POSTHOG_API_KEY) {
    analyticsUnavailable = true;
    log.warn('PostHog API key not configured');
    return;
  }

  try {
    posthogClient = new PostHog(POSTHOG_API_KEY, {
      host: POSTHOG_HOST,
      addTracingHeaders: buildAnalyticsTracingHostnames({
        apiUrl: API_URL,
        merchantDomain: MERCHANT_DOMAIN,
      }),
      before_send: sanitizeAnalyticsCaptureEvent,
      captureAppLifecycleEvents: true,
      customAppProperties: (properties) => ({
        ...properties,
        ...getAnalyticsSuperProperties(),
      }),
      enableSessionReplay: false,
      sessionReplayConfig: {
        maskAllTextInputs: true,
        maskAllImages: false,
        maskAllSandboxedViews: true,
        captureLog: false,
        captureNetworkTelemetry: false,
        throttleDelayMs: 1000,
      },
      flushAt: 20,
      flushInterval: 30000,
      // Unhandled JS/native crash capture; console capture stays off to avoid noise.
      errorTracking: {
        autocapture: {
          uncaughtExceptions: true,
          unhandledRejections: true,
          nativeCrashes: true,
          console: false,
        },
      },
    });

    registerAnalyticsSuperProperties();
    let shouldFlush = false;
    for (const event of drainPendingAnalyticsEvents()) {
      const client = posthogClient;
      const captured = runPostHogSafely('capture', () =>
        client.capture(
          event.name,
          { ...sanitizeAnalyticsProperties(event.properties) },
          { timestamp: new Date(event.timestamp) }
        )
      );
      if (captured && event.flush) {
        shouldFlush = true;
      }
    }
    if (shouldFlush && posthogClient) {
      const client = posthogClient;
      runPostHogSafely('flush', () => client.flush());
    }

    log.info('PostHog initialized');
  } catch (error) {
    analyticsUnavailable = true;
    clearPendingAnalyticsEvents();
    log.error('Failed to initialize PostHog:', error);
  }
}

export function getPostHog(): PostHog | null {
  return posthogClient;
}

export function identifyUser(
  userId: string,
  properties?: {
    email?: string;
    name?: string;
    phone?: string;
    merchantId?: string;
    loyaltyTier?: string;
    loyaltyPoints?: number;
    createdAt?: string;
  }
): void {
  if (!posthogClient) return;

  const client = posthogClient;
  runPostHogSafely('identify', () =>
    client.identify(userId, {
      ...sanitizeAnalyticsPersonProperties(properties),
      $set_once: { first_seen: new Date().toISOString() },
    })
  );
}

export function resetUser(): void {
  if (!posthogClient) return;
  const client = posthogClient;
  runPostHogSafely('reset', () => client.reset());
  registerAnalyticsSuperProperties();
}

export function setUserProperties(
  properties: Record<string, string | number | boolean | null>
): void {
  if (!posthogClient) return;
  const sanitizedProperties = sanitizeAnalyticsPersonProperties(properties);
  if (Object.keys(sanitizedProperties).length === 0) {
    return;
  }
  const client = posthogClient;
  runPostHogSafely('setUserProperties', () =>
    client.capture('$set', { $set: sanitizedProperties })
  );
}

export function trackEvent(
  eventName: string,
  properties?: Record<string, unknown>,
  options?: { flush?: boolean }
): boolean {
  if (!posthogClient) {
    if (analyticsUnavailable) return false;
    return enqueuePendingAnalyticsEvent({
      name: eventName,
      properties,
      timestamp: new Date().toISOString(),
      ...(options?.flush ? { flush: true } : {}),
    });
  }
  const client = posthogClient;
  const captured = runPostHogSafely('capture', () =>
    client.capture(eventName, {
      ...sanitizeAnalyticsProperties(properties),
      timestamp: new Date().toISOString(),
    })
  );
  if (captured && options?.flush) {
    runPostHogSafely('flush', () => client.flush());
  }
  return captured;
}

/** Manually report a handled error to PostHog error tracking. */
export function captureException(
  error: unknown,
  properties?: Record<string, string | number | boolean | null>
): void {
  if (!posthogClient) return;
  const client = posthogClient;
  runPostHogSafely('captureException', () =>
    client.captureException(error, sanitizeAnalyticsProperties(properties))
  );
}

export function trackScreen(
  screenName: string,
  properties?: Record<string, unknown>
): void {
  if (!posthogClient) return;
  const client = posthogClient;
  runPostHogSafely('screen', () =>
    client.screen(screenName, {
      ...sanitizeAnalyticsProperties(properties),
      timestamp: new Date().toISOString(),
    })
  );
}

export async function isFeatureEnabled(flagKey: string): Promise<boolean> {
  if (!posthogClient) return false;

  try {
    const value = await posthogClient.isFeatureEnabled(flagKey);
    return value === true;
  } catch {
    return false;
  }
}

export async function getFeatureFlagValue(
  flagKey: string
): Promise<string | boolean | undefined> {
  if (!posthogClient) return undefined;

  try {
    return await posthogClient.getFeatureFlag(flagKey);
  } catch {
    return undefined;
  }
}

export async function reloadFeatureFlags(): Promise<void> {
  if (!posthogClient) return;

  try {
    await posthogClient.reloadFeatureFlags();
  } catch (error) {
    log.error('Failed to reload feature flags:', error);
  }
}

export async function shutdownAnalytics(): Promise<void> {
  if (!posthogClient) return;

  try {
    await posthogClient.flush();
    await posthogClient.shutdown();
    posthogClient = null;
  } catch (error) {
    log.error('Error during shutdown:', error);
  }
}
