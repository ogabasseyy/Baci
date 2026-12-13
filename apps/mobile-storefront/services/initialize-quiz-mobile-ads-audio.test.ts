import { beforeEach, describe, expect, it, jest } from '@jest/globals';

const mockRequestInfoUpdate = jest.fn<() => Promise<unknown>>();
const mockLoadForm = jest.fn<() => Promise<unknown>>();
const mockGetConsentInfo = jest.fn<() => Promise<{ canRequestAds: boolean }>>();
const mockInitialize = jest.fn<() => Promise<unknown>>();
const mockSetRequestConfiguration = jest.fn<() => Promise<void>>();
const mockSetAppMuted = jest.fn<(muted: boolean) => Promise<void>>();
const mockSetAppVolume = jest.fn<(volume: number) => Promise<void>>();
let mockSupportsAppMuted = true;

jest.mock('@/lib/logger', () => ({
  createLogger: () => ({ warn: jest.fn() }),
}));

jest.mock('react-native-google-mobile-ads', () => ({
  __esModule: true,
  AdsConsent: {
    requestInfoUpdate: mockRequestInfoUpdate,
    loadAndShowConsentFormIfRequired: mockLoadForm,
    getConsentInfo: mockGetConsentInfo,
  },
  MaxAdContentRating: { MA: 'MA', T: 'T' },
  default: () => ({
    initialize: mockInitialize,
    setAppMuted: mockSupportsAppMuted ? mockSetAppMuted : undefined,
    setAppVolume: mockSetAppVolume,
    setRequestConfiguration: mockSetRequestConfiguration,
  }),
}));

async function loadInitializer() {
  return import('./initialize-quiz-mobile-ads');
}

describe('quiz mobile ads audio', () => {
  beforeEach(() => {
    jest.resetModules();
    mockRequestInfoUpdate.mockReset().mockResolvedValue({});
    mockLoadForm.mockReset().mockResolvedValue({});
    mockGetConsentInfo.mockReset().mockResolvedValue({ canRequestAds: true });
    mockInitialize.mockReset().mockResolvedValue({});
    mockSetRequestConfiguration.mockReset().mockResolvedValue(undefined);
    mockSetAppMuted.mockReset().mockResolvedValue(undefined);
    mockSetAppVolume.mockReset().mockResolvedValue(undefined);
    mockSupportsAppMuted = true;
  });

  it('mutes video ads after SDK initialization and before returning ready', async () => {
    const { initializeQuizMobileAds } = await loadInitializer();

    await initializeQuizMobileAds();
    await initializeQuizMobileAds();

    expect(mockSetAppMuted).toHaveBeenCalledTimes(1);
    expect(mockSetAppMuted).toHaveBeenCalledWith(true);
    expect(mockSetAppVolume).not.toHaveBeenCalled();
    expect(mockInitialize.mock.invocationCallOrder[0]).toBeLessThan(
      mockSetAppMuted.mock.invocationCallOrder[0]
    );
  });

  it('sets ad volume to zero when the native mute method is unavailable', async () => {
    mockSupportsAppMuted = false;
    const { initializeQuizMobileAds } = await loadInitializer();

    await initializeQuizMobileAds();

    expect(mockSetAppVolume).toHaveBeenCalledWith(0);
  });
});
