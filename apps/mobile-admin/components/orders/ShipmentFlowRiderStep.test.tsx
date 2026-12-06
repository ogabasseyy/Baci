import { fireEvent, render, screen } from '@testing-library/react';
import type { ComponentProps } from 'react';
import type { TextInputProps } from 'react-native';
import { describe, expect, it, vi } from 'vitest';
import { KeyboardSheetInputContext } from '@/components/ui/KeyboardSheetInputContext';
import { ShipmentFlowRiderStep } from './ShipmentFlowRiderStep';

vi.mock('@/hooks/useTheme', () => ({
  useTheme: () => ({
    colors: {
      backgroundLight: '#f8fafc',
      border: '#e2e8f0',
      card: '#ffffff',
      primary: '#2563eb',
      primaryLight: '#dbeafe',
      text: '#0f172a',
      textSecondary: '#64748b',
    },
  }),
}));

vi.mock('@/components/ui/CountryPickerModal', () => ({
  CountryPickerModal: () => null,
}));

describe('ShipmentFlowRiderStep', () => {
  it('renders the default TextInput when no KeyboardSheetInputContext is provided', () => {
    const onRiderPhoneChange = vi.fn();
    render(
      <ShipmentFlowRiderStep
        onRiderPhoneChange={onRiderPhoneChange}
        onSelectSavedRider={vi.fn()}
        riderPhone="+2348012345678"
        savedRiders={[]}
      />
    );

    const input = screen.getByPlaceholderText(
      'Dispatch rider number'
    ) as HTMLInputElement;
    expect(input.value).toBe('8012345678');

    fireEvent.change(input, { target: { value: '8091112222' } });
    expect(onRiderPhoneChange).toHaveBeenCalledWith('+2348091112222');
  });

  it('uses KeyboardSheetInputContext input when rendered inside a keyboard sheet', () => {
    const onRiderPhoneChange = vi.fn();
    function SheetInputStub({
      onChangeText,
      placeholder,
      value,
    }: TextInputProps) {
      return (
        <input
          data-testid="sheet-rider-input"
          placeholder={placeholder}
          value={value ?? ''}
          onChange={(event) => onChangeText?.(event.target.value)}
        />
      );
    }

    const sheetProviderValue = SheetInputStub as unknown as ComponentProps<
      typeof KeyboardSheetInputContext.Provider
    >['value'];

    render(
      <KeyboardSheetInputContext.Provider value={sheetProviderValue}>
        <ShipmentFlowRiderStep
          onRiderPhoneChange={onRiderPhoneChange}
          onSelectSavedRider={vi.fn()}
          riderPhone="+2348012345678"
          savedRiders={[]}
        />
      </KeyboardSheetInputContext.Provider>
    );

    const sheetInput = screen.getByTestId(
      'sheet-rider-input'
    ) as HTMLInputElement;
    expect(sheetInput.value).toBe('8012345678');

    fireEvent.change(sheetInput, { target: { value: '8091112222' } });
    expect(onRiderPhoneChange).toHaveBeenCalledWith('+2348091112222');
  });
});
