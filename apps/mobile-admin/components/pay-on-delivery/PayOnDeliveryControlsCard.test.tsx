// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import type { PayOnDeliveryManagementState } from '@baci/shared/contracts';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@react-native-vector-icons/ionicons', () => ({
  default: () => null,
}));

vi.mock('@/hooks/useTheme', () => ({
  useTheme: () => ({
    colors: {
      background: '#fff',
      border: '#ddd',
      card: '#fff',
      primary: '#000',
      success: '#16a34a',
      successLight: '#dcfce7',
      text: '#111',
      textOnPrimary: '#fff',
      textSecondary: '#666',
      warning: '#d97706',
    },
    shadows: { sm: {} },
  }),
}));

vi.mock('react-native', async () => {
  const React = await import('react');
  return {
    Pressable: ({
      children,
      onPress,
      disabled,
    }: {
      children?: React.ReactNode;
      onPress?: () => void;
      disabled?: boolean;
    }) =>
      React.createElement(
        'button',
        { type: 'button', onClick: onPress, disabled },
        children
      ),
    StyleSheet: { create: <T,>(styles: T) => styles },
    Switch: ({
      accessibilityLabel,
      value,
      disabled,
      onValueChange,
    }: {
      accessibilityLabel?: string;
      value?: boolean;
      disabled?: boolean;
      onValueChange?: (next: boolean) => void;
    }) =>
      React.createElement('input', {
        type: 'checkbox',
        role: 'switch',
        'aria-label': accessibilityLabel,
        checked: Boolean(value),
        disabled,
        onChange: (e: React.ChangeEvent<HTMLInputElement>) =>
          onValueChange?.(e.target.checked),
      }),
    Text: ({ children }: { children?: React.ReactNode }) =>
      React.createElement('span', null, children),
    TextInput: ({
      value,
      onChangeText,
      placeholder,
    }: {
      value?: string;
      onChangeText?: (next: string) => void;
      placeholder?: string;
    }) =>
      React.createElement('input', {
        value: value ?? '',
        placeholder,
        onChange: (e: React.ChangeEvent<HTMLInputElement>) =>
          onChangeText?.(e.target.value),
      }),
    View: ({ children }: { children?: React.ReactNode }) =>
      React.createElement('div', null, children),
  };
});

import { PayOnDeliveryControlsCard } from './PayOnDeliveryControlsCard';

const BASE_STATE: PayOnDeliveryManagementState = {
  settings: {
    masterEnabled: true,
    currency: 'NGN',
    locationMode: 'all',
    minimumProductSubtotal: '15000.00',
    maximumProductSubtotal: null,
    settingsVersion: 2,
    activeAllowRuleCount: 1,
  },
  locations: [],
  shippingZones: [],
  merchantCountryCode: 'NG',
  rules: [],
};

describe('PayOnDeliveryControlsCard', () => {
  it('toggles master switch immediately and lets configured order limits collapse and reopen', () => {
    const onToggleMaster = vi.fn();
    const onSaveLimits = vi.fn();
    const { rerender } = render(
      <PayOnDeliveryControlsCard
        state={BASE_STATE}
        enabled={true}
        minSubtotal="15000.00"
        maxSubtotal=""
        busy={false}
        onChangeMinSubtotal={vi.fn()}
        onChangeMaxSubtotal={vi.fn()}
        onToggleMaster={onToggleMaster}
        onSaveLimits={onSaveLimits}
      />
    );

    expect(screen.getByPlaceholderText('Min (NGN)')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Order limits/i }));
    expect(screen.queryByPlaceholderText('Min (NGN)')).not.toBeInTheDocument();

    fireEvent.click(
      screen.getByRole('switch', { name: 'Enable Pay on Delivery' })
    );
    expect(onToggleMaster).toHaveBeenCalledWith(false);

    rerender(
      <PayOnDeliveryControlsCard
        state={{
          ...BASE_STATE,
          settings: {
            ...BASE_STATE.settings,
            maximumProductSubtotal: '250000.00',
          },
        }}
        enabled={true}
        minSubtotal="15000.00"
        maxSubtotal="300000.00"
        busy={false}
        onChangeMinSubtotal={vi.fn()}
        onChangeMaxSubtotal={vi.fn()}
        onToggleMaster={onToggleMaster}
        onSaveLimits={onSaveLimits}
      />
    );

    expect(screen.getByPlaceholderText('Max (NGN)')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Save Limits' }));
    expect(onSaveLimits).toHaveBeenCalledTimes(1);
  });
});
