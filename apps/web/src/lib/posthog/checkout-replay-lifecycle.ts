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

let activeCheckoutSessionRecording: boolean | undefined;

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
}

export function syncPostHogSessionRecording(
  posthogInstance: PostHogRecordingController,
  previousSessionRecording: boolean | undefined,
  nextSessionRecording: boolean
): void {
  if (previousSessionRecording !== true && nextSessionRecording === true) {
    posthogInstance.startSessionRecording?.();
    return;
  }

  if (previousSessionRecording === true && nextSessionRecording === false) {
    posthogInstance.stopSessionRecording?.();
  }
}

export function stopCheckoutSessionRecording(
  posthogInstance: PostHogRecordingController
): void {
  try {
    posthogInstance.stopSessionRecording?.();
  } finally {
    activeCheckoutSessionRecording = false;
  }
}

/**
 * Prevents late-loading `recorder.js` instances from uploading destination-page
 * `$snapshot` payloads if the shopper already left checkout before script load.
 */
export function dropLateCheckoutSnapshot(
  capture: CaptureResult | null,
  posthogInstance?: PostHogRecordingController
): CaptureResult | null {
  if (
    capture?.event === '$snapshot' &&
    activeCheckoutSessionRecording === false
  ) {
    posthogInstance?.stopSessionRecording?.();
    return null;
  }

  return capture;
}
