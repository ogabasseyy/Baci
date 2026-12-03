import type { CaptureResult } from 'posthog-js';
import { isCheckoutPathname } from '@/lib/posthog/checkout-path';
import { isRecordableCheckoutDeclared } from '@/lib/posthog/checkout-recording-boundary';
import { isPublicBlogPathname } from '@/lib/posthog/public-blog-path';

export interface PostHogSurfaceOptions {
  lightweight?: boolean;
  pathname?: string;
  hostname?: string;
}

interface PostHogRecordingController {
  startSessionRecording?: () => void;
  stopSessionRecording?: () => void;
}

const COMPRESSION_FLUSH_GRACE_MS = 5000;

let activeCheckoutSessionRecording: boolean | undefined;
let lastCheckoutStoppedAt: number | undefined;

export function resolvePostHogSurfaceLocation(
  options: PostHogSurfaceOptions = {}
) {
  const location =
    typeof globalThis.location === 'undefined'
      ? undefined
      : globalThis.location;

  return {
    pathname: options.pathname || location?.pathname,
    hostname: options.hostname || location?.hostname,
  };
}

export function isLightweightPostHogSurface(
  options: PostHogSurfaceOptions = {}
): boolean {
  if (options.lightweight !== undefined) {
    return options.lightweight;
  }

  const { pathname, hostname } = resolvePostHogSurfaceLocation(options);
  return pathname ? isPublicBlogPathname(pathname, { hostname }) : false;
}

export function isCheckoutPostHogSurface(
  options: PostHogSurfaceOptions = {}
): boolean {
  const { pathname, hostname } = resolvePostHogSurfaceLocation(options);
  if (!pathname) {
    return false;
  }

  return (
    isRecordableCheckoutDeclared() && isCheckoutPathname(pathname, { hostname })
  );
}

export function getActiveCheckoutSessionRecording(): boolean | undefined {
  return activeCheckoutSessionRecording;
}

export function setActiveCheckoutSessionRecording(
  value: boolean | undefined
): void {
  activeCheckoutSessionRecording = value;
  if (value !== false) {
    lastCheckoutStoppedAt = undefined;
  }
}

export function syncPostHogSessionRecording(
  posthogInstance: PostHogRecordingController,
  previousSessionRecording: boolean | undefined,
  nextSessionRecording: boolean
): void {
  if (previousSessionRecording !== true && nextSessionRecording === true) {
    lastCheckoutStoppedAt = undefined;
    posthogInstance.startSessionRecording?.();
    return;
  }

  if (previousSessionRecording === true && nextSessionRecording === false) {
    stopCheckoutSessionRecording(posthogInstance);
  }
}

export function stopCheckoutSessionRecording(
  posthogInstance: PostHogRecordingController
): void {
  lastCheckoutStoppedAt = Date.now();
  try {
    posthogInstance.stopSessionRecording?.();
  } finally {
    activeCheckoutSessionRecording = false;
  }
}

function isPreStopBufferedSnapshot(capture: CaptureResult): boolean {
  if (lastCheckoutStoppedAt === undefined) {
    return false;
  }

  if (Date.now() - lastCheckoutStoppedAt > COMPRESSION_FLUSH_GRACE_MS) {
    return false;
  }

  const pathname = capture.properties?.$pathname;
  if (typeof pathname === 'string' && !isCheckoutPathname(pathname)) {
    return false;
  }

  const snapshotData = capture.properties?.$snapshot_data;
  if (!Array.isArray(snapshotData) || snapshotData.length === 0) {
    return false;
  }

  const stoppedAt = lastCheckoutStoppedAt;
  const hasPostStopEvent = snapshotData.some(
    (entry) =>
      typeof entry !== 'object' ||
      entry === null ||
      typeof (entry as { timestamp?: unknown }).timestamp !== 'number' ||
      (entry as { timestamp: number }).timestamp > stoppedAt
  );
  return !hasPostStopEvent;
}

/**
 * Prevents late-loading `recorder.js` instances from uploading destination-page
 * `$snapshot` payloads if the shopper already left checkout before script load,
 * while preserving pre-stop buffered checkout snapshots that finish compressing
 * shortly after `stopSessionRecording()` returns.
 */
export function dropLateCheckoutSnapshot(
  capture: CaptureResult | null,
  posthogInstance?: PostHogRecordingController
): CaptureResult | null {
  if (
    capture?.event === '$snapshot' &&
    activeCheckoutSessionRecording === false &&
    !isPreStopBufferedSnapshot(capture)
  ) {
    posthogInstance?.stopSessionRecording?.();
    return null;
  }

  return capture;
}
