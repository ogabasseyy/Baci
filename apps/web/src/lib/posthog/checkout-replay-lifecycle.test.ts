import type { CaptureResult } from 'posthog-js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  dropLateCheckoutSnapshot,
  registerPostHogRecordingController,
  setActiveCheckoutSessionRecording,
  stopCheckoutSessionRecording,
  syncPostHogSessionRecording,
} from './checkout-replay-lifecycle';

afterEach(() => {
  registerPostHogRecordingController(undefined);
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

  it('preserves delayed compression flushes from before stop while dropping post-stop destination snapshots', async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date('2026-12-03T12:00:00.000Z'));
      const stoppedAt = Date.now();
      const { stopCheckoutSessionRecording } = await import(
        './checkout-replay-lifecycle'
      );
      const stopSessionRecording = vi.fn();
      setActiveCheckoutSessionRecording(true);
      stopCheckoutSessionRecording({ stopSessionRecording });

      await vi.advanceTimersByTimeAsync(150);

      const preStopCompressed = {
        event: '$snapshot',
        properties: {
          $pathname: '/checkout',
          $snapshot_data: [{ timestamp: stoppedAt - 50, type: 3 }],
        },
      } as unknown as CaptureResult;
      expect(
        dropLateCheckoutSnapshot(preStopCompressed, { stopSessionRecording })
      ).toBe(preStopCompressed);

      const postStopDestination = {
        event: '$snapshot',
        properties: {
          $pathname: '/orders',
          $snapshot_data: [{ timestamp: stoppedAt + 100, type: 2 }],
        },
      } as unknown as CaptureResult;
      expect(
        dropLateCheckoutSnapshot(postStopDestination, { stopSessionRecording })
      ).toBeNull();
      expect(stopSessionRecording).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('stops the registered controller when dropLateCheckoutSnapshot is called without an explicit controller', () => {
    const stopSessionRecording = vi.fn();
    registerPostHogRecordingController({ stopSessionRecording });
    setActiveCheckoutSessionRecording(false);

    const result = dropLateCheckoutSnapshot({
      event: '$snapshot',
      properties: {},
    } as CaptureResult);

    expect(result).toBeNull();
    expect(stopSessionRecording).toHaveBeenCalledOnce();
  });

  it('restarts a late-running recorder and rejects non-checkout interval snapshots on checkout re-entry', async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date('2026-12-03T12:00:00.000Z'));
      const callOrder: string[] = [];
      let recordingStarted = false;
      const controller = {
        sessionRecordingStarted: vi.fn(() => recordingStarted),
        startSessionRecording: vi.fn(() => {
          callOrder.push('start');
          recordingStarted = true;
        }),
        stopSessionRecording: vi.fn(() => {
          callOrder.push('stop');
          recordingStarted = false;
        }),
      };

      setActiveCheckoutSessionRecording(true);
      stopCheckoutSessionRecording(controller);
      const stoppedAt = Date.now();

      await vi.advanceTimersByTimeAsync(1500);
      // Simulate late recorder.js finishing load on an excluded page.
      recordingStarted = true;

      syncPostHogSessionRecording(controller, false, true);

      expect(callOrder).toEqual(['stop', 'stop', 'start']);

      // Even if a buffered account-page snapshot flushes after re-enabling, drop it.
      const lateAccountSnapshot = {
        event: '$snapshot',
        properties: {
          $pathname: '/checkout',
          $snapshot_data: [{ timestamp: stoppedAt + 500, type: 2 }],
        },
      } as unknown as CaptureResult;
      expect(dropLateCheckoutSnapshot(lateAccountSnapshot)).toBeNull();

      // Also drop snapshots tagged with a non-checkout pathname even when active.
      const nonCheckoutPathSnapshot = {
        event: '$snapshot',
        properties: {
          $pathname: '/account',
          $snapshot_data: [{ timestamp: Date.now() + 50, type: 2 }],
        },
      } as unknown as CaptureResult;
      expect(dropLateCheckoutSnapshot(nonCheckoutPathSnapshot)).toBeNull();

      const freshCheckoutSnapshot = {
        event: '$snapshot',
        properties: {
          $pathname: '/checkout',
          $snapshot_data: [{ timestamp: Date.now() + 100, type: 2 }],
        },
      } as unknown as CaptureResult;
      expect(dropLateCheckoutSnapshot(freshCheckoutSnapshot)).toBe(
        freshCheckoutSnapshot
      );
    } finally {
      vi.useRealTimers();
    }
  });
});
