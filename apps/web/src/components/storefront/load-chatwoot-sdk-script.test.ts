import { fireEvent } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadChatwootSdkScript } from './load-chatwoot-sdk-script';

afterEach(() => {
  document.getElementById('baci-chatwoot-sdk')?.remove();
});

describe('loadChatwootSdkScript', () => {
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
