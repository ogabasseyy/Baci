import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { logger } from '@/lib/logger';
import { requestChatwootOpen } from './request-chatwoot-open';
import type { ChatwootActiveAddonsModule } from './use-chatwoot-active-addons';

const mocks = vi.hoisted(() => ({
  addonsComponent: (() => null) as ChatwootActiveAddonsModule,
  shouldFail: false,
}));

vi.mock('./chatwoot-active-addons', () => ({
  get default(): ChatwootActiveAddonsModule {
    if (mocks.shouldFail) {
      throw new Error('temporary network blip');
    }
    return mocks.addonsComponent;
  },
}));

import {
  getCachedChatwootActiveAddons,
  loadChatwootActiveAddons,
  resetChatwootActiveAddonsLoaderForTest,
  useChatwootActiveAddons,
} from './use-chatwoot-active-addons';

describe('loadChatwootActiveAddons', () => {
  beforeEach(() => {
    mocks.shouldFail = false;
    mocks.addonsComponent = () => null;
    resetChatwootActiveAddonsLoaderForTest();
    vi.restoreAllMocks();
  });

  it('clears the failed loader promise, logs a warning, and succeeds on retry', async () => {
    const warnSpy = vi.spyOn(logger, 'warn').mockImplementation(() => {});
    const RecoveredAddons: ChatwootActiveAddonsModule = () => null;
    const importer = vi
      .fn<() => Promise<{ default: ChatwootActiveAddonsModule }>>()
      .mockRejectedValueOnce(new Error('chunk fetch failed'))
      .mockResolvedValueOnce({ default: RecoveredAddons });

    const first = await loadChatwootActiveAddons(importer);
    expect(first).toBeNull();
    expect(getCachedChatwootActiveAddons()).toBeNull();
    expect(warnSpy).toHaveBeenCalledWith({
      message: 'Failed to load Chatwoot add-ons',
      error: 'chunk fetch failed',
    });

    const second = await loadChatwootActiveAddons(importer);
    expect(second).toBe(RecoveredAddons);
    expect(getCachedChatwootActiveAddons()).toBe(RecoveredAddons);
    expect(importer).toHaveBeenCalledTimes(2);
  });

  it('deduplicates concurrent loads and returns the cached component afterwards', async () => {
    const LoadedAddons: ChatwootActiveAddonsModule = () => null;
    const importer = vi
      .fn<() => Promise<{ default: ChatwootActiveAddonsModule }>>()
      .mockResolvedValueOnce({ default: LoadedAddons });

    const [a, b] = await Promise.all([
      loadChatwootActiveAddons(importer),
      loadChatwootActiveAddons(importer),
    ]);
    const c = await loadChatwootActiveAddons(importer);

    expect(a).toBe(LoadedAddons);
    expect(b).toBe(LoadedAddons);
    expect(c).toBe(LoadedAddons);
    expect(importer).toHaveBeenCalledTimes(1);
  });
});

describe('useChatwootActiveAddons', () => {
  beforeEach(() => {
    mocks.shouldFail = false;
    mocks.addonsComponent = () => null;
    resetChatwootActiveAddonsLoaderForTest();
    vi.restoreAllMocks();
  });

  it('does not load while disabled and loads once enabled', async () => {
    const { result, rerender } = renderHook(
      ({ enabled }) => useChatwootActiveAddons(enabled),
      { initialProps: { enabled: false } }
    );

    expect(result.current).toBeNull();
    expect(getCachedChatwootActiveAddons()).toBeNull();

    rerender({ enabled: true });

    await waitFor(() => {
      expect(result.current).toBe(mocks.addonsComponent);
    });
  });

  it.each([
    ['online event', () => window.dispatchEvent(new Event('online'))],
    ['open request event', () => requestChatwootOpen()],
    [
      'chatwoot:opened event',
      () => window.dispatchEvent(new Event('chatwoot:opened')),
    ],
  ])('retries and mounts recovered add-ons after a transient failure on %s', async (_label, triggerRetry) => {
    const warnSpy = vi.spyOn(logger, 'warn').mockImplementation(() => {});
    mocks.shouldFail = true;

    const { result } = renderHook(() => useChatwootActiveAddons(true));

    await waitFor(() => {
      expect(warnSpy).toHaveBeenCalledTimes(1);
    });
    expect(result.current).toBeNull();

    mocks.shouldFail = false;

    await act(async () => {
      triggerRetry();
    });

    await waitFor(() => {
      expect(result.current).toBe(mocks.addonsComponent);
    });
  });
});
