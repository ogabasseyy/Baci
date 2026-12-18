import { render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import StorefrontMeasurement from './storefront-measurement';

vi.mock('./google-analytics', () => ({
  GoogleAnalytics: ({ measurementId }: { measurementId: string }) => (
    <div data-testid="ga">{measurementId}</div>
  ),
}));
vi.mock('./storefront-pixels', () => ({
  StorefrontPixels: ({
    settings,
  }: {
    settings: { facebook_pixel_id: string };
  }) => <div>{settings.facebook_pixel_id}</div>,
}));
it('keeps pixels active independently of Google Analytics', () => {
  const settings = { facebook_pixel_id: 'pixel' };
  const view = render(<StorefrontMeasurement settings={settings} />);
  expect(screen.queryByTestId('ga')).toBeNull();
  expect(screen.getByText('pixel')).toBeInTheDocument();
  view.rerender(
    <StorefrontMeasurement
      settings={{ ...settings, google_analytics_id: 'G-TEST' }}
    />
  );
  expect(screen.getByTestId('ga')).toHaveTextContent('G-TEST');
  expect(screen.getByText('pixel')).toBeInTheDocument();
});
