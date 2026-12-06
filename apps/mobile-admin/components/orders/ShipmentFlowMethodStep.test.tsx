import '@testing-library/jest-dom/vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import type React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { ShipmentFlowMethodStep } from './ShipmentFlowMethodStep';

vi.mock('@react-native-vector-icons/ionicons', () => ({
  Ionicons: ({ name }: { name: string }) => (
    <span aria-label={name} role="img" />
  ),
  default: ({ name }: { name: string }) => (
    <span aria-label={name} role="img" />
  ),
  __esModule: true,
}));

vi.mock('react-native', async () => {
  const React = await import('react');

  return {
    StyleSheet: {
      create: (styles: unknown) => styles,
    },
    Pressable: ({
      accessibilityLabel,
      accessibilityState,
      children,
      disabled,
      onPress,
    }: {
      accessibilityLabel?: string;
      accessibilityState?: { checked?: boolean; disabled?: boolean };
      children?: React.ReactNode;
      disabled?: boolean;
      onPress?: () => void;
    }) =>
      React.createElement(
        'button',
        {
          'aria-checked': accessibilityState?.checked,
          'aria-disabled': disabled || accessibilityState?.disabled,
          'aria-label': accessibilityLabel,
          disabled,
          onClick: onPress,
          role: 'radio',
          type: 'button',
        },
        children
      ),
    TextInput: () => React.createElement('input'),
    Text: ({ children }: { children?: React.ReactNode }) =>
      React.createElement('span', null, children),
    View: ({
      accessibilityRole,
      children,
    }: {
      accessibilityRole?: string;
      children?: React.ReactNode;
    }) =>
      React.createElement(
        'div',
        accessibilityRole ? { role: accessibilityRole } : null,
        children
      ),
  };
});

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

describe('ShipmentFlowMethodStep', () => {
  it('keeps the selected method first when switching between self fulfillment and the provider', () => {
    const props = {
      canUseProvider: true,
      onModeChange: vi.fn(),
      providerLabel: 'Topship',
    };
    const { rerender } = render(
      <ShipmentFlowMethodStep {...props} selectedMode="self_fulfillment" />
    );
    expect(screen.getAllByRole('radio')[0]).toHaveAccessibleName(
      /^Self Fulfill/
    );
    rerender(<ShipmentFlowMethodStep {...props} selectedMode="provider" />);
    expect(screen.getAllByRole('radio')[0]).toHaveAccessibleName(
      /^Use Topship/
    );
  });

  it('opens the waybill method where it was tapped and preserves the other card positions', () => {
    const props = {
      canUseProvider: true,
      onModeChange: vi.fn(),
      providerLabel: 'GIG',
      externalWaybill: {
        check: vi.fn(),
        error: null,
        link: vi.fn(),
        preview: null,
        reset: vi.fn(),
        setWaybill: vi.fn(),
        state: 'idle' as const,
        waybill: '',
      },
    };
    const { rerender } = render(
      <ShipmentFlowMethodStep {...props} selectedMode="self_fulfillment" />
    );
    const before = screen.getAllByRole('radio');
    rerender(
      <ShipmentFlowMethodStep {...props} selectedMode="external_waybill" />
    );
    expect(screen.getAllByRole('radio')).toEqual(before);
    expect(
      screen.getByRole('radio', { name: /^Already booked on GIG/ })
    ).toBeChecked();

    rerender(<ShipmentFlowMethodStep {...props} selectedMode="provider" />);
    const providerFirst = screen.getAllByRole('radio');
    expect(providerFirst[0]).toHaveAccessibleName(/^Use GIG/);
    rerender(
      <ShipmentFlowMethodStep {...props} selectedMode="external_waybill" />
    );
    expect(screen.getAllByRole('radio')).toEqual(providerFirst);
  });

  it('renders the injected GIGL panel instead of the provider fallback option', () => {
    const onModeChange = vi.fn();

    render(
      <ShipmentFlowMethodStep
        canUseProvider
        giglPanel={<div>GIGL wallet panel</div>}
        onModeChange={onModeChange}
        providerLabel="GIGL"
        selectedMode="self_fulfillment"
      />
    );

    expect(screen.getByText('GIGL wallet panel')).toBeInTheDocument();
    expect(screen.queryByText('Use GIGL')).not.toBeInTheDocument();
    expect(screen.getByText('Self Fulfill')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('radio', { name: /Self Fulfill/i }));
    expect(onModeChange).toHaveBeenCalledWith('self_fulfillment');
  });

  it('falls back to the provider option card when no GIGL panel is injected', () => {
    const onModeChange = vi.fn();

    render(
      <ShipmentFlowMethodStep
        canUseProvider
        onModeChange={onModeChange}
        providerLabel="Topship"
        selectedMode="provider"
      />
    );

    expect(screen.getByText('Use Topship')).toBeInTheDocument();
    expect(
      screen.getByText(
        /book the shipment with Topship using the saved shipping quote/i
      )
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole('radio', { name: /Use Topship/i }));
    expect(onModeChange).toHaveBeenCalledWith('provider');
  });

  it('shows the price the customer paid for a saved checkout GIG quote', () => {
    render(
      <ShipmentFlowMethodStep
        canUseProvider
        checkoutPaidShippingLabel="₦4,500"
        onModeChange={vi.fn()}
        providerLabel="GIG Logistics"
        selectedMode="provider"
      />
    );

    expect(screen.getByText('Use GIG Logistics')).toBeInTheDocument();
    expect(
      screen.getByText(/Customer paid ₦4,500 for GIG delivery at checkout\./)
    ).toBeInTheDocument();
    expect(
      screen.getByRole('radio', {
        name: /Customer paid ₦4,500 for GIG delivery at checkout/,
      })
    ).toBeEnabled();
    // Booking may still need a new price, so the line must not promise reuse.
    expect(screen.queryByText(/price is reused/)).not.toBeInTheDocument();
  });

  it('does not claim a customer-paid price when the saved quote is gone', () => {
    render(
      <ShipmentFlowMethodStep
        canUseProvider={false}
        checkoutPaidShippingLabel="₦4,500"
        onModeChange={vi.fn()}
        providerLabel="GIG Logistics"
        selectedMode="self_fulfillment"
      />
    );

    expect(screen.queryByText(/Customer paid/)).not.toBeInTheDocument();
  });

  it('disables the provider fallback when the order cannot use a provider quote', () => {
    render(
      <ShipmentFlowMethodStep
        canUseProvider={false}
        onModeChange={vi.fn()}
        providerLabel="GIGL"
        selectedMode="self_fulfillment"
      />
    );

    expect(screen.getByRole('radio', { name: /Use GIGL/i })).toBeDisabled();
    expect(
      screen.getByText(/does not have a saved quote to book against anymore/i)
    ).toBeInTheDocument();
  });
});
