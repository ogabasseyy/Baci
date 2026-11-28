import { afterEach, describe, expect, it, vi } from 'vitest';

async function importBoundary() {
  vi.resetModules();
  return await import('@/lib/posthog/checkout-recording-boundary');
}

function createRecorder(recording: boolean) {
  return {
    isRecordingConfigured: vi.fn(() => recording),
    stop: vi.fn(),
  };
}

describe('checkout recording boundary', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('does nothing before a recorder is connected', async () => {
    const { stopCheckoutRecordingBeforeLeaving } = await importBoundary();

    expect(() => stopCheckoutRecordingBeforeLeaving('/account')).not.toThrow();
  });

  it('stops a running recorder when the next route is not checkout', async () => {
    vi.stubGlobal('location', { hostname: 'ogabassey.com' });
    const boundary = await importBoundary();
    const recorder = createRecorder(true);
    boundary.connectCheckoutRecorder(recorder);

    boundary.stopCheckoutRecordingBeforeLeaving('/order-success');

    expect(recorder.stop).toHaveBeenCalledOnce();
  });

  it('keeps recording across checkout steps', async () => {
    vi.stubGlobal('location', { hostname: 'ogabassey.com' });
    const boundary = await importBoundary();
    const recorder = createRecorder(true);
    boundary.connectCheckoutRecorder(recorder);

    boundary.stopCheckoutRecordingBeforeLeaving('/checkout/bnpl');

    expect(recorder.stop).not.toHaveBeenCalled();
  });

  it('leaves an idle recorder alone', async () => {
    vi.stubGlobal('location', { hostname: 'ogabassey.com' });
    const boundary = await importBoundary();
    const recorder = createRecorder(false);
    boundary.connectCheckoutRecorder(recorder);

    boundary.stopCheckoutRecordingBeforeLeaving('/account');

    expect(recorder.stop).not.toHaveBeenCalled();
  });
});
