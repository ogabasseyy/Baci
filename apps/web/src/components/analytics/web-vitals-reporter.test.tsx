import { render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WebVitalsReporter } from './web-vitals-reporter';

const mocks = vi.hoisted(() => ({
  reportPostHogWebVital: vi.fn(),
  armWebVitalsPageHideFlush: vi.fn(),
  lcpMetric: {
    name: 'LCP',
    value: 2400,
    id: 'v1-lcp',
    delta: 2400,
    rating: 'good',
    navigationType: 'navigate',
    attribution: {
      target: 'main > img',
      url: 'https://cdn.example/hero.png',
      timeToFirstByte: 100,
      resourceLoadDelay: 20,
      resourceLoadDuration: 200,
      elementRenderDelay: 80,
    },
  },
}));

vi.mock('@/lib/posthog/wait-for-lcp', () => ({
  waitForLcpWindowEnd: () => new Promise<void>(() => undefined),
}));

vi.mock('@/lib/posthog/report-web-vital', () => ({
  reportPostHogWebVital: mocks.reportPostHogWebVital,
}));

vi.mock('@/lib/posthog/web-vitals-pagehide-flush', () => ({
  armWebVitalsPageHideFlush: mocks.armWebVitalsPageHideFlush,
}));

vi.mock('web-vitals/attribution', () => ({
  onLCP: (callback: (metric: unknown) => void) => callback(mocks.lcpMetric),
  onCLS: vi.fn(),
  onINP: vi.fn(),
  onFCP: vi.fn(),
  onTTFB: vi.fn(),
}));

afterEach(() => {
  vi.clearAllMocks();
  Reflect.deleteProperty(window as unknown as Record<string, unknown>, 'gtag');
});

describe('WebVitalsReporter', () => {
  it('registers and forwards attributed metrics while the LCP window is still open', () => {
    render(<WebVitalsReporter debug={false} />);

    // No secondary chunk request may race a short visit or its page-hide flush.
    expect(mocks.reportPostHogWebVital).toHaveBeenCalledOnce();
    expect(mocks.reportPostHogWebVital).toHaveBeenCalledWith(
      expect.objectContaining({
        metric: 'LCP',
        value: 2400,
        rating: 'good',
        navigationType: 'navigate',
        pathname: '/',
        debugTarget: 'main > img',
        lcpUrl: 'https://cdn.example/hero.png',
        ttfb: 100,
        renderDelay: 80,
        // Dedupe key + delta for hidden→visible re-emissions of CLS/INP.
        id: 'v1-lcp',
        delta: 2400,
      })
    );
    // The page-hide beacon flush is armed alongside metric registration.
    expect(mocks.armWebVitalsPageHideFlush).toHaveBeenCalledOnce();
  });

  it('still reports the metric to GA4 when gtag is present', async () => {
    const gtag = vi.fn();
    (window as unknown as { gtag: typeof gtag }).gtag = gtag;

    render(<WebVitalsReporter debug={false} />);

    await vi.waitFor(() => {
      expect(gtag).toHaveBeenCalledWith(
        'event',
        'LCP',
        expect.objectContaining({
          value: 2400,
          metric_rating: 'good',
          navigation_type: 'navigate',
          non_interaction: true,
        })
      );
    });
    // GA4 delivery is independent of the PostHog leg but both fire per metric.
    expect(mocks.reportPostHogWebVital).toHaveBeenCalledOnce();
  });
});
