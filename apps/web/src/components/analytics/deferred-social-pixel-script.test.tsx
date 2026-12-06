import { act, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SocialPixelScriptProps } from './social-pixel-scripts';

describe('DeferredSocialPixelScript', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
  });

  it('loads and renders SocialPixelScript when dynamic import succeeds', async () => {
    const scriptSpy = vi.fn<(props: SocialPixelScriptProps) => void>();

    vi.doMock('@/lib/logger', () => ({
      logger: { warn: vi.fn() },
    }));
    vi.doMock('./social-pixel-scripts', () => ({
      default: (props: SocialPixelScriptProps) => {
        scriptSpy(props);
        return (
          <div
            data-testid="social-pixel-script"
            data-vendor={props.vendor}
            data-pixel-id={props.pixelId}
          />
        );
      },
    }));

    const { DeferredSocialPixelScript } = await import(
      './deferred-social-pixel-script'
    );
    const onReady = vi.fn();

    render(
      <DeferredSocialPixelScript
        vendor="tiktok"
        pixelId="TT123"
        onReady={onReady}
      />
    );

    await waitFor(() => {
      expect(screen.getByTestId('social-pixel-script')).toBeInTheDocument();
    });
    expect(scriptSpy).toHaveBeenCalledWith({
      vendor: 'tiktok',
      pixelId: 'TT123',
      onReady,
    });
  });

  it('logs a warning and renders null when dynamic import rejects', async () => {
    const warnSpy = vi.fn();

    vi.doMock('@/lib/logger', () => ({
      logger: { warn: warnSpy },
    }));
    vi.doMock('./social-pixel-scripts', async () =>
      Promise.reject(new Error('Chunk load failed'))
    );

    const { DeferredSocialPixelScript } = await import(
      './deferred-social-pixel-script'
    );

    const { container } = render(
      <DeferredSocialPixelScript
        vendor="snapchat"
        pixelId="SC123"
        onReady={vi.fn()}
      />
    );

    await waitFor(() => {
      expect(warnSpy).toHaveBeenCalledWith({
        message: 'Failed to load social pixel scripts',
        error: expect.any(String),
      });
    });
    expect(warnSpy.mock.calls[0]?.[0].error.length).toBeGreaterThan(0);
    expect(container).toBeEmptyDOMElement();
  });

  it('retries and renders SocialPixelScript after a transient failure when online fires', async () => {
    const warnSpy = vi.fn();
    let shouldFail = true;

    vi.doMock('@/lib/logger', () => ({
      logger: { warn: warnSpy },
    }));
    vi.doMock('./social-pixel-scripts', () => ({
      get default() {
        if (shouldFail) {
          throw new Error('Temporary offline error');
        }
        return (props: SocialPixelScriptProps) => (
          <div
            data-testid="social-pixel-script"
            data-vendor={props.vendor}
            data-pixel-id={props.pixelId}
          />
        );
      },
    }));

    const { DeferredSocialPixelScript } = await import(
      './deferred-social-pixel-script'
    );
    const onReady = vi.fn();

    render(
      <DeferredSocialPixelScript
        vendor="tiktok"
        pixelId="TT123"
        onReady={onReady}
      />
    );

    await waitFor(() => {
      expect(warnSpy).toHaveBeenCalledTimes(1);
    });
    expect(screen.queryByTestId('social-pixel-script')).not.toBeInTheDocument();

    shouldFail = false;

    await act(async () => {
      window.dispatchEvent(new Event('online'));
    });

    await waitFor(() => {
      expect(screen.getByTestId('social-pixel-script')).toBeInTheDocument();
    });
  });

  it('retries and renders SocialPixelScript when remounted after a failed import', async () => {
    const warnSpy = vi.fn();
    let shouldFail = true;

    vi.doMock('@/lib/logger', () => ({
      logger: { warn: warnSpy },
    }));
    vi.doMock('./social-pixel-scripts', () => ({
      get default() {
        if (shouldFail) {
          throw new Error('Temporary offline error');
        }
        return (props: SocialPixelScriptProps) => (
          <div
            data-testid="social-pixel-script"
            data-vendor={props.vendor}
            data-pixel-id={props.pixelId}
          />
        );
      },
    }));

    const { DeferredSocialPixelScript } = await import(
      './deferred-social-pixel-script'
    );

    const first = render(
      <DeferredSocialPixelScript
        vendor="snapchat"
        pixelId="SC123"
        onReady={vi.fn()}
      />
    );

    await waitFor(() => {
      expect(warnSpy).toHaveBeenCalledTimes(1);
    });
    first.unmount();

    shouldFail = false;

    render(
      <DeferredSocialPixelScript
        vendor="snapchat"
        pixelId="SC123"
        onReady={vi.fn()}
      />
    );

    await waitFor(() => {
      expect(screen.getByTestId('social-pixel-script')).toBeInTheDocument();
    });
  });
});
