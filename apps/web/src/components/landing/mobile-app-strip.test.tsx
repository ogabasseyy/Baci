import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { MobileAppStrip } from '@/components/landing/mobile-app-strip';
import { MOBILE_APPS } from '@/config/platform';

describe('MobileAppStrip', () => {
  it('renders App Store and Google Play links with safe external link attributes', () => {
    render(<MobileAppStrip />);

    const appStoreLink = screen.getByRole('link', {
      name: /Download on App Store/i,
    });
    const playStoreLink = screen.getByRole('link', {
      name: /Get it on Google Play/i,
    });

    expect(appStoreLink).toHaveAttribute('href', MOBILE_APPS.admin.appStoreUrl);
    expect(appStoreLink).toHaveAttribute('rel', 'noopener noreferrer');
    expect(playStoreLink).toHaveAttribute(
      'href',
      MOBILE_APPS.admin.playStoreUrl
    );
    expect(playStoreLink).toHaveAttribute('rel', 'noopener noreferrer');
  });

  it('highlights key mobile admin capabilities', () => {
    render(<MobileAppStrip />);

    expect(screen.getByText('Real-Time Negotiations')).toBeInTheDocument();
    expect(screen.getByText('Abandoned Cart Follow-Up')).toBeInTheDocument();
    expect(screen.getByText('Camera Barcode Scanner')).toBeInTheDocument();
    expect(screen.getByText('Expenses & PDF Tax Ledgers')).toBeInTheDocument();
  });
});
