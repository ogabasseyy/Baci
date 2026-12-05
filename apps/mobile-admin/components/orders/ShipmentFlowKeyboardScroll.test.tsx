import { render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { SPACING } from '@/constants/theme';
import { ShipmentFlowKeyboardScroll } from './ShipmentFlowKeyboardScroll';
import { ShipmentFlowMeasurementsContext } from './ShipmentFlowMeasurementsContext';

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

describe('ShipmentFlowKeyboardScroll', () => {
  it('accounts for the footer without reserving the keyboard height twice on iOS', () => {
    render(
      <ShipmentFlowMeasurementsContext.Provider
        value={{
          footerHeight: 36,
          setHeaderHeight: vi.fn(),
          setOptionsHeight: vi.fn(),
        }}
      >
        <ShipmentFlowKeyboardScroll isIos step="method" footer={null}>
          GIG waybill
        </ShipmentFlowKeyboardScroll>
      </ShipmentFlowMeasurementsContext.Provider>
    );

    const scroll = screen.getByRole('region', { name: 'Keyboard scrolling' });
    expect(scroll.getAttribute('data-space')).toBe('-250');
    expect(scroll.getAttribute('data-offset')).toBe(String(36 + SPACING.sm));
    expect(screen.getByText('GIG waybill')).toBeTruthy();
  });

  it('keeps the Android footer available outside the scrollable options', () => {
    render(
      <ShipmentFlowKeyboardScroll
        isIos={false}
        step="method"
        footer={<button type="button">Continue</button>}
      >
        Shipping methods
      </ShipmentFlowKeyboardScroll>
    );
    expect(screen.getByText('Shipping methods')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Continue' })).toBeTruthy();
    expect(
      screen.queryByRole('region', { name: 'Keyboard scrolling' })
    ).toBeNull();
  });
});
