import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ComponentType, ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const dynamicMockState = vi.hoisted(() => ({
  loadingFallback: null as null | (() => ReactNode),
}));

vi.mock('next/dynamic', async () => {
  const { lazy, Suspense } = await import('react');
  return {
    default: (
      loader: () => Promise<
        | ComponentType<Record<string, unknown>>
        | { default: ComponentType<Record<string, unknown>> }
      >,
      options?: { loading?: () => ReactNode }
    ) => {
      dynamicMockState.loadingFallback = options?.loading ?? null;
      const LazyComponent = lazy(async () => {
        const resolved = await loader();
        return typeof resolved === 'function'
          ? { default: resolved }
          : resolved;
      });
      const Fallback = options?.loading;
      return function DynamicComponent(props: Record<string, unknown>) {
        return (
          <Suspense fallback={Fallback ? <Fallback /> : null}>
            <LazyComponent {...props} />
          </Suspense>
        );
      };
    },
  };
});

const mocks = vi.hoisted(() => ({
  fetchWithCsrf: vi.fn(),
  useMerchantSafe: vi.fn(),
  extractVideoFrames: vi.fn(),
}));

vi.mock('@/lib/storefront/extract-video-frames', () => ({
  extractVideoFrames: mocks.extractVideoFrames,
}));

vi.mock('@/lib/api-client', () => ({
  fetchWithCsrf: mocks.fetchWithCsrf,
}));

vi.mock('@/hooks/use-merchant-client', () => ({
  useMerchantSafe: mocks.useMerchantSafe,
}));

import { OgabasseyV2Swap } from './swap';
import { swapPageStyles } from './swap-page-styles';

