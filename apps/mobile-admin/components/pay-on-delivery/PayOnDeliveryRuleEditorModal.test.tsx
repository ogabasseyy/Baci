// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const hoisted = vi.hoisted(() => ({
  searchMobilePodTargets: vi.fn(),
  selectionAsync: vi.fn(),
}));

vi.mock('expo-haptics', () => ({
  selectionAsync: (...args: unknown[]) => hoisted.selectionAsync(...args),
}));

vi.mock('react-native-safe-area-context', () => ({
  SafeAreaView: ({ children }: { children?: React.ReactNode }) => (
    <div>{children}</div>
  ),
}));

vi.mock('@react-native-vector-icons/ionicons', () => ({
  default: () => null,
}));

vi.mock('@/hooks/useTheme', () => ({
  useTheme: () => ({
    colors: {
      background: '#fff',
      border: '#ddd',
      card: '#f8f8f8',
      notification: '#c00',
      primary: '#000',
      text: '#111',
      textOnPrimary: '#fff',
      textSecondary: '#666',
    },
  }),
}));

vi.mock('./pod-admin-api', () => ({
  searchMobilePodTargets: (...args: unknown[]) =>
    hoisted.searchMobilePodTargets(...args),
}));

vi.mock('react-native', async () => {
  const React = await import('react');
  return {
    ActivityIndicator: () => React.createElement('span', null, 'Loading...'),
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
          onClick: onPress,
          'aria-label': accessibilityLabel,
        },
        children
      ),
    ScrollView: ({ children }: { children?: React.ReactNode }) =>
      React.createElement('div', null, children),
    StyleSheet: { create: <T,>(styles: T) => styles },
    Text: ({ children }: { children?: React.ReactNode }) =>
      React.createElement('span', null, children),
    TextInput: ({
      value,
      onChangeText,
      placeholder,
    }: {
      value?: string;
      onChangeText?: (value: string) => void;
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

import { PayOnDeliveryRuleEditorModal } from './PayOnDeliveryRuleEditorModal';

describe('PayOnDeliveryRuleEditorModal', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    hoisted.searchMobilePodTargets.mockResolvedValue([
      { id: 'brand-1', label: 'Tecno', subtitle: null, isActive: true },
    ]);
  });

  it('switches to All target, validates bounds, and submits a valid rule', async () => {
    const onSubmit = vi.fn(async () => undefined);
    const onClose = vi.fn();

    render(
      <PayOnDeliveryRuleEditorModal
        visible={true}
        merchantId="merchant-1"
        currency="NGN"
        editingRule={null}
        saving={false}
        onClose={onClose}
        onSubmit={onSubmit}
      />
    );

    expect(screen.getByText('Add Pay on Delivery Rule')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'All' }));
    fireEvent.change(screen.getByPlaceholderText('Min subtotal'), {
      target: { value: '10000' },
    });
    fireEvent.change(screen.getByPlaceholderText('Max subtotal'), {
      target: { value: '500000' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save Rule' }));

    await waitFor(() => {
      expect(onSubmit).toHaveBeenCalledWith(
        expect.objectContaining({
          targetType: 'all',
          effect: 'allow',
          minimumProductSubtotal: '10000.00',
          maximumProductSubtotal: '500000.00',
        })
      );
    });

    fireEvent.click(screen.getByRole('button', { name: 'Close rule editor' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
