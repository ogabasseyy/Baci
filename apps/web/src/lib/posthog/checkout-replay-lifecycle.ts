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
  sessionRecordingStarted?: () => boolean;
  startSessionRecording?: () => void;
  stopSessionRecording?: () => void;
}

const COMPRESSION_FLUSH_GRACE_MS = 5000;
const MAX_NON_CHECKOUT_WINDOWS = 10;

interface NonCheckoutRecordingWindow {
  start: number;
  end: number;
}

let activeCheckoutSessionRecording: boolean | undefined;
let lastCheckoutStoppedAt: number | undefined;
let registeredRecordingController: PostHogRecordingController | undefined;
let isStoppingLateRecorder = false;
const nonCheckoutRecordingWindows: NonCheckoutRecordingWindow[] = [];

export function registerPostHogRecordingController(
  controller: PostHogRecordingController | undefined
): void {
  registeredRecordingController = controller;
}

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
  if (value === undefined) {
    lastCheckoutStoppedAt = undefined;
    nonCheckoutRecordingWindows.length = 0;
  } else if (value === true) {
    lastCheckoutStoppedAt = undefined;
  }
}

export function syncPostHogSessionRecording(
  posthogInstance: PostHogRecordingController,
  previousSessionRecording: boolean | undefined,
  nextSessionRecording: boolean
): void {
  registerPostHogRecordingController(posthogInstance);

  if (previousSessionRecording !== true && nextSessionRecording === true) {
    if (
      previousSessionRecording === false &&
      lastCheckoutStoppedAt !== undefined
    ) {
      nonCheckoutRecordingWindows.push({
        start: lastCheckoutStoppedAt,
        end: Date.now(),
      });
      if (nonCheckoutRecordingWindows.length > MAX_NON_CHECKOUT_WINDOWS) {
        nonCheckoutRecordingWindows.shift();
      }
      if (posthogInstance.sessionRecordingStarted?.()) {
        stopLateRecorderSafely(posthogInstance);
      }
    }
    lastCheckoutStoppedAt = undefined;
    activeCheckoutSessionRecording = true;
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
  registerPostHogRecordingController(posthogInstance);
  lastCheckoutStoppedAt = Date.now();
  try {
    posthogInstance.stopSessionRecording?.();
  } finally {
    activeCheckoutSessionRecording = false;
  }
}

function stopLateRecorderSafely(
  posthogInstance: PostHogRecordingController | undefined
): void {
  if (isStoppingLateRecorder || !posthogInstance?.stopSessionRecording) {
    return;
  }

  isStoppingLateRecorder = true;
  try {
    posthogInstance.stopSessionRecording();
  } finally {
    isStoppingLateRecorder = false;
  }
}

function hasNonCheckoutSnapshotEntries(capture: CaptureResult): boolean {
  const pathname = capture.properties?.$pathname;
  if (typeof pathname === 'string' && !isCheckoutPathname(pathname)) {
    return true;
  }

  if (nonCheckoutRecordingWindows.length === 0) {
    return false;
  }

  const snapshotData = capture.properties?.$snapshot_data;
  if (!Array.isArray(snapshotData) || snapshotData.length === 0) {
    return false;
  }

  return snapshotData.some((entry) => {
    if (
      typeof entry !== 'object' ||
      entry === null ||
      typeof (entry as { timestamp?: unknown }).timestamp !== 'number'
    ) {
      return false;
    }

    const ts = (entry as { timestamp: number }).timestamp;
    return nonCheckoutRecordingWindows.some(
      (window) => ts > window.start && ts < window.end
    );
  });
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
  posthogInstance:
    | PostHogRecordingController
    | undefined = registeredRecordingController
): CaptureResult | null {
  if (capture?.event !== '$snapshot') {
    return capture;
  }

  if (hasNonCheckoutSnapshotEntries(capture)) {
    if (activeCheckoutSessionRecording === false) {
      stopLateRecorderSafely(posthogInstance);
    }
    return null;
  }

  if (
    activeCheckoutSessionRecording === false &&
    !isPreStopBufferedSnapshot(capture)
  ) {
    stopLateRecorderSafely(posthogInstance);
    return null;
  }

  return capture;
}
