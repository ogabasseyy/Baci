import {
  buildPostHogCaptureUrl,
  isLikelyBotUserAgent,
  redactUrlQuery,
  sendBootFreeCaptureEvent,
} from '@/lib/posthog/boot-free-capture';
import {
  resolvePostHogWebTenantContext,
  sanitizePostHogProperties,
} from '@/lib/posthog/client-config';
import {
  getPostHogBrowserEnv,
  getPostHogReleaseContext,
  type PostHogEnv,
} from '@/lib/posthog/config';
import {
  getPostHogPersistenceKey,
  readPostHogPersistedIdentity,
  readPostHogPersistenceRecord,
} from '@/lib/posthog/persisted-identity';

export interface PendingClientEventEntry {
  event: string;
  properties: Record<string, unknown>;
  sendInstantly?: boolean;
  onDelivered?: () => void;
  onDropped?: () => void;
}

const inMemoryDistinctIds = new Map<string, string>();
let armed = false;
let attachedListeners: Array<{
  handler: EventListener;
  target: EventTarget;
  type: string;
}> = [];

function invokeCallbackSafely(callback?: () => void): void {
  if (!callback) {
    return;
  }
  try {
    callback();
  } catch {
    // Lifecycle hooks must never break teardown or telemetry.
  }
}

function isDocumentPrerendering(): boolean {
  return (
    typeof document !== 'undefined' &&
    (document as Document & { prerendering?: boolean }).prerendering === true
  );
}

function hasPostHogOptedOut(projectToken: string): boolean {
  const key = `__ph_opt_in_out_${projectToken}`;
  const isDenied = (value: string | undefined) =>
    value === '0' || value === 'false' || value === 'no';
  try {
    if (isDenied(globalThis.localStorage?.getItem(key) ?? undefined)) {
      return true;
    }
    return (
      globalThis.document?.cookie?.split(';')?.some((cookie) => {
        const trimmed = cookie.trim();
        const separator = trimmed.indexOf('=');
        if (separator < 0) return false;
        return (
          trimmed.slice(0, separator) === key &&
          isDenied(trimmed.slice(separator + 1))
        );
      }) ?? false
    );
  } catch {
    return false;
  }
}

function generateDistinctId(): string {
  return (
    globalThis.crypto?.randomUUID?.() ??
    `client-event-${Date.now().toString(36)}-${Math.random()
      .toString(36)
      .slice(2)}`
  );
}

function seedSdkDistinctId(projectToken: string, distinctId: string): boolean {
  try {
    const storage = globalThis.localStorage;
    if (!storage) {
      return false;
    }
    const storageKey = getPostHogPersistenceKey(projectToken);
    const existingPersistence =
      readPostHogPersistenceRecord(projectToken) ?? {};
    storage.setItem(
      storageKey,
      JSON.stringify({
        ...existingPersistence,
        $device_id: existingPersistence.$device_id ?? distinctId,
        distinct_id: distinctId,
      })
    );
    return true;
  } catch {
    return false;
  }
}

function getOrCreateDistinctId(projectToken: string): string {
  const { distinctId, deviceId } = readPostHogPersistedIdentity(projectToken);
  if (distinctId) {
    return distinctId;
  }
  if (deviceId) {
    seedSdkDistinctId(projectToken, deviceId);
    return deviceId;
  }

  const remembered = inMemoryDistinctIds.get(projectToken);
  if (remembered) {
    return remembered;
  }

  const generated = generateDistinctId();
  if (seedSdkDistinctId(projectToken, generated)) {
    inMemoryDistinctIds.delete(projectToken);
  } else {
    inMemoryDistinctIds.set(projectToken, generated);
  }
  return generated;
}

export function flushPendingInstantClientEventsBeacon({
  env = getPostHogBrowserEnv(),
  pendingEvents,
  removeEvent,
}: {
  env?: PostHogEnv;
  pendingEvents: PendingClientEventEntry[];
  removeEvent: (entry: PendingClientEventEntry) => void;
}): number {
  if (typeof document === 'undefined' || isDocumentPrerendering()) {
    return 0;
  }

  const instantEntries = pendingEvents.filter((entry) =>
    Boolean(entry.sendInstantly)
  );
  if (instantEntries.length === 0) {
    return 0;
  }

  if (isLikelyBotUserAgent()) {
    for (const entry of instantEntries) {
      removeEvent(entry);
      invokeCallbackSafely(entry.onDropped);
    }
    return 0;
  }

  const projectToken = env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN?.trim();
  if (!projectToken) {
    return 0;
  }

  if (hasPostHogOptedOut(projectToken)) {
    for (const entry of instantEntries) {
      removeEvent(entry);
      invokeCallbackSafely(entry.onDropped);
    }
    return 0;
  }

  const url = buildPostHogCaptureUrl(env);
  const distinctId = getOrCreateDistinctId(projectToken);
  const tenantContext = resolvePostHogWebTenantContext(env);
  const releaseContext = getPostHogReleaseContext(env);
  const host = globalThis.location?.hostname ?? '';
  const pathname = globalThis.location?.pathname ?? '';
  const rawHref = globalThis.location?.href;
  const currentUrl = rawHref ? redactUrlQuery(rawHref) : undefined;
  const deploymentEnvironment =
    env.NEXT_PUBLIC_VERCEL_ENV || env.NODE_ENV || 'development';

  let sent = 0;
  for (const entry of instantEntries) {
    const properties = {
      ...sanitizePostHogProperties(entry.properties),
      ...releaseContext,
      ...tenantContext,
      ...(currentUrl ? { $current_url: currentUrl } : {}),
      $host: host,
      ...(pathname ? { $pathname: pathname } : {}),
      $process_person_profile: false,
      app_surface: 'web',
      capture_mode: 'pagehide_beacon',
      deployment_environment: deploymentEnvironment,
      distinct_id: distinctId,
      token: projectToken,
    };

    const body = JSON.stringify({
      api_key: projectToken,
      distinct_id: distinctId,
      event: entry.event,
      properties,
    });

    if (sendBootFreeCaptureEvent(url, body)) {
      removeEvent(entry);
      invokeCallbackSafely(entry.onDelivered);
      sent += 1;
    }
  }

  return sent;
}

export function armPendingInstantClientEventsFlush(onFlush: () => void): void {
  if (
    armed ||
    typeof document === 'undefined' ||
    typeof window === 'undefined'
  ) {
    return;
  }
  armed = true;

  const onHidden = () => {
    if (document.visibilityState === 'hidden') {
      onFlush();
    }
  };
  const onPageHide = () => onFlush();

  document.addEventListener('visibilitychange', onHidden);
  window.addEventListener('pagehide', onPageHide);
  attachedListeners = [
    { handler: onHidden, target: document, type: 'visibilitychange' },
    { handler: onPageHide, target: window, type: 'pagehide' },
  ];
}

export function disarmPendingInstantClientEventsFlush(): void {
  armed = false;
  for (const { target, type, handler } of attachedListeners) {
    target.removeEventListener(type, handler);
  }
  attachedListeners = [];
  inMemoryDistinctIds.clear();
}
