import { jest } from '@jest/globals';
import * as Sentry from '@sentry/react-native';
import { renderHook } from '@testing-library/react-native';
import { trackScreen } from '@/services/analytics-core';
import { useRouteDiagnostics } from './use-route-diagnostics';

const mockSegments = jest.fn<() => string[]>();
jest.mock('expo-router', () => ({ useSegments: () => mockSegments() }));
jest.mock('@sentry/react-native', () => ({
  addBreadcrumb: jest.fn(),
  setTag: jest.fn(),
}));
jest.mock('@/services/analytics-core', () => ({
  trackScreen: jest.fn(),
}));

describe('route diagnostics', () => {
  beforeEach(() => jest.clearAllMocks());

  it('records route patterns and transitions without resolved IDs or query parameters', () => {
    mockSegments.mockReturnValue(['(tabs)']);
    const { rerender } = renderHook(() => useRouteDiagnostics());
    mockSegments.mockReturnValue(['product', '[slug]']);
    rerender({});
    expect(Sentry.setTag).toHaveBeenLastCalledWith('route', '/product/[slug]');
    expect(Sentry.addBreadcrumb).toHaveBeenLastCalledWith({
      category: 'navigation',
      message: 'route_changed',
      level: 'info',
      data: { from: '/(tabs)', to: '/product/[slug]' },
    });
    rerender({});
    expect(Sentry.addBreadcrumb).toHaveBeenCalledTimes(2);
    expect(trackScreen).toHaveBeenNthCalledWith(1, '/(tabs)', undefined);
    expect(trackScreen).toHaveBeenNthCalledWith(2, '/product/[slug]', {
      previous_screen: '/(tabs)',
    });
  });

  it('logs only a coarse, non-sensitive route category', () => {
    const log = jest.spyOn(console, 'info').mockImplementation(() => {});
    try {
      mockSegments.mockReturnValue(['cart']);
      const { rerender } = renderHook(() => useRouteDiagnostics());
      expect(log).toHaveBeenCalledWith('[StartupRoute]', 'route', 'cart');
      mockSegments.mockReturnValue(['product', 'private-id']);
      rerender({});
      expect(log).toHaveBeenLastCalledWith('[StartupRoute]', 'route', 'other');
    } finally {
      log.mockRestore();
    }
  });

  it('does not interrupt rendering when native telemetry fails', () => {
    mockSegments.mockReturnValue(['checkout']);
    jest.mocked(Sentry.setTag).mockImplementationOnce(() => {
      throw new Error('native unavailable');
    });
    expect(() => renderHook(() => useRouteDiagnostics())).not.toThrow();
  });
});
