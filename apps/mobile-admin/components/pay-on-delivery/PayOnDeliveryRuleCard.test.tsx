// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import type { PayOnDeliveryRule } from '@baci/shared/contracts';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/hooks/useTheme', () => ({
  useTheme: () => ({
    colors: {
      border: '#ddd',
      card: '#fff',
      notification: '#c00',
      primary: '#000',
      text: '#111',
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
      accessibilityLabel,
    }: {
      children?: React.ReactNode;
      onPress?: () => void;
      accessibilityLabel?: string;
    }) =>
      React.createElement(
        'button',
        { type: 'button', onClick: onPress, 'aria-label': accessibilityLabel },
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
    View: ({ children }: { children?: React.ReactNode }) =>
      React.createElement('div', null, children),
  };
});

import { PayOnDeliveryRuleCard } from './PayOnDeliveryRuleCard';

const ACTIVE_RULE: PayOnDeliveryRule = {
  id: 'rule-1',
  targetType: 'brand',
  targetId: 'brand-1',
  targetLabel: 'Tecno',
  isTargetValid: true,
  effect: 'allow',
  minimumProductSubtotal: null,
  maximumProductSubtotal: null,
  active: true,
  rowVersion: 1,
  updatedAt: '2026-12-02T00:00:00Z',
};

describe('PayOnDeliveryRuleCard', () => {
  it('renders rule summary and triggers toggle, edit, and delete callbacks', () => {
    const onToggleActive = vi.fn();
    const onEdit = vi.fn();
    const onDelete = vi.fn();

    render(
      <PayOnDeliveryRuleCard
        rule={ACTIVE_RULE}
        busy={false}
        onToggleActive={onToggleActive}
        onEdit={onEdit}
        onDelete={onDelete}
      />
    );

    expect(screen.getByText('Allow')).toBeInTheDocument();
    expect(screen.getByText('Brand')).toBeInTheDocument();
    expect(screen.getByText('Tecno')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('switch', { name: 'Toggle Tecno rule' }));
    fireEvent.click(screen.getByRole('button', { name: 'Edit Tecno rule' }));
    fireEvent.click(screen.getByRole('button', { name: 'Delete Tecno rule' }));

    expect(onToggleActive).toHaveBeenCalledWith(ACTIVE_RULE, false);
    expect(onEdit).toHaveBeenCalledWith(ACTIVE_RULE);
    expect(onDelete).toHaveBeenCalledWith(ACTIVE_RULE);
  });

  it('shows warning and disables re-enabling when target is inactive', () => {
    render(
      <PayOnDeliveryRuleCard
        rule={{ ...ACTIVE_RULE, active: false, isTargetValid: false }}
        busy={false}
        onToggleActive={vi.fn()}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
      />
    );

    expect(
      screen.getByText(/Target is inactive or archived/i)
    ).toBeInTheDocument();
    expect(
      screen.getByRole('switch', { name: 'Toggle Tecno rule' })
    ).toBeDisabled();
  });
});
