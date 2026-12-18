import { beforeEach, describe, expect, it, jest } from '@jest/globals';

const mockWarn = jest.fn();
const mockInfo = jest.fn();
const mockError = jest.fn();
const mockCapture = jest.fn();
const mockCaptureException = jest.fn();
const mockRegister = jest.fn();
const mockScreen = jest.fn();
const mockIdentify = jest.fn();
const mockReset = jest.fn();

jest.mock('@/lib/logger', () => ({
  createLogger: () => ({
    warn: mockWarn,
    info: mockInfo,
    error: mockError,
  }),
}));

jest.mock('expo-constants', () => ({
  expoConfig: {
    version: '2.3.4',
    extra: {
      posthogApiKey: 'ph_test',
      posthogHost: 'https://posthog.example.com',
      apiUrl: 'https://api.usebaci.com',
      merchantId: 'merchant-1',
      merchantSlug: 'ogabassey',
      merchantDomain: 'ogabassey.com',
    },
  },
}));

jest.mock('posthog-react-native', () =>
  jest.fn().mockImplementation(() => ({
    capture: mockCapture,
    captureException: mockCaptureException,
    register: mockRegister,
    screen: mockScreen,
    identify: mockIdentify,
    reset: mockReset,
  }))
);

describe('analytics core resilience (clock-skew uuidv7 errors)', () => {
  beforeEach(() => {
    jest.resetModules();
    jest.clearAllMocks();
  });

  it('swallows synchronous PostHog RangeError across capture, screen, identify, reset, and exception calls', async () => {
    const uuidRangeError = new RangeError('invalid field value');
    mockCapture.mockImplementation(() => {
      throw uuidRangeError;
    });
    mockScreen.mockImplementation(() => {
      throw uuidRangeError;
    });
    mockIdentify.mockImplementation(() => {
      throw uuidRangeError;
    });
    mockReset.mockImplementation(() => {
      throw uuidRangeError;
    });
    mockCaptureException.mockImplementation(() => {
      throw uuidRangeError;
    });

    const {
      initAnalytics,
      trackEvent,
      trackScreen,
      identifyUser,
      setUserProperties,
      resetUser,
      captureException,
    } = await import('./analytics-core');

    initAnalytics();

    expect(() => trackEvent('product_viewed', { id: 'p1' })).not.toThrow();
    expect(() => trackScreen('Product')).not.toThrow();
    expect(() => identifyUser('user-1', { name: 'Ada' })).not.toThrow();
    expect(() => setUserProperties({ loyaltyPoints: 10 })).not.toThrow();
    expect(() => resetUser()).not.toThrow();
    expect(() => captureException(new Error('handled'))).not.toThrow();

    expect(mockWarn).toHaveBeenCalledWith(
      'PostHog capture failed:',
      uuidRangeError
    );
    expect(mockWarn).toHaveBeenCalledWith(
      'PostHog screen failed:',
      uuidRangeError
    );
    expect(mockWarn).toHaveBeenCalledWith(
      'PostHog identify failed:',
      uuidRangeError
    );
    expect(mockWarn).toHaveBeenCalledWith(
      'PostHog setUserProperties failed:',
      uuidRangeError
    );
    expect(mockWarn).toHaveBeenCalledWith(
      'PostHog reset failed:',
      uuidRangeError
    );
    expect(mockWarn).toHaveBeenCalledWith(
      'PostHog captureException failed:',
      uuidRangeError
    );
  });

  it('continues flushing remaining pending events if one queued capture throws', async () => {
    const uuidRangeError = new RangeError('invalid field value');
    mockCapture
      .mockImplementationOnce(() => {
        throw uuidRangeError;
      })
      .mockImplementationOnce(() => undefined);

    const { initAnalytics, trackEvent } = await import('./analytics-core');

    trackEvent('queued_first');
    trackEvent('queued_second');

    expect(() => initAnalytics()).not.toThrow();
    expect(mockCapture).toHaveBeenCalledTimes(2);
    expect(mockCapture).toHaveBeenNthCalledWith(
      2,
      'queued_second',
      {},
      expect.objectContaining({ timestamp: expect.any(Date) })
    );
    expect(mockInfo).toHaveBeenCalledWith('PostHog initialized');
  });

  it('catches rejected promises returned by PostHog register without unhandled rejections', async () => {
    const registerError = new Error('storage unavailable');
    mockRegister.mockReturnValueOnce(Promise.reject(registerError));

    const { initAnalytics } = await import('./analytics-core');

    expect(() => initAnalytics()).not.toThrow();
    await new Promise((resolve) => setImmediate(resolve));

    expect(mockWarn).toHaveBeenCalledWith(
      'PostHog register failed:',
      registerError
    );
  });
});
