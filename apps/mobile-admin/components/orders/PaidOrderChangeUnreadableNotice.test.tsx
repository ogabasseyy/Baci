import { fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import type { ThemeColors } from '@/constants/theme';
import { PaidOrderChangeUnreadableNotice } from './PaidOrderChangeUnreadableNotice';

vi.mock('react-native', () => ({
  Text: ({ children }: { children: ReactNode }) => <span>{children}</span>,
  View: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  Pressable: ({
    children,
    onPress,
    disabled,
  }: {
    children: ReactNode;
    onPress: () => void;
    disabled: boolean;
  }) => (
    <button disabled={disabled} onClick={onPress} type="button">
      {children}
    </button>
  ),
}));

it('explains unreadable saved state and disables reload while busy', () => {
  const onReload = vi.fn().mockResolvedValue(true);
  render(
    <PaidOrderChangeUnreadableNotice
      colors={{} as ThemeColors}
      disabled
      storageReadFailure={false}
      storageCleanupFailure={false}
      onReload={onReload}
    />
  );

  expect(screen.getByText(/saved confirmation is invalid/i)).toBeDefined();
  expect(
    (
      screen.getByRole('button', {
        name: 'Reload order status',
      }) as HTMLButtonElement
    ).disabled
  ).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: 'Reload order status' }));
  expect(onReload).not.toHaveBeenCalled();
});

it('reloads order status when enabled', () => {
  const onReload = vi.fn().mockResolvedValue(true);
  render(
    <PaidOrderChangeUnreadableNotice
      colors={{} as ThemeColors}
      disabled={false}
      storageReadFailure={false}
      storageCleanupFailure={false}
      onReload={onReload}
    />
  );
  fireEvent.click(screen.getByRole('button', { name: 'Reload order status' }));
  expect(onReload).toHaveBeenCalledOnce();
});

it('labels a retry when local storage could not be read', () => {
  render(
    <PaidOrderChangeUnreadableNotice
      colors={{} as ThemeColors}
      disabled={false}
      storageReadFailure
      storageCleanupFailure={false}
      onReload={vi.fn().mockResolvedValue(true)}
    />
  );
  expect(screen.getByText(/retry reading it before continuing/i)).toBeDefined();
  expect(
    screen.getByRole('button', { name: 'Retry reading confirmation' })
  ).toBeDefined();
});

it('offers status confirmation after clearing a confirmed request fails', () => {
  render(
    <PaidOrderChangeUnreadableNotice
      colors={{} as ThemeColors}
      disabled={false}
      storageReadFailure={false}
      storageCleanupFailure
      onReload={vi.fn().mockResolvedValue(true)}
    />
  );
  expect(screen.getByText(/confirmation result was received/i)).toBeDefined();
  expect(
    screen.getByRole('button', {
      name: 'Confirm order status and clear request',
    })
  ).toBeDefined();
});
