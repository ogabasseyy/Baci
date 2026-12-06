import { render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { SPACING } from '@/constants/theme';
import { KeyboardSheetScroll } from './KeyboardSheetScroll';

vi.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ bottom: 20 }),
}));
vi.mock('@gorhom/bottom-sheet', () => ({
  BottomSheetScrollView: ({ children }: { children: ReactNode }) => (
    <section aria-label="Sheet scrolling">{children}</section>
  ),
}));
vi.mock('react-native-keyboard-controller', () => ({
  useKeyboardState: (select: (state: { height: number }) => number) =>
    select({ height: 250 }),
  KeyboardAwareScrollView: ({
    children,
    extraKeyboardSpace,
    bottomOffset,
  }: {
    children: ReactNode;
    extraKeyboardSpace: number;
    bottomOffset: number;
  }) => (
    <section
      aria-label="Keyboard scrolling"
      data-space={extraKeyboardSpace}
      data-offset={bottomOffset}
    >
      {children}
    </section>
  ),
}));

describe('KeyboardSheetScroll', () => {
  it('accounts for the footer without reserving the keyboard height twice on iOS', () => {
    render(
      <KeyboardSheetScroll mode="fit-content" footerHeight={36}>
        GIG waybill
      </KeyboardSheetScroll>
    );

    const scroll = screen.getByRole('region', { name: 'Keyboard scrolling' });
    expect(scroll.getAttribute('data-space')).toBe('-250');
    expect(scroll.getAttribute('data-offset')).toBe(String(36 + SPACING.sm));
    expect(screen.getByText('GIG waybill')).toBeTruthy();
  });

  it('uses a native scroll area for the Android modal', () => {
    render(
      <KeyboardSheetScroll mode="native">Shipping methods</KeyboardSheetScroll>
    );
    expect(screen.getByText('Shipping methods')).toBeTruthy();
    expect(
      screen.queryByRole('region', { name: 'Keyboard scrolling' })
    ).toBeNull();
  });
});
