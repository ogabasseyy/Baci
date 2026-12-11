'use client';
import { renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { OxygenRuntimeSnapshot } from '@/schemas/oxygen-runtime-view';
import { useOxygenPaymentExit } from './use-oxygen-payment-exit';

function makeSnapshot(
  overrides: Partial<OxygenRuntimeSnapshot> = {}
): OxygenRuntimeSnapshot {
  return {
    workflowId: 'wf-1',
    version: 1,
    stage: 'eligibility_required',
    executionEnabled: true,
    pending: null,
    state: {},
    ...overrides,
  } as OxygenRuntimeSnapshot;
}

describe('useOxygenPaymentExit', () => {
  it('enables exit and notifies parent on idle pre-booking snapshots', () => {
    const onChoose = vi.fn();
    const onCanChange = vi.fn();
    const { result } = renderHook(() =>
      useOxygenPaymentExit({
        busy: false,
        snapshot: makeSnapshot(),
        onChooseAnotherPaymentMethod: onChoose,
        onCanChooseAnotherPaymentMethodChange: onCanChange,
      })
    );

    expect(result.current.canChooseAnotherPaymentMethod).toBe(true);
    expect(result.current.chooseAnotherPaymentMethod).toBe(onChoose);
    expect(onCanChange).toHaveBeenCalledWith(true);
  });

  it('disables exit when busy or after a booking reference exists', () => {
    const onChoose = vi.fn();
    const onCanChange = vi.fn();
    const { result, rerender } = renderHook(
      ({
        busy,
        snapshot,
      }: {
        busy: boolean;
        snapshot: OxygenRuntimeSnapshot;
      }) =>
        useOxygenPaymentExit({
          busy,
          snapshot,
          onChooseAnotherPaymentMethod: onChoose,
          onCanChooseAnotherPaymentMethodChange: onCanChange,
        }),
      { initialProps: { busy: true, snapshot: makeSnapshot() } }
    );

    expect(result.current.canChooseAnotherPaymentMethod).toBe(false);
    expect(result.current.chooseAnotherPaymentMethod).toBeUndefined();
    expect(onCanChange).toHaveBeenLastCalledWith(false);

    rerender({
      busy: false,
      snapshot: makeSnapshot({
        stage: 'booked',
        state: { bookingReference: 'BK-1' } as never,
      }),
    });

    expect(result.current.canChooseAnotherPaymentMethod).toBe(false);
    expect(result.current.chooseAnotherPaymentMethod).toBeUndefined();
  });
});
