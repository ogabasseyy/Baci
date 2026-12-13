import { fireEvent } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadChatwootSdkScript } from './load-chatwoot-sdk-script';

afterEach(() => {
  vi.useRealTimers();
  document.getElementById('baci-chatwoot-sdk')?.remove();
});

describe('loadChatwootSdkScript', () => {
  it('releases a stalled script and ignores late completion after navigation', () => {
    vi.useFakeTimers();
    const options = {
      platformOrigin: 'https://support.example.com',
      hasSdk: () => false,
      hasRunStarted: () => false,
      onLoad: vi.fn(),
      onError: vi.fn(),
    };
    const detach = loadChatwootSdkScript(options);
    const stalled = document.getElementById('baci-chatwoot-sdk') as HTMLElement;
    vi.advanceTimersByTime(3_000);
    detach();
    const fallback = vi.fn();
    loadChatwootSdkScript({ ...options, onError: fallback });
    vi.advanceTimersByTime(2_000);
    expect(options.onError).not.toHaveBeenCalled();
    expect(fallback).not.toHaveBeenCalled();
    vi.advanceTimersByTime(3_000);
    expect(fallback).toHaveBeenCalledOnce();
    expect(stalled.isConnected).toBe(false);
    fireEvent.load(stalled);
    expect(options.onLoad).not.toHaveBeenCalled();
    const retry = loadChatwootSdkScript(options);
    fireEvent.load(document.getElementById('baci-chatwoot-sdk') as HTMLElement);
    vi.advanceTimersByTime(10_000);
    expect(options.onLoad).toHaveBeenCalledOnce();
    expect(options.onError).not.toHaveBeenCalled();
    retry();
  });

  it('preserves script error cleanup even after effect cleanup unmounts listeners', () => {
    const firstLoad = vi.fn();
    const firstError = vi.fn();
    const cleanup = loadChatwootSdkScript({
      platformOrigin: 'https://support.example.com',
      hasSdk: () => false,
      hasRunStarted: () => false,
      onLoad: firstLoad,
      onError: firstError,
    });

    const script = document.getElementById('baci-chatwoot-sdk');
    expect(script).not.toBeNull();

    cleanup();
    fireEvent.error(script as HTMLElement);

    expect(firstError).not.toHaveBeenCalled();
    expect(document.getElementById('baci-chatwoot-sdk')).toBeNull();

    const retryLoad = vi.fn();
    const retryError = vi.fn();
    const retryCleanup = loadChatwootSdkScript({
      platformOrigin: 'https://support.example.com',
      hasSdk: () => false,
      hasRunStarted: () => false,
      onLoad: retryLoad,
      onError: retryError,
    });

    const retryScript = document.getElementById('baci-chatwoot-sdk');
    expect(retryScript).not.toBeNull();
    expect(retryError).not.toHaveBeenCalled();

    fireEvent.load(retryScript as HTMLElement);
    expect(retryLoad).toHaveBeenCalledOnce();
    retryCleanup();
  });

  it('invokes onError immediately for an existing script that finished loading without an SDK', () => {
    const firstCleanup = loadChatwootSdkScript({
      platformOrigin: 'https://support.example.com',
      hasSdk: () => false,
      hasRunStarted: () => false,
      onLoad: vi.fn(),
      onError: vi.fn(),
    });
    const script = document.getElementById('baci-chatwoot-sdk') as HTMLElement;
    firstCleanup();

    fireEvent.load(script);

    const nextLoad = vi.fn();
    const nextError = vi.fn();
    const nextCleanup = loadChatwootSdkScript({
      platformOrigin: 'https://support.example.com',
      hasSdk: () => false,
      hasRunStarted: () => false,
      onLoad: nextLoad,
      onError: nextError,
    });

    expect(nextError).toHaveBeenCalledOnce();
    expect(nextLoad).not.toHaveBeenCalled();
    nextCleanup();
  });
});
