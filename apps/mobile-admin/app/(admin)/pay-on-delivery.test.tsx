import '@testing-library/jest-dom/vitest';
import type {
  PayOnDeliveryManagementState,
  PayOnDeliveryRule,
} from '@baci/shared/contracts';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const hoisted = vi.hoisted(() => ({
  alert: vi.fn(),
  deleteMobilePodRule: vi.fn(),
  fetchMobilePodState: vi.fn(),
  hapticsNotification: vi.fn(),
  invalidateQueries: vi.fn(),
  refetch: vi.fn(),
  saveMobilePodSettings: vi.fn(),
  setQueryData: vi.fn(),
  upsertMobilePodRule: vi.fn(),
  useMerchant: vi.fn(),
  useQuery: vi.fn(),
}));

vi.mock('expo-router', () => ({
  Stack: { Screen: () => null },
}));

vi.mock('expo-haptics', () => ({
  NotificationFeedbackType: { Success: 'success' },
  notificationAsync: (...args: unknown[]) =>
    hoisted.hapticsNotification(...args),
}));

vi.mock('react-native-safe-area-context', () => ({
  SafeAreaView: ({ children }: { children?: React.ReactNode }) => (
    <div>{children}</div>
  ),
}));

vi.mock('react-native', async () => {
  const React = await import('react');
  return {
    ActivityIndicator: () => React.createElement('span', null, 'Loading...'),
    Alert: { alert: (...args: unknown[]) => hoisted.alert(...args) },
    Modal: ({
      visible,
      children,
    }: {
      visible?: boolean;
      children?: React.ReactNode;
    }) =>
      visible ? React.createElement('div', { role: 'dialog' }, children) : null,
    Pressable: ({
      children,
      disabled,
      onPress,
      accessibilityLabel,
    }: {
      children?: React.ReactNode;
      disabled?: boolean;
      onPress?: () => void;
      accessibilityLabel?: string;
    }) =>
      React.createElement(
        'button',
        {
          type: 'button',
          disabled,
          'aria-label': accessibilityLabel,
          onClick: onPress,
        },
        children
      ),
    ScrollView: ({ children }: { children?: React.ReactNode }) =>
      React.createElement('div', null, children),
    StyleSheet: { create: <T,>(styles: T) => styles },
    Switch: ({
      value,
      disabled,
      onValueChange,
      accessibilityLabel,
    }: {
      value?: boolean;
      disabled?: boolean;
      onValueChange?: (next: boolean) => void;
      accessibilityLabel?: string;
    }) =>
      React.createElement('input', {
        type: 'checkbox',
        role: 'switch',
        'aria-label': accessibilityLabel,
        checked: Boolean(value),
        disabled,
        onChange: (event: React.ChangeEvent<HTMLInputElement>) =>
          onValueChange?.(event.target.checked),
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
        onChange: (event: React.ChangeEvent<HTMLInputElement>) =>
          onChangeText?.(event.target.value),
      }),
    View: ({ children }: { children?: React.ReactNode }) =>
      React.createElement('div', null, children),
  };
});

vi.mock('@tanstack/react-query', () => ({
  useQuery: (...args: unknown[]) => hoisted.useQuery(...args),
  useQueryClient: () => ({
    setQueryData: hoisted.setQueryData,
    invalidateQueries: hoisted.invalidateQueries,
  }),
}));

vi.mock('@/hooks/useMerchant', () => ({
  useMerchant: () => hoisted.useMerchant(),
}));

vi.mock('@/hooks/useTheme', () => ({
  useTheme: () => ({
    colors: {
      background: '#fff',
      border: '#e5e7eb',
      card: '#fff',
      notification: '#ef4444',
      primary: '#111',
      text: '#111',
      textOnPrimary: '#fff',
      textSecondary: '#666',
      warning: '#f59e0b',
      warningLight: '#fef3c7',
    },
    shadows: { sm: {} },
  }),
}));

vi.mock('@/components/ui/ScreenSkeleton', () => ({
  ScreenSkeleton: () => <div data-testid="screen-skeleton" />,
}));

