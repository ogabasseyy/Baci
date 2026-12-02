import { recordCrashBreadcrumb } from '@/lib/crash-diagnostics';
import {
  getSplashMotion,
  resetSplashMotionLoaderForTest,
} from './splash-motion';

jest.mock('@/lib/crash-diagnostics', () => ({
  recordCrashBreadcrumb: jest.fn(),
}));

describe('getSplashMotion', () => {
  beforeEach(() => {
    jest.resetModules();
    jest.clearAllMocks();
    resetSplashMotionLoaderForTest();
  });

  it('returns the native SplashMotion module when available', () => {
    const mockHide = jest.fn();
    const mockIsVisible = jest.fn(() => true);
    const mockWaitForIntro = jest.fn();

    jest.doMock('react-native-splash-motion', () => ({
      __esModule: true,
      default: {
        hide: mockHide,
        isVisible: mockIsVisible,
        waitForIntro: mockWaitForIntro,
      },
    }));

    const splashMotion = getSplashMotion();
    expect(splashMotion).not.toBeNull();
    expect(splashMotion?.hide).toBe(mockHide);
    expect(splashMotion?.isVisible?.()).toBe(true);
    expect(recordCrashBreadcrumb).not.toHaveBeenCalled();
  });

  it('catches Nitro HybridObject initialization errors and returns null instead of crashing module evaluation', () => {
    const isolatedBreadcrumb = jest.fn();

    let loadedModule: ReturnType<typeof getSplashMotion> = null;
    jest.isolateModules(() => {
      jest.doMock('@/lib/crash-diagnostics', () => ({
        recordCrashBreadcrumb: isolatedBreadcrumb,
      }));
      jest.doMock('react-native-splash-motion', () => {
        throw new Error(
          'NitroModulesProxy.createHybridObject(...): java.lang.NoSuchMethodError: no non-static method "Lcom/margelo/nitro/splashmotion/HybridSplashMotion;.<init>()V"'
        );
      });
      const { getSplashMotion: isolatedGetSplashMotion } =
        require('./splash-motion') as typeof import('./splash-motion');
      loadedModule = isolatedGetSplashMotion();
    });

    expect(loadedModule).toBeNull();
    expect(isolatedBreadcrumb).toHaveBeenCalledWith(
      'splash_motion:load_failed',
      expect.objectContaining({
        message: expect.stringContaining('HybridSplashMotion'),
      })
    );
  });
});
