import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/hooks/use-merchant-client', () => ({
  useMerchantSafe: vi.fn(() => ({ basePath: '/test-store' })),
}));

vi.mock('next/image', () => ({
  default: ({ src, alt }: { src: string; alt: string }) => (
    // biome-ignore lint/performance/noImgElement: mock only
    <img src={src} alt={alt} />
  ),
}));

vi.mock('next/link', () => ({
  default: ({
    href,
    children,
    prefetch,
  }: {
    href: string;
    children: React.ReactNode;
    prefetch?: boolean;
  }) => (
    <a href={href} data-prefetch={prefetch}>
      {children}
    </a>
  ),
}));

vi.mock('@/components/ui/safe-html', () => ({
  SafeHtml: ({ html, className }: { html: string; className?: string }) => (
    <div className={className} data-testid="safe-html">
      {html}
    </div>
  ),
}));

import { OgabasseyV2AboutUs } from './about-us';

describe('OgabasseyV2AboutUs trust stats', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.scrollTo = vi.fn();
  });

  it('renders verifiable trust stats without placeholder counts', () => {
    render(<OgabasseyV2AboutUs />);

    expect(screen.getByText('Pre-Purchase Safety')).toBeInTheDocument();
    expect(screen.queryByText('In-Store Defect Returns')).toBeNull();
    expect(screen.getByText('Quality-Checked Devices')).toBeInTheDocument();
    expect(screen.getByText('Direct Storefront')).toBeInTheDocument();
    expect(screen.queryByText('50k+')).toBeNull();
  });
});