vi.mock('@/components/pay-on-delivery/pod-admin-api', () => ({
  deleteMobilePodRule: (...args: unknown[]) =>
    hoisted.deleteMobilePodRule(...args),
  fetchMobilePodState: (...args: unknown[]) =>
    hoisted.fetchMobilePodState(...args),
  saveMobilePodSettings: (...args: unknown[]) =>
    hoisted.saveMobilePodSettings(...args),
  searchMobilePodTargets: vi.fn().mockResolvedValue([]),
  upsertMobilePodRule: (...args: unknown[]) =>
    hoisted.upsertMobilePodRule(...args),
}));

import PayOnDeliveryScreen from './pay-on-delivery';

const ACTIVE_RULE: PayOnDeliveryRule = {
  id: 'rule-1',
  targetType: 'brand',
  targetId: 'brand-1',
  targetLabel: 'Tecno',
  isTargetValid: true,
  effect: 'allow',
  minimumProductSubtotal: '15000.00',
  maximumProductSubtotal: '500000.00',
  active: true,
  rowVersion: 2,
  updatedAt: '2026-12-02T00:00:00Z',
};

const BASE_STATE: PayOnDeliveryManagementState = {
  settings: {
    masterEnabled: true,
    minimumProductSubtotal: '10000.00',
    maximumProductSubtotal: '1000000.00',
    currency: 'NGN',
    locationMode: 'all',
    settingsVersion: 3,
    activeAllowRuleCount: 1,
  },
  rules: [ACTIVE_RULE],
  locations: [],
  shippingZones: [],
  merchantCountryCode: 'NG',
};

