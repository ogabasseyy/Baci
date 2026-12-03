import type { CaptureResult } from 'posthog-js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  dropLateCheckoutSnapshot,
  setActiveCheckoutSessionRecording,
} from './checkout-replay-lifecycle';

afterEach(() => {
  setActiveCheckoutSessionRecording(undefined);
});

describe('dropLateCheckoutSnapshot', () => {
  it('drops $snapshot payloads and stops recording when checkout recording is inactive', () => {
    const stopSessionRecording = vi.fn();
    setActiveCheckoutSessionRecording(false);

    const result = dropLateCheckoutSnapshot(
      { event: '$snapshot', properties: {} } as CaptureResult,
      { stopSessionRecording }
    );

    expect(result).toBeNull();
    expect(stopSessionRecording).toHaveBeenCalledOnce();
  });

  it('allows $snapshot payloads when checkout recording is active', () => {
    const stopSessionRecording = vi.fn();
    const snapshot = { event: '$snapshot', properties: {} } as CaptureResult;
    setActiveCheckoutSessionRecording(true);

    const result = dropLateCheckoutSnapshot(snapshot, { stopSessionRecording });

    expect(result).toBe(snapshot);
    expect(stopSessionRecording).not.toHaveBeenCalled();
  });

  it('does not drop non-snapshot events when checkout recording is inactive', () => {
    const stopSessionRecording = vi.fn();
    const pageview = { event: '$pageview', properties: {} } as CaptureResult;
    setActiveCheckoutSessionRecording(false);

    const result = dropLateCheckoutSnapshot(pageview, { stopSessionRecording });

    expect(result).toBe(pageview);
    expect(stopSessionRecording).not.toHaveBeenCalled();
  });

  it('preserves synchronous buffered checkout snapshots flushed during stop', async () => {
    const { stopCheckoutSessionRecording } = await import(
      './checkout-replay-lifecycle'
    );
    const snapshot = { event: '$snapshot', properties: {} } as CaptureResult;
    let flushedResult: CaptureResult | null = null;
    setActiveCheckoutSessionRecording(true);

    stopCheckoutSessionRecording({
      stopSessionRecording: () => {
        flushedResult = dropLateCheckoutSnapshot(snapshot, {});
      },
    });

    expect(flushedResult).toBe(snapshot);
    expect(dropLateCheckoutSnapshot(snapshot, {})).toBeNull();
  });
});
