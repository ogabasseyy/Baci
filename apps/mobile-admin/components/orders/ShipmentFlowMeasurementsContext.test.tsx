import { renderHook } from '@testing-library/react';
import { type PropsWithChildren, useContext } from 'react';
import { expect, it, vi } from 'vitest';
import { ShipmentFlowMeasurementsContext } from './ShipmentFlowMeasurementsContext';

it('shares the footer measurement only inside a measured shipping sheet', () => {
  const measurements = {
    footerHeight: 48,
    setHeaderHeight: vi.fn(),
    setOptionsHeight: vi.fn(),
  };
  function Wrapper({ children }: PropsWithChildren) {
    return (
      <ShipmentFlowMeasurementsContext.Provider value={measurements}>
        {children}
      </ShipmentFlowMeasurementsContext.Provider>
    );
  }

  expect(
    renderHook(() => useContext(ShipmentFlowMeasurementsContext)).result.current
  ).toBeNull();
  expect(
    renderHook(() => useContext(ShipmentFlowMeasurementsContext), {
      wrapper: Wrapper,
    }).result.current?.footerHeight
  ).toBe(48);
});
