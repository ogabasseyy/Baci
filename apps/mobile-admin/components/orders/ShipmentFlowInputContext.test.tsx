import { renderHook } from '@testing-library/react';
import { type PropsWithChildren, useContext } from 'react';
import { expect, it, vi } from 'vitest';
import { SheetTextInput } from '@/components/ui/SheetTextInput';
import { ShipmentFlowInputContext } from './ShipmentFlowInputContext';

vi.mock('@/components/ui/SheetTextInput', () => ({
  SheetTextInput: () => null,
}));

it('uses a provided sheet input and falls back when there is no sheet provider', () => {
  function Wrapper({ children }: PropsWithChildren) {
    return (
      <ShipmentFlowInputContext.Provider value={SheetTextInput}>
        {children}
      </ShipmentFlowInputContext.Provider>
    );
  }

  expect(
    renderHook(() => useContext(ShipmentFlowInputContext)).result.current
  ).toBeNull();
  expect(
    renderHook(() => useContext(ShipmentFlowInputContext), { wrapper: Wrapper })
      .result.current
  ).toBe(SheetTextInput);
});