describe('PayOnDeliveryScreen (mobile-admin)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    hoisted.useMerchant.mockReturnValue({
      merchant: { id: 'merchant-1' },
      isLoading: false,
    });
    hoisted.useQuery.mockReturnValue({
      data: BASE_STATE,
      isLoading: false,
      isError: false,
      refetch: hoisted.refetch,
    });
    hoisted.saveMobilePodSettings.mockResolvedValue(BASE_STATE);
    hoisted.upsertMobilePodRule.mockResolvedValue(BASE_STATE);
    hoisted.deleteMobilePodRule.mockResolvedValue({
      ...BASE_STATE,
      rules: [],
    });
  });

  it('renders a loading skeleton while merchant or policy state is loading', () => {
    hoisted.useQuery.mockReturnValue({
      data: undefined,
      isLoading: true,
      isError: false,
      refetch: hoisted.refetch,
    });

    render(<PayOnDeliveryScreen />);
    expect(screen.getByTestId('screen-skeleton')).toBeInTheDocument();
  });

  it('renders an error fallback and retries when policy fetch fails', () => {
    hoisted.useQuery.mockReturnValue({
      data: undefined,
      isLoading: false,
      isError: true,
      refetch: hoisted.refetch,
    });

    render(<PayOnDeliveryScreen />);
    expect(
      screen.getByText('Failed to load Pay on Delivery settings.')
    ).toBeInTheDocument();

    fireEvent.click(screen.getByText('Retry'));
    expect(hoisted.refetch).toHaveBeenCalledTimes(1);
  });

  it('validates subtotal bounds before saving and persists valid settings updates', async () => {
    render(<PayOnDeliveryScreen />);

    const minInput = screen.getByPlaceholderText('Min (NGN)');
    const maxInput = screen.getByPlaceholderText('Max (NGN)');

    // Invalid: min > max triggers validation alert without API call
    fireEvent.change(minInput, { target: { value: '50000' } });
    fireEvent.change(maxInput, { target: { value: '20000' } });
    fireEvent.click(screen.getByText('Save Limits'));

    expect(hoisted.alert).toHaveBeenCalledWith(
      'Invalid bounds',
      'Maximum subtotal must be greater than or equal to minimum.'
    );
    expect(hoisted.saveMobilePodSettings).not.toHaveBeenCalled();

    // Valid bounds save cleanly and update query cache
    fireEvent.change(minInput, { target: { value: '15000' } });
    fireEvent.change(maxInput, { target: { value: '800000' } });
    fireEvent.click(screen.getByText('Save Limits'));

    await waitFor(() => {
      expect(hoisted.saveMobilePodSettings).toHaveBeenCalledWith({
        merchantId: 'merchant-1',
        expectedSettingsVersion: 3,
        enabled: true,
        minimumProductSubtotal: '15000.00',
        maximumProductSubtotal: '800000.00',
        currency: 'NGN',
      });
    });
    expect(hoisted.setQueryData).toHaveBeenCalledWith(
      ['pod-policy', 'merchant-1'],
      BASE_STATE
    );
  });

  it('refetches and alerts when saving settings fails', async () => {
    hoisted.saveMobilePodSettings.mockRejectedValueOnce(
      new Error('Settings changed elsewhere')
    );

    render(<PayOnDeliveryScreen />);
    fireEvent.change(screen.getByPlaceholderText('Min (NGN)'), {
      target: { value: '12000' },
    });
    fireEvent.click(screen.getByText('Save Limits'));

    await waitFor(() => {
      expect(hoisted.alert).toHaveBeenCalledWith(
        'Could not save settings',
        'Settings changed elsewhere'
      );
    });
    expect(hoisted.refetch).toHaveBeenCalledTimes(1);
  });

  it('renders empty-rules banner with quick All products action when enabled with 0 allow rules', async () => {
    hoisted.useQuery.mockReturnValue({
      data: {
        settings: { ...BASE_STATE.settings, activeAllowRuleCount: 0 },
        rules: [],
      },
      isLoading: false,
      isError: false,
      refetch: hoisted.refetch,
    });

    render(<PayOnDeliveryScreen />);
    expect(
      screen.getByText('No products are eligible yet')
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'All products' }));
    await waitFor(() => {
      expect(hoisted.upsertMobilePodRule).toHaveBeenCalledWith(
        expect.objectContaining({
          merchantId: 'merchant-1',
          expectedSettingsVersion: 3,
          ruleId: null,
          expectedRowVersion: 0,
          targetType: 'all',
          effect: 'allow',
          active: true,
        })
      );
    });
  });

  it('updates an existing active all-products deny rule in place on quick All products', async () => {
    hoisted.useQuery.mockReturnValue({
      data: {
        settings: { ...BASE_STATE.settings, activeAllowRuleCount: 0 },
        rules: [
          {
            id: 'rule-all-deny',
            targetType: 'all',
            targetId: null,
            targetLabel: 'All products',
            isTargetValid: true,
            effect: 'deny',
            minimumProductSubtotal: null,
            maximumProductSubtotal: null,
            active: true,
            rowVersion: 5,
            updatedAt: '2026-12-02T00:00:00Z',
          },
        ],
      },
      isLoading: false,
      isError: false,
      refetch: hoisted.refetch,
    });

    render(<PayOnDeliveryScreen />);
    fireEvent.click(screen.getByRole('button', { name: 'All products' }));

    await waitFor(() => {
      expect(hoisted.upsertMobilePodRule).toHaveBeenCalledWith({
        merchantId: 'merchant-1',
        expectedSettingsVersion: 3,
        ruleId: 'rule-all-deny',
        expectedRowVersion: 5,
        targetType: 'all',
        targetId: null,
        effect: 'allow',
        minimumProductSubtotal: null,
        maximumProductSubtotal: null,
        active: true,
      });
    });
  });

  it('toggles rule active status and confirms rule deletion', async () => {
    render(<PayOnDeliveryScreen />);

    fireEvent.click(
      screen.getByRole('button', { name: /Rules & Exceptions \(1\)/i })
    );
    fireEvent.click(screen.getByRole('switch', { name: 'Toggle Tecno rule' }));
    await waitFor(() => {
      expect(hoisted.upsertMobilePodRule).toHaveBeenCalledWith(
        expect.objectContaining({
          ruleId: 'rule-1',
          expectedRowVersion: 2,
          active: false,
        })
      );
    });

    fireEvent.click(screen.getByRole('button', { name: 'Delete Tecno rule' }));
    expect(hoisted.alert).toHaveBeenCalledWith(
      'Delete rule',
      'Remove the allow rule for Tecno?',
      expect.any(Array)
    );

    const buttons = hoisted.alert.mock.calls.at(-1)?.[2] as Array<{
      text: string;
      onPress?: () => Promise<void>;
    }>;
    const deleteAction = buttons.find((button) => button.text === 'Delete');
    await act(async () => {
      await deleteAction?.onPress?.();
    });

    expect(hoisted.deleteMobilePodRule).toHaveBeenCalledWith({
      merchantId: 'merchant-1',
      ruleId: 'rule-1',
      expectedSettingsVersion: 3,
      expectedRowVersion: 2,
    });
  });
});
