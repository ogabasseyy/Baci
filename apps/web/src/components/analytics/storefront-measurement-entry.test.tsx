import { render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { StorefrontMeasurementEntry } from './storefront-measurement-entry';

const loaded = vi.hoisted(() => vi.fn());
vi.mock('./storefront-measurement', () => {
  loaded();
  return {
    default: ({ settings }: { settings: Record<string, string> }) => (
      <div>{Object.values(settings)[0]}</div>
    ),
  };
});

it('leaves the measurement chunk unloaded without configured IDs', async () => {
  const { container } = render(
    <StorefrontMeasurementEntry settings={{ google_analytics_id: null }} />
  );
  await vi.dynamicImportSettled();
  expect(container).toBeEmptyDOMElement();
  expect(loaded).not.toHaveBeenCalled();
});
it.each([
  'google_analytics_id',
  'facebook_pixel_id',
  'tiktok_pixel_id',
  'snapchat_pixel_id',
  'chatgpt_pixel_id',
  'twitter_pixel_id',
])('loads measurement for %s alone', async (key) => {
  render(<StorefrontMeasurementEntry settings={{ [key]: 'configured' }} />);
  expect(await screen.findByText('configured')).toBeInTheDocument();
});
