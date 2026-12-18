import { fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import { createPaidOrderChangeActionRenderer } from './createPaidOrderChangeActionRenderer';

vi.mock('@/hooks/useTheme', () => ({ useTheme: () => ({ colors: {} }) }));
vi.mock('react-native', () => ({
  Pressable: ({
    accessibilityState,
    children,
    disabled,
    onPress,
  }: {
    accessibilityState: { disabled: boolean; selected?: boolean };
    children: ReactNode;
    disabled: boolean;
    onPress: () => void;
  }) => (
    <button
      aria-pressed={accessibilityState.selected}
      disabled={disabled}
      onClick={onPress}
      type="button"
    >
      {children}
    </button>
  ),
  Text: ({ children }: { children: ReactNode }) => <span>{children}</span>,
  View: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));

it('disables a busy action while preserving its selected state and key', () => {
  const onPress = vi.fn();
  const action = createPaidOrderChangeActionRenderer(true)(
    'Confirm change',
    onPress,
    false,
    true,
    'confirm-change'
  );

  expect(action.key).toBe('confirm-change');
  render(action);

  const button = screen.getByRole('button', { name: 'Confirm change' });
  expect((button as HTMLButtonElement).disabled).toBe(true);
  expect(button.getAttribute('aria-pressed')).toBe('true');
  fireEvent.click(button);
  expect(onPress).not.toHaveBeenCalled();
});

it('forwards a custom disabled state and press callback', () => {
  const onPress = vi.fn();
  const action = createPaidOrderChangeActionRenderer(false)(
    'Search catalog',
    onPress,
    false
  );

  expect(action.key).toBe('Search catalog');
  render(action);
  fireEvent.click(screen.getByRole('button', { name: 'Search catalog' }));
  expect(onPress).toHaveBeenCalledOnce();
});

it('disables an explicitly disabled action', () => {
  const action = createPaidOrderChangeActionRenderer(false)(
    'Confirm change',
    vi.fn(),
    true
  );

  render(action);
  expect(
    (
      screen.getByRole('button', {
        name: 'Confirm change',
      }) as HTMLButtonElement
    ).disabled
  ).toBe(true);
});
