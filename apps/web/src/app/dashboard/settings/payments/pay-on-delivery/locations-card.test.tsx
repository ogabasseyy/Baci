import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('next/link', () => ({
  default: ({ children, href }: { children: ReactNode; href: string }) => (
    <a href={href}>{children}</a>
  ),
}));

import { PodLocationsCard } from './locations-card';

describe('PodLocationsCard', () => {
  it('switches to selected mode, toggles a shipping zone and state, and saves', async () => {
    const onSaveLocations = vi.fn().mockResolvedValue(undefined);

    render(
      <PodLocationsCard
        locationMode="all"
        locations={[]}
        shippingZones={[
          {
            id: '11111111-1111-4111-8111-111111111111',
            name: 'Lagos Express',
            isRestOfWorld: false,
            active: true,
            locationCount: 1,
          },
        ]}
        merchantCountryCode="NG"
        settingsVersion={2}
        saving={false}
        onSaveLocations={onSaveLocations}
      />
    );

    fireEvent.click(
      screen.getByRole('radio', { name: /Selected states & zones/i })
    );
    fireEvent.click(screen.getByRole('button', { name: 'Lagos Express' }));
    fireEvent.click(screen.getByRole('button', { name: 'Lagos' }));
    fireEvent.click(screen.getByRole('button', { name: /Save locations/i }));

    await waitFor(() => {
      expect(onSaveLocations).toHaveBeenCalledWith({
        locationMode: 'selected',
        locations: [
          {
            locationType: 'shipping_zone',
            shippingZoneId: '11111111-1111-4111-8111-111111111111',
            countryCode: null,
            subdivisionCode: null,
          },
          {
            locationType: 'subdivision',
            shippingZoneId: null,
            countryCode: 'NG',
            subdivisionCode: 'NG-LA',
          },
        ],
      });
    });
  });
});
