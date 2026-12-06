import type {
  PayOnDeliveryLocation,
  PayOnDeliveryShippingZoneOption,
} from '@baci/shared/contracts';
import { fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { PayOnDeliveryLocationsCard } from './PayOnDeliveryLocationsCard';

vi.mock('react-native', () => ({
  Pressable: ({
    children,
    onPress,
    disabled,
    accessibilityRole,
    accessibilityState,
  }: {
    children?: ReactNode | ((state: { pressed: boolean }) => ReactNode);
    onPress?: () => void;
    disabled?: boolean;
    accessibilityRole?: string;
    accessibilityState?: { checked?: boolean; selected?: boolean };
  }) => (
    <button
      type="button"
      disabled={disabled}
      data-role={accessibilityRole}
      data-checked={accessibilityState?.checked}
      aria-pressed={accessibilityState?.selected}
      onClick={() => {
        if (!disabled) onPress?.();
      }}
    >
      {typeof children === 'function' ? children({ pressed: false }) : children}
    </button>
  ),
  StyleSheet: {
    create: <T extends Record<string, unknown>>(styles: T) => styles,
  },
  Text: ({ children }: { children?: ReactNode }) => <span>{children}</span>,
  TextInput: ({
    value,
    onChangeText,
    placeholder,
  }: {
    value?: string;
    onChangeText?: (text: string) => void;
    placeholder?: string;
  }) => (
    <input
      value={value}
      placeholder={placeholder}
      onChange={(event) => onChangeText?.(event.target.value)}
    />
  ),
  View: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
}));

vi.mock('@/hooks/useTheme', () => ({
  useTheme: () => ({
    colors: {
      card: '#ffffff',
      border: '#e5e7eb',
      text: '#111827',
      textSecondary: '#6b7280',
      primary: '#2563eb',
      primaryLight: '#dbeafe',
      background: '#f9fafb',
      textOnPrimary: '#ffffff',
    },
    shadows: { sm: {} },
  }),
}));

const ZONE_ID = '00000000-0000-4000-8000-000000000010';
const COUNTRY_LOC_ID = '00000000-0000-4000-8000-000000000099';

const ZONES: PayOnDeliveryShippingZoneOption[] = [
  {
    id: ZONE_ID,
    name: 'Lagos Metro',
    isRestOfWorld: false,
    active: true,
    locationCount: 1,
  },
  {
    id: '00000000-0000-4000-8000-000000000011',
    name: 'Paused Zone',
    isRestOfWorld: false,
    active: false,
    locationCount: 1,
  },
];

describe('PayOnDeliveryLocationsCard', () => {
  it('switches to selected mode, filters states, and saves zones + subdivisions', () => {
    const onSaveLocations = vi.fn().mockResolvedValue(undefined);

    render(
      <PayOnDeliveryLocationsCard
        locationMode="all"
        locations={[]}
        shippingZones={ZONES}
        merchantCountryCode="NG"
        settingsVersion={1}
        busy={false}
        onSaveLocations={onSaveLocations}
      />
    );

    expect(screen.queryByText('Lagos Metro')).toBeNull();
    expect(screen.queryByText('Save Locations')).toBeNull();

    fireEvent.click(screen.getByText('Specific areas'));
    expect(screen.getByText('Lagos Metro')).toBeTruthy();
    expect(screen.queryByText('Paused Zone')).toBeNull();

    fireEvent.click(screen.getByText('Lagos Metro'));
    fireEvent.change(screen.getByPlaceholderText('Filter states...'), {
      target: { value: 'Abuja' },
    });
    fireEvent.click(screen.getByText('Abuja (FCT)'));
    fireEvent.click(screen.getByText('Save Locations'));

    expect(onSaveLocations).toHaveBeenCalledWith({
      locationMode: 'selected',
      locations: [
        {
          locationType: 'shipping_zone',
          shippingZoneId: ZONE_ID,
          countryCode: null,
          subdivisionCode: null,
        },
        {
          locationType: 'subdivision',
          shippingZoneId: null,
          countryCode: 'NG',
          subdivisionCode: 'NG-FC',
        },
      ],
    });
  });

  it('preserves existing country locations when saving selected zones/states', () => {
    const onSaveLocations = vi.fn().mockResolvedValue(undefined);
    const existingLocations: PayOnDeliveryLocation[] = [
      {
        id: COUNTRY_LOC_ID,
        locationType: 'country',
        shippingZoneId: null,
        countryCode: 'GH',
        subdivisionCode: null,
        label: 'GH',
        isActive: true,
      },
    ];

    render(
      <PayOnDeliveryLocationsCard
        locationMode="selected"
        locations={existingLocations}
        shippingZones={ZONES}
        merchantCountryCode="NG"
        settingsVersion={2}
        busy={false}
        onSaveLocations={onSaveLocations}
      />
    );

    fireEvent.click(screen.getByText('Lagos Metro'));
    fireEvent.click(screen.getByText('Save Locations'));

    expect(onSaveLocations).toHaveBeenCalledWith({
      locationMode: 'selected',
      locations: [
        {
          locationType: 'country',
          shippingZoneId: null,
          countryCode: 'GH',
          subdivisionCode: null,
        },
        {
          locationType: 'shipping_zone',
          shippingZoneId: ZONE_ID,
          countryCode: null,
          subdivisionCode: null,
        },
      ],
    });

    fireEvent.click(screen.getByText('GH ×'));
    fireEvent.click(screen.getByText('Save Locations'));

    expect(onSaveLocations).toHaveBeenLastCalledWith({
      locationMode: 'selected',
      locations: [
        {
          locationType: 'shipping_zone',
          shippingZoneId: ZONE_ID,
          countryCode: null,
          subdivisionCode: null,
        },
      ],
    });
  });

  it('hides Save Locations when a deselected location is re-selected in a different order', () => {
    const existingLocations: PayOnDeliveryLocation[] = [
      {
        id: 'loc-1',
        locationType: 'subdivision',
        shippingZoneId: null,
        countryCode: 'NG',
        subdivisionCode: 'NG-LA',
        label: 'Lagos',
        isActive: true,
      },
      {
        id: 'loc-2',
        locationType: 'subdivision',
        shippingZoneId: null,
        countryCode: 'NG',
        subdivisionCode: 'NG-FC',
        label: 'Abuja (FCT)',
        isActive: true,
      },
    ];

    render(
      <PayOnDeliveryLocationsCard
        locationMode="selected"
        locations={existingLocations}
        shippingZones={ZONES}
        merchantCountryCode="NG"
        settingsVersion={2}
        busy={false}
        onSaveLocations={vi.fn().mockResolvedValue(undefined)}
      />
    );

    expect(screen.queryByText('Save Locations')).toBeNull();
    fireEvent.click(screen.getByText('Lagos'));
    expect(screen.getByText('Save Locations')).toBeTruthy();
    fireEvent.click(screen.getByText('Lagos'));
    expect(screen.queryByText('Save Locations')).toBeNull();
  });

  it('disables mode switching and saving while busy', () => {
    const onSaveLocations = vi.fn().mockResolvedValue(undefined);

    const { rerender } = render(
      <PayOnDeliveryLocationsCard
        locationMode="all"
        locations={[]}
        shippingZones={ZONES}
        merchantCountryCode="NG"
        settingsVersion={1}
        busy={true}
        onSaveLocations={onSaveLocations}
      />
    );

    fireEvent.click(screen.getByText('Specific areas'));
    expect(screen.queryByText('Save Locations')).toBeNull();

    rerender(
      <PayOnDeliveryLocationsCard
        locationMode="all"
        locations={[]}
        shippingZones={ZONES}
        merchantCountryCode="NG"
        settingsVersion={1}
        busy={false}
        onSaveLocations={onSaveLocations}
      />
    );
    fireEvent.click(screen.getByText('Specific areas'));
    expect(screen.getByText('Save Locations')).toBeTruthy();

    rerender(
      <PayOnDeliveryLocationsCard
        locationMode="all"
        locations={[]}
        shippingZones={ZONES}
        merchantCountryCode="NG"
        settingsVersion={1}
        busy={true}
        onSaveLocations={onSaveLocations}
      />
    );
    fireEvent.click(screen.getByText('Save Locations'));

    expect(onSaveLocations).not.toHaveBeenCalled();
  });
});
