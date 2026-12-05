// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import type { PayOnDeliveryManagementState } from '@baci/shared/contracts';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const hoisted = vi.hoisted(() => ({
  searchMobilePodTargets: vi.fn(),
}));

vi.mock('@react-native-vector-icons/ionicons', () => ({
  default: () => null,
}));

vi.mock('./pod-admin-api', () => ({
  searchMobilePodTargets: (...args: unknown[]) =>
    hoisted.searchMobilePodTargets(...args),
}));

vi.mock('@/hooks/useTheme', () => ({
  useTheme: () => ({
    colors: {
      background: '#fff',
      border: '#ddd',
      card: '#fff',
      notification: '#c00',
      primary: '#000',
      success: '#16a34a',
      successLight: '#dcfce7',
      text: '#111',
      textSecondary: '#666',
      warning: '#d97706',
      warningLight: '#fef3c7',
    },
    shadows: { sm: {} },
  }),
}));

vi.mock('react-native', async () => {
  const React = await import('react');
  return {
    ActivityIndicator: () => React.createElement('span', null, 'Loading...'),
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

import { PayOnDeliveryQuickCatalogCard } from './PayOnDeliveryQuickCatalogCard';

const BASE_STATE: PayOnDeliveryManagementState = {
  settings: {
    masterEnabled: true,
    currency: 'NGN',
    locationMode: 'all',
    minimumProductSubtotal: null,
    maximumProductSubtotal: null,
    settingsVersion: 2,
    activeAllowRuleCount: 0,
  },
  locations: [],
  shippingZones: [],
  merchantCountryCode: 'NG',
  rules: [],
};

describe('PayOnDeliveryQuickCatalogCard', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('shows a retry action when brand loading fails and loads brands on retry', async () => {
    hoisted.searchMobilePodTargets
      .mockRejectedValueOnce(new Error('Network error'))
      .mockResolvedValueOnce([
        { id: 'brand-tecno', label: 'Tecno', subtitle: null, isActive: true },
      ]);
    const onToggleBrandAllow = vi.fn();

    render(
      <PayOnDeliveryQuickCatalogCard
        merchantId="merchant-1"
        state={BASE_STATE}
        busy={false}
        onAllowAllProducts={vi.fn()}
        onSwitchToSelectedOnly={vi.fn()}
        onToggleBrandAllow={onToggleBrandAllow}
        onAddException={vi.fn()}
        onOpenRuleEditor={vi.fn()}
      />
    );

    expect(
      await screen.findByText(/Couldn't load brands/i)
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    const tecnoChip = await screen.findByRole('button', { name: 'Tecno' });
    fireEvent.click(tecnoChip);

    await waitFor(() => {
      expect(onToggleBrandAllow).toHaveBeenCalledWith(
        { id: 'brand-tecno', label: 'Tecno', subtitle: null, isActive: true },
        null
      );
    });
  });
});
