import { afterEach, describe, expect, it, vi } from 'vitest';

async function importBoundary() {
  vi.resetModules();
  return await import('@/lib/posthog/checkout-recording-boundary');
}

function createRecorder(recording: boolean) {
  return {
    isRecordingConfigured: vi.fn(() => recording),
    refresh: vi.fn(),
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

  it('asks the recorder to start once a checkout is declared recordable', async () => {
    const boundary = await importBoundary();
    const recorder = createRecorder(false);
    boundary.connectCheckoutRecorder(recorder);
    expect(boundary.isRecordableCheckoutDeclared()).toBe(false);

    boundary.declareRecordableCheckout();

    expect(boundary.isRecordableCheckoutDeclared()).toBe(true);
    expect(recorder.refresh).toHaveBeenCalledOnce();
  });

  it('stops only when the last recordable checkout is withdrawn', async () => {
    const boundary = await importBoundary();
    const recorder = createRecorder(true);
    boundary.connectCheckoutRecorder(recorder);
    const first = boundary.declareRecordableCheckout();
    const second = boundary.declareRecordableCheckout();

    first();
    first();
    expect(recorder.stop).not.toHaveBeenCalled();
    expect(boundary.isRecordableCheckoutDeclared()).toBe(true);

    second();
    expect(recorder.stop).toHaveBeenCalledOnce();
    expect(boundary.isRecordableCheckoutDeclared()).toBe(false);
  });
});