describe('OgabasseyV2Swap', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    mocks.fetchWithCsrf.mockReset();
    // jsdom cannot decode video; the small test clip is then sent as-is.
    mocks.extractVideoFrames.mockReset();
    mocks.extractVideoFrames.mockRejectedValue(new Error('unsupported'));
    mocks.useMerchantSafe.mockReturnValue({ merchant: null });
  });

  it('keeps the trade-in modal unmounted until requested and closes it with Escape', async () => {
    render(<OgabasseyV2Swap />);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /start ai trade-in/i }));
    const dialog = await screen.findByRole(
      'dialog',
      { name: /trade-in estimate/i },
      { timeout: 5000 }
    );
    fireEvent.keyDown(dialog, { key: 'Escape' });
    await waitFor(() =>
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    );
  });

  it('clears an earlier valid video when the replacement exceeds the upload limit', async () => {
    render(<OgabasseyV2Swap />);
    fireEvent.click(screen.getByRole('button', { name: /start ai trade-in/i }));
    const input = await screen.findByLabelText(
      /upload a video/i,
      {},
      { timeout: 5000 }
    );
    fireEvent.change(input, {
      target: {
        files: [new File(['video'], 'device.mp4', { type: 'video/mp4' })],
      },
    });
    const oversized = new File(['large'], 'large.mp4', { type: 'video/mp4' });
    Object.defineProperty(oversized, 'size', { value: 51 * 1024 * 1024 });
    fireEvent.change(input, { target: { files: [oversized] } });
    expect(
      screen.getByRole('button', { name: /analyze device/i })
    ).toBeDisabled();
    expect(screen.getByRole('alert')).toHaveTextContent(/too large/i);
  });

  it('returns focus to the start button and resets the selected file after closing', async () => {
    render(<OgabasseyV2Swap />);
    const start = screen.getByRole('button', { name: /start ai trade-in/i });
    fireEvent.click(start);
    fireEvent.change(await screen.findByLabelText(/upload a video/i), {
      target: {
        files: [new File(['video'], 'device.mp4', { type: 'video/mp4' })],
      },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(start).toHaveFocus());
    fireEvent.click(start);
    expect(
      screen.getByRole('button', { name: /analyze device/i })
    ).toBeDisabled();
  });

  it('does not restore a closed analysis result when its response arrives late', async () => {
    let resolveResponse: (value: unknown) => void = () => undefined;
    mocks.fetchWithCsrf.mockReturnValue(
      new Promise((resolve) => {
        resolveResponse = resolve;
      })
    );
    render(<OgabasseyV2Swap />);
    fireEvent.click(screen.getByRole('button', { name: /start ai trade-in/i }));
    fireEvent.change(await screen.findByLabelText(/upload a video/i), {
      target: {
        files: [new File(['video'], 'device.mp4', { type: 'video/mp4' })],
      },
    });
    fireEvent.click(screen.getByRole('button', { name: /analyze device/i }));
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    resolveResponse({
      ok: true,
      json: async () => ({
        data: {
          model: 'Old device',
          grade: 'Good',
          observations: [],
          estimatedValue: 100,
        },
      }),
    });
    await waitFor(() =>
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    );
    fireEvent.click(screen.getByRole('button', { name: /start ai trade-in/i }));
    expect(
      screen.getByRole('button', { name: /analyze device/i })
    ).toBeDisabled();
    expect(screen.queryByText('Old device')).not.toBeInTheDocument();
  });

  it('rejects unsupported video formats before sending an assessment request', async () => {
    render(<OgabasseyV2Swap />);
    fireEvent.click(screen.getByRole('button', { name: /start ai trade-in/i }));
    fireEvent.change(await screen.findByLabelText(/upload a video/i), {
      target: {
        files: [new File(['video'], 'device.avi', { type: 'video/x-msvideo' })],
      },
    });
    expect(screen.getByRole('alert')).toHaveTextContent(/MP4, MOV or WebM/);
    expect(
      screen.getByRole('button', { name: /analyze device/i })
    ).toBeDisabled();
    expect(mocks.fetchWithCsrf).not.toHaveBeenCalled();
  });

  it('rejects an empty video before analysis', async () => {
    render(<OgabasseyV2Swap />);
    fireEvent.click(screen.getByRole('button', { name: /start ai trade-in/i }));
    fireEvent.change(await screen.findByLabelText(/upload a video/i), {
      target: { files: [new File([], 'empty.mp4', { type: 'video/mp4' })] },
    });
    expect(screen.getByRole('alert')).toHaveTextContent(/empty/i);
    expect(
      screen.getByRole('button', { name: /analyze device/i })
    ).toBeDisabled();
    expect(mocks.fetchWithCsrf).not.toHaveBeenCalled();
  });

  it('opens WhatsApp for team assessment when no price matched', async () => {
    const openWindow = vi.spyOn(window, 'open').mockReturnValue(null);
    mocks.useMerchantSafe.mockReturnValue({
      merchant: { support_phone: '+234 800 123 4567', slug: 'ogabassey' },
    });
    mocks.fetchWithCsrf.mockResolvedValue({
      ok: true,
      json: async () => ({
        data: {
          model: 'iPhone 14',
          grade: 'Good',
          observations: ['Light wear'],
          basePrice: 0,
          estimatedValue: 0,
        },
      }),
    });
    render(<OgabasseyV2Swap />);
    fireEvent.click(screen.getByRole('button', { name: /start ai trade-in/i }));
    fireEvent.change(await screen.findByLabelText(/upload a video/i), {
      target: {
        files: [new File(['video'], 'device.mp4', { type: 'video/mp4' })],
      },
    });
    fireEvent.click(screen.getByRole('button', { name: /analyze device/i }));
    expect(
      await screen.findByText('Confirmed in chat')
    ).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole('button', { name: /get my value in chat/i })
    );
    const href = String(openWindow.mock.calls[0]?.[0]);
    expect(href).toContain('wa.me/2348001234567');
    expect(decodeURIComponent(href)).not.toContain('Estimate:');
    expect(decodeURIComponent(href)).not.toContain('₦0');
    const request = mocks.fetchWithCsrf.mock.calls[0]?.[1] as RequestInit;
    expect((request.body as FormData).get('merchantSlug')).toBe('ogabassey');
  });

  it('sends the selected device video through the CSRF-aware grading request', async () => {
    mocks.fetchWithCsrf.mockResolvedValue({
      ok: true,
      json: async () => ({
        data: {
          model: 'iPhone 14',
          grade: 'Good',
          observations: [],
          basePrice: 400000,
          estimatedValue: 320000,
          deductionPercent: 20,
          matchedProduct: 'iPhone 14',
        },
      }),
    });

    render(<OgabasseyV2Swap />);

    fireEvent.click(screen.getByRole('button', { name: /start ai trade-in/i }));
    const video = new File(['video'], 'device.mp4', { type: 'video/mp4' });
    fireEvent.change(await screen.findByLabelText(/upload a video/i), {
      target: { files: [video] },
    });
    fireEvent.click(screen.getByRole('button', { name: /analyze device/i }));

    await waitFor(() => {
      expect(mocks.fetchWithCsrf).toHaveBeenCalledWith(
        '/api/ai/grade-device',
        expect.objectContaining({ method: 'POST', body: expect.any(FormData) })
      );
    });

    const request = mocks.fetchWithCsrf.mock.calls[0]?.[1] as RequestInit;
    expect((request.body as FormData).get('video')).toBe(video);
  });

  it('shows the grading API error and returns to upload when analysis is rejected', async () => {
    mocks.fetchWithCsrf.mockResolvedValue({
      ok: false,
      json: async () => ({ error: 'The video is too blurry' }),
    });

    render(<OgabasseyV2Swap />);

    fireEvent.click(screen.getByRole('button', { name: /start ai trade-in/i }));
    const video = new File(['video'], 'device.mp4', { type: 'video/mp4' });
    fireEvent.change(await screen.findByLabelText(/upload a video/i), {
      target: { files: [video] },
    });
    fireEvent.click(screen.getByRole('button', { name: /analyze device/i }));

    expect(
      await screen.findByText('The video is too blurry')
    ).toBeInTheDocument();
    expect(screen.getByLabelText(/upload a video/i)).toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: /chat with support instead/i })
    ).toHaveAttribute('href', expect.stringContaining('https://wa.me/'));
  });

  it('sends the store slug and never shows a ₦0 offer when no price matched', async () => {
    mocks.useMerchantSafe.mockReturnValue({
      merchant: { slug: 'ogabassey', support_phone: '+234 800 000 0000' },
    });
    mocks.fetchWithCsrf.mockResolvedValue({
      ok: true,
      json: async () => ({
        data: {
          model: 'Nokia 3310',
          grade: 'Fair',
          observations: ['Worn keypad'],
          basePrice: 0,
          estimatedValue: 0,
          deductionPercent: 20,
          matchedProduct: 'Unknown Device',
        },
      }),
    });

    render(<OgabasseyV2Swap />);

    fireEvent.click(screen.getByRole('button', { name: /start ai trade-in/i }));
    fireEvent.change(await screen.findByLabelText(/upload a video/i), {
      target: {
        files: [new File(['video'], 'device.mp4', { type: 'video/mp4' })],
      },
    });
    fireEvent.click(screen.getByRole('button', { name: /analyze device/i }));

    expect(await screen.findByText('Confirmed in chat')).toBeInTheDocument();
    expect(screen.queryByText('₦0')).not.toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: /get my value in chat/i })
    ).toBeInTheDocument();

    const request = mocks.fetchWithCsrf.mock.calls[0]?.[1] as RequestInit;
    expect((request.body as FormData).get('merchantSlug')).toBe('ogabassey');
  });

  it('starts from a fresh upload step when the modal is reopened', async () => {
    mocks.fetchWithCsrf.mockResolvedValue({
      ok: false,
      json: async () => ({ error: 'The video is too blurry' }),
    });

    render(<OgabasseyV2Swap />);

    fireEvent.click(screen.getByRole('button', { name: /start ai trade-in/i }));
    fireEvent.change(await screen.findByLabelText(/upload a video/i), {
      target: {
        files: [new File(['video'], 'device.mp4', { type: 'video/mp4' })],
      },
    });
    fireEvent.click(screen.getByRole('button', { name: /analyze device/i }));
    expect(
      await screen.findByText('The video is too blurry')
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /close/i }));
    fireEvent.click(screen.getByRole('button', { name: /start ai trade-in/i }));

    expect(
      screen.queryByText('The video is too blurry')
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: /select photos or video/i })
    ).toBeInTheDocument();
  });

  it('does not name the AI provider to customers', () => {
    render(<OgabasseyV2Swap />);

    expect(screen.queryByText(/gemini/i)).not.toBeInTheDocument();
  });

  it('shows accessible loading feedback while the deferred modal chunk loads on first open', () => {
    render(<OgabasseyV2Swap />);
    const startButton = screen.getByRole('button', {
      name: /start ai trade-in/i,
    });
    expect(() => {
      fireEvent.pointerEnter(startButton);
      fireEvent.focus(startButton);
    }).not.toThrow();

    expect(dynamicMockState.loadingFallback).not.toBeNull();
    const LoadingFallback = dynamicMockState.loadingFallback!;
    render(<LoadingFallback />);

    const status = screen.getByRole('status');
    expect(status).toHaveAttribute('aria-live', 'polite');
    expect(status).toHaveTextContent(/loading trade-in estimator/i);
  });

  it('derives swap surface, text, and button colors from storefront tokens', () => {
    expect(swapPageStyles).toContain(
      '--swap-paper: var(--store-background, var(--store-swap-paper-default, #fffaf6))'
    );
    expect(swapPageStyles).toContain(
      '--swap-ink: var(--store-background-text, var(--store-swap-ink-default, #2b211c))'
    );
    expect(swapPageStyles).toContain(
      '--swap-primary: var(--store-primary, var(--store-swap-primary-default, #c82b30))'
    );
    expect(swapPageStyles).toContain(
      '--swap-primary-text: var(--store-primary-text, var(--store-swap-primary-text-default, #ffffff))'
    );
    expect(swapPageStyles).toContain(
      '--swap-line: var(--store-border, color-mix(in srgb, var(--swap-ink) 16%, var(--swap-paper)))'
    );
    expect(swapPageStyles).toContain(
      '.swap-button--primary { background:var(--swap-primary); color:var(--swap-primary-text); }'
    );
    expect(swapPageStyles).toContain(
      '.swap-page-mark { display:grid; place-items:center; width:50px; height:50px; border-radius:16px; background:var(--swap-primary); color:var(--swap-primary-text); flex-shrink:0; }'
    );
    expect(swapPageStyles).not.toContain('light-dark(');
  });
});
