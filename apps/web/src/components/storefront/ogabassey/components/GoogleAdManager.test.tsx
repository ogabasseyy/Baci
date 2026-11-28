import { act, fireEvent, render } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockUsePathname = vi.fn(() => '/ogabassey/blog/iphone-17');
const mockSetGoogleAdManagerPath = vi.fn();
const mockCleanupOutOfPage = vi.fn();
const mockMountEditorialOutOfPageAds = vi.fn(() => mockCleanupOutOfPage);

vi.mock('next/navigation', () => ({
  usePathname: () => mockUsePathname(),
}));

vi.mock('./google-ad-bootstrap', () => ({
  setGoogleAdManagerPath: (pathname?: string | null) =>
    mockSetGoogleAdManagerPath(pathname),
}));

vi.mock('./mount-editorial-out-of-page-ads', () => ({
  mountEditorialOutOfPageAds: () => mockMountEditorialOutOfPageAds(),
}));

import { GoogleAdManager } from './GoogleAdManager';

describe('GoogleAdManager', () => {
  beforeEach(() => {
    mockUsePathname.mockReset();
    mockUsePathname.mockReturnValue('/ogabassey/blog/iphone-17');
    mockSetGoogleAdManagerPath.mockClear();
    mockCleanupOutOfPage.mockClear();
    mockMountEditorialOutOfPageAds.mockClear();
  });

  it('stays inert on zero-interaction editorial visits, mounts out-of-page ads on scroll, and destroys them when navigating to shopping routes', () => {
    const { rerender } = render(<GoogleAdManager merchantSlug="ogabassey" />);

    expect(mockSetGoogleAdManagerPath).toHaveBeenCalledWith(
      '/ogabassey/blog/iphone-17'
    );
    expect(mockMountEditorialOutOfPageAds).not.toHaveBeenCalled();

    act(() => {
      fireEvent.scroll(window);
    });

    expect(mockMountEditorialOutOfPageAds).toHaveBeenCalledOnce();
    expect(mockCleanupOutOfPage).not.toHaveBeenCalled();

    mockUsePathname.mockReturnValue('/ogabassey/smartphones');
    rerender(<GoogleAdManager merchantSlug="ogabassey" />);

    expect(mockCleanupOutOfPage).toHaveBeenCalledOnce();
  });

  it('never mounts editorial out-of-page ads for third-party merchants', () => {
    render(<GoogleAdManager merchantSlug="other-merchant" />);

    act(() => {
      fireEvent.scroll(window);
    });

    expect(mockMountEditorialOutOfPageAds).not.toHaveBeenCalled();
  });
});
