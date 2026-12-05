import { renderHook } from '@testing-library/react';
import { type PropsWithChildren, useContext } from 'react';
import { expect, it, vi } from 'vitest';
import { SheetTextInput } from '@/components/ui/SheetTextInput';
import { KeyboardSheetInputContext } from './KeyboardSheetInputContext';

vi.mock('@/components/ui/SheetTextInput', () => ({
  SheetTextInput: () => null,
}));

it('uses a provided sheet input and falls back when there is no sheet provider', () => {
  function Wrapper({ children }: PropsWithChildren) {
    return (
      <KeyboardSheetInputContext.Provider value={SheetTextInput}>
        {children}
      </KeyboardSheetInputContext.Provider>
    );
  }

  expect(
    renderHook(() => useContext(KeyboardSheetInputContext)).result.current
  ).toBeNull();
  expect(
    renderHook(() => useContext(KeyboardSheetInputContext), {
      wrapper: Wrapper,
    }).result.current
  ).toBe(SheetTextInput);
});
