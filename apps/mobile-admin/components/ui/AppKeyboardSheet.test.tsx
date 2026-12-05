import '@testing-library/jest-dom/vitest';
import { render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { AppKeyboardSheet } from './AppKeyboardSheet';

const keyboard = vi.hoisted(() => ({ shown: false, isIos: true }));
vi.mock('@/config/runtime-platform', () => ({
  isRuntimePlatform: (platform: string) => platform === 'ios' && keyboard.isIos,
}));
vi.mock('./KeyboardSheetScroll', () => ({
  KeyboardSheetScroll: ({ children }: { children: ReactNode }) => children,
}));
vi.mock('@/hooks/useKeyboardShown', () => ({
  useKeyboardShown: () => keyboard.shown,
}));
vi.mock('@/hooks/useTheme', () => ({ useTheme: () => ({ colors: {} }) }));
vi.mock('@/components/ui/SheetTextInput', () => ({
  SheetTextInput: () => null,
}));
vi.mock('@/components/ui/KeyboardAwareModalContainer', () => ({
  KeyboardAwareModalContainer: ({ children }: { children: ReactNode }) => (
    <section aria-label="Android keyboard">{children}</section>
  ),
}));
vi.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 20 }),
}));
vi.mock('react-native-gesture-handler', () => ({
  GestureHandlerRootView: ({ children }: { children: ReactNode }) => children,
}));
vi.mock('@gorhom/bottom-sheet', () => ({
  default: ({
    children,
    footerComponent: Footer,
  }: {
    children: ReactNode;
    footerComponent: () => ReactNode;
  }) => (
    <section aria-label="iOS sheet">
      {children}
      <Footer />
    </section>
  ),
  BottomSheetFooter: ({ children }: { children: ReactNode }) => children,
  useBottomSheetTimingConfigs: () => ({}),
}));
vi.mock('react-native-keyboard-controller', () => ({
  KeyboardExtender: ({
    children,
    enabled,
  }: {
    children: ReactNode;
    enabled: boolean;
  }) =>
    enabled ? (
      <section aria-label="Keyboard controls">{children}</section>
    ) : null,
}));

function Layout({ isIos }: { isIos: boolean }) {
  keyboard.isIos = isIos;
  return (
    <AppKeyboardSheet
      backdrop={null}
      footer={<button type="button">Sheet save</button>}
      keyboardFooter={<button type="button">Keyboard save</button>}
    >
      Enter identifier
    </AppKeyboardSheet>
  );
}

describe('AppKeyboardSheet', () => {
  it('keeps a fitted sheet footer inside Gorhom when there is no separate keyboard accessory', () => {
    keyboard.isIos = true;
    keyboard.shown = true;
    render(
      <AppKeyboardSheet
        backdrop={null}
        fitContent
        footer={<button type="button">Check waybill</button>}
      >
        Waybill field
      </AppKeyboardSheet>
    );
    expect(screen.getByRole('region', { name: 'iOS sheet' })).toContainElement(
      screen.getByRole('button', { name: 'Check waybill' })
    );
    expect(
      screen.queryByRole('region', { name: 'Keyboard controls' })
    ).toBeNull();
  });
  it('moves the save control from the iOS sheet to the visible keyboard', () => {
    keyboard.shown = false;
    const { rerender } = render(<Layout isIos />);
    expect(screen.getByRole('button', { name: 'Sheet save' })).toBeTruthy();

    keyboard.shown = true;
    rerender(<Layout isIos />);
    expect(screen.queryByRole('button', { name: 'Sheet save' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Keyboard save' })).toBeTruthy();
  });

  it('leaves Android in its keyboard-aware modal', () => {
    keyboard.shown = true;
    render(<Layout isIos={false} />);
    expect(
      screen.getByRole('region', { name: 'Android keyboard' })
    ).toContainElement(screen.getByRole('button', { name: 'Sheet save' }));
    expect(screen.getByText('Enter identifier')).toBeTruthy();
    expect(
      screen.queryByRole('region', { name: 'Keyboard controls' })
    ).toBeNull();
  });
});
