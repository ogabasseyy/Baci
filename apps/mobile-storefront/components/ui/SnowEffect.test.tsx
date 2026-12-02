import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { render } from '@testing-library/react-native';
import { Platform } from 'react-native';
import { SnowEffect } from './SnowEffect';
import { StartupMotionProvider } from './StartupMotionProvider';

jest.mock('react-native-reanimated', () => {
  const { View: MockView } = require('react-native');
  return {
    __esModule: true,
    default: { View: MockView },
    cancelAnimation: jest.fn(),
    Easing: { bezier: jest.fn(() => jest.fn()) },
    useAnimatedStyle: jest.fn(() => ({})),
    useReducedMotion: jest.fn(() => false),
    useSharedValue: jest.fn((value: unknown) => ({
      value,
      get: () => value,
      set: jest.fn(),
    })),
    withDelay: jest.fn((_delay: number, anim: unknown) => anim),
    withRepeat: jest.fn((anim: unknown) => anim),
    withTiming: jest.fn((value: unknown) => value),
  };
});

jest.mock('@/stores/theme-store', () => ({
  useThemeStore: (selector: (s: { theme: string }) => unknown) =>
    selector({ theme: 'santa' }),
}));

jest.mock('@/lib/seasonal', () => ({
  SEASONAL: {
    getTokens: () => ({
      isSanta: true,
      snowColor: '#FFFFFF',
    }),
  },
}));

describe('SnowEffect performance safeguards', () => {
  const originalPlatformOS = Platform.OS;

  afterEach(() => {
    Object.defineProperty(Platform, 'OS', {
      configurable: true,
      value: originalPlatformOS,
    });
  });

  it('does not mount snow animations while startup motion is paused', () => {
    const view = render(
      <StartupMotionProvider enabled={false}>
        <SnowEffect />
      </StartupMotionProvider>
    );

    expect(view.toJSON()).toBeNull();
  });

  it('caps flake count to 18 on Android to reduce GPU overdraw during scrolling', () => {
    Object.defineProperty(Platform, 'OS', {
      configurable: true,
      value: 'android',
    });

    const view = render(
      <StartupMotionProvider enabled>
        <SnowEffect />
      </StartupMotionProvider>
    );
    const tree = view.toJSON() as { children?: unknown[] } | null;

    expect(tree?.children).toHaveLength(18);
  });

  it('renders 32 flakes on iOS when startup motion is enabled', () => {
    Object.defineProperty(Platform, 'OS', {
      configurable: true,
      value: 'ios',
    });

    const view = render(
      <StartupMotionProvider enabled>
        <SnowEffect />
      </StartupMotionProvider>
    );
    const tree = view.toJSON() as { children?: unknown[] } | null;

    expect(tree?.children).toHaveLength(32);
  });
});
