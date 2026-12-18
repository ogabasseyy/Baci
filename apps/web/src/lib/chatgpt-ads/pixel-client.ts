'use client';

// Owns the browser-only Pixel queue; keep window-backed tracking behind this client boundary.

import { isAnalyticsAllowed } from '@/lib/analytics-consent';

type PixelQueue = ((...args: unknown[]) => void) & { q?: unknown[][] };
type PixelWindow = Window & { oaiq?: PixelQueue };
export function chatgptQueue(): PixelQueue | undefined {
  if (typeof window === 'undefined') return undefined;
  const target = window as PixelWindow;
  if (!target.oaiq) {
    const pending: unknown[][] = [];
    target.oaiq = Object.assign(
      (...args: unknown[]) => {
        pending.push(args);
      },
      { q: pending }
    );
  }
  return target.oaiq;
}
// A failed clear must survive the component that initiated it. Block this
// pixel's next measurement until the SDK accepts the identity reset.
const pendingClears = new Set<string>();
export function clearChatgptIdentity(pixelId: string) {
  pendingClears.add(pixelId);
  try {
    const queue = chatgptQueue();
    if (!queue) return;
    queue('init', { pixelId, user: {} });
    pendingClears.delete(pixelId);
  } catch {
    /* Retry before the next event. */
  }
}
export function measurementQueue(pixelId: string) {
  if (pendingClears.has(pixelId)) clearChatgptIdentity(pixelId);
  return pendingClears.has(pixelId) ? undefined : chatgptQueue();
}
export function setChatgptMeasurementConsent(allowed: boolean): void {
  chatgptQueue()?.('consent', allowed);
}
const CHATGPT_PIXEL_ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;

export function isValidChatgptPixelId(pixelId: string): boolean {
  return CHATGPT_PIXEL_ID_PATTERN.test(pixelId);
}

export function initializeChatgptPixel(
  pixelId: string,
  allowed: boolean
): void {
  if (!isValidChatgptPixelId(pixelId)) return;
  const pixel = chatgptQueue();
  pixel?.('consent', allowed);
  pixel?.('init', { pixelId });
}
export function measureChatgptPage(pixelId: string): void {
  if (!isValidChatgptPixelId(pixelId) || !isAnalyticsAllowed()) return;
  measurementQueue(pixelId)?.('measureSingle', pixelId, 'page_viewed', {
    type: 'contents',
  });
}
