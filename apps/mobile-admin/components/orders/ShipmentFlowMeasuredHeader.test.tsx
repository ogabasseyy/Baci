import { fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { ShipmentFlowMeasuredHeader } from './ShipmentFlowMeasuredHeader';
import { ShipmentFlowMeasurementsContext } from './ShipmentFlowMeasurementsContext';

vi.mock('react-native', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react-native')>()),
  View: ({
    children,
    onLayout,
  }: {
    children: ReactNode;
    onLayout: (event: { nativeEvent: { layout: { height: number } } }) => void;
  }) => (
    <button
      type="button"
      onClick={() => onLayout({ nativeEvent: { layout: { height: 88 } } })}
    >
      {children}
    </button>
  ),
}));

describe('ShipmentFlowMeasuredHeader', () => {
  it('reports the measured height to the shipping options layout', () => {
    const setHeaderHeight = vi.fn();
    render(
      <ShipmentFlowMeasurementsContext.Provider
        value={{ footerHeight: 0, setHeaderHeight, setOptionsHeight: vi.fn() }}
      >
        <ShipmentFlowMeasuredHeader>
          Shipping progress
        </ShipmentFlowMeasuredHeader>
      </ShipmentFlowMeasurementsContext.Provider>
    );

    fireEvent.click(screen.getByRole('button', { name: 'Shipping progress' }));
    expect(setHeaderHeight).toHaveBeenCalledWith(88);
  });

  it('renders the header directly outside the measured sheet', () => {
    render(
      <ShipmentFlowMeasuredHeader>Shipping progress</ShipmentFlowMeasuredHeader>
    );
    expect(screen.getByText('Shipping progress')).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
  });
});
