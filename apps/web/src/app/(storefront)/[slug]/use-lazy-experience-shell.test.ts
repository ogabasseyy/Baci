// @vitest-environment jsdom
import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ExperienceBoundaryData } from '@/lib/experience/storefront-runtime';

const mocks = vi.hoisted(() => ({
  warn: vi.fn(),
}));

vi.mock('@/lib/logger', () => ({
  logger: { info: vi.fn(), warn: mocks.warn, error: vi.fn() },
}));

const boundaryData = {
  title: 'Acme Store',
  canonicalUrl: 'https://shop.example.com/acme',
  manifest: {
    buildDigest: 'b',
    policyRevision: 'p',
    routes: [{ path: '/', view: 'home' }],
  },
  launch: {
    instanceId: 'inst-1',
    canonicalBase: 'https://shop.example.com/acme',
  },
  bootstrap: {
    route: { epoch: 1, canonicalPath: '/acme' },
    catalog: { products: [] },
  },
} as unknown as ExperienceBoundaryData;

describe('useLazyExperienceShell', () => {
  beforeEach(() => {
    mocks.warn.mockClear();
    vi.resetModules();
  });

  it('loads ExperienceShellRuntime and exposes an active controller', async () => {
    const MockRuntime = () => null;
    vi.doMock(
      '@/components/storefront/experience/ExperienceShellRuntime',
      () => ({
        ExperienceShellRuntime: MockRuntime,
      })
    );

    const { useLazyExperienceShell } = await import(
      './use-lazy-experience-shell'
    );
    const { result } = renderHook(() => useLazyExperienceShell('acme'));

    await waitFor(() => {
      expect(result.current.LoadedRuntime).toBe(MockRuntime);
    });
    expect(result.current.loadFailed).toBe(false);
  });

  it('fails the controller on chunk error, logs a warning, and resets the controller on online recovery', async () => {
    vi.doMock(
      '@/components/storefront/experience/ExperienceShellRuntime',
      () => {
        throw new Error('chunk failed');
      }
    );

    const { useLazyExperienceShell } = await import(
      './use-lazy-experience-shell'
    );
    const { result } = renderHook(() => useLazyExperienceShell('acme'));

    act(() => {
      result.current.controller.activate('lease-1', boundaryData);
    });

    await waitFor(() => {
      expect(result.current.loadFailed).toBe(true);
    });
    expect(result.current.controller.getSnapshot()?.active).toBe(false);
    expect(mocks.warn).toHaveBeenCalledWith(
      expect.objectContaining({
        message: 'Failed to load ExperienceShellRuntime chunk',
        merchantSlug: 'acme',
        attempt: 1,
      })
    );

    const RecoveredRuntime = () => null;
    vi.doMock(
      '@/components/storefront/experience/ExperienceShellRuntime',
      () => ({
        ExperienceShellRuntime: RecoveredRuntime,
      })
    );

    act(() => {
      window.dispatchEvent(new Event('online'));
    });

    await waitFor(() => {
      expect(result.current.LoadedRuntime).toBe(RecoveredRuntime);
    });
    expect(result.current.loadFailed).toBe(false);
    expect(result.current.controller.getSnapshot()).toBeNull();
  });
});
