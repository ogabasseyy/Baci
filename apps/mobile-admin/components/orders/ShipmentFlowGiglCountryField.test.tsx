import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ShipmentFlowGiglCountryField } from './ShipmentFlowGiglCountryField';

vi.mock('@/hooks/useTheme', () => ({
  useTheme: () => ({
    colors: { border: '#ddd', text: '#111', textSecondary: '#555' },
  }),
}));

vi.mock('@/components/ui/CountryPickerModal', () => ({
  CountryPickerModal: ({
    visible,
    selectedCountry,
    onSelect,
    onClose,
  }: {
    visible: boolean;
    selectedCountry: string;
    onSelect: (country: { code: string; name: string }) => void;
    onClose: () => void;
  }) =>
    visible ? (
      <div data-selected={selectedCountry}>
        <button
          type="button"
          onClick={() => onSelect({ code: 'GB', name: 'United Kingdom' })}
        >
          Pick United Kingdom
        </button>
        <button type="button" onClick={onClose}>
          Close picker
        </button>
      </div>
    ) : null,
}));

describe('ShipmentFlowGiglCountryField', () => {
  it('defaults display to Nigeria and opens picker to select a country', () => {
    const onSelect = vi.fn();
    render(<ShipmentFlowGiglCountryField onSelect={onSelect} />);

    const button = screen.getByRole('button', {
      name: 'Shipping country, Nigeria',
    });
    expect(screen.queryByText('Pick United Kingdom')).toBeNull();
    fireEvent.click(button);
    fireEvent.click(screen.getByText('Pick United Kingdom'));

    expect(onSelect).toHaveBeenCalledWith({
      code: 'GB',
      name: 'United Kingdom',
    });
    expect(screen.queryByText('Pick United Kingdom')).toBeNull();
  });

  it('resolves countryCode-only drafts and prompts selection when countryUnconfirmed', () => {
    const { rerender } = render(
      <ShipmentFlowGiglCountryField countryCode="GB" onSelect={vi.fn()} />
    );
    expect(
      screen.getByRole('button', { name: 'Shipping country, United Kingdom' })
    ).toBeTruthy();

    rerender(
      <ShipmentFlowGiglCountryField countryUnconfirmed onSelect={vi.fn()} />
    );
    expect(
      screen.getByRole('button', { name: 'Shipping country, Select country' })
    ).toBeTruthy();
  });

  it('respects the disabled state while loading', () => {
    render(<ShipmentFlowGiglCountryField disabled onSelect={vi.fn()} />);
    const button = screen.getByRole('button', {
      name: 'Shipping country, Nigeria',
    }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
  });

  it('prompts explicit selection when country and countryCode conflict', () => {
    render(
      <ShipmentFlowGiglCountryField
        country="Nigeria"
        countryCode="GB"
        onSelect={vi.fn()}
      />
    );
    const button = screen.getByRole('button', {
      name: 'Shipping country, Select country',
    });
    expect(button).toBeTruthy();
    fireEvent.click(button);
    expect(screen.getByText('Pick United Kingdom')).toBeTruthy();
  });
});
