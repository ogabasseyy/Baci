import { act, renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { OpenOxygenCheckoutOrder } from './open-oxygen-order-guard';
import { useOpenOxygenConflictDialog } from './use-open-oxygen-conflict-dialog';

const OPEN_ORDER: OpenOxygenCheckoutOrder = {
  orderId: '11111111-1111-4111-8111-111111111111',
  orderNumber: 'ORD-261207-00QR-5',
  total: 250000,
  currency: 'NGN',
  stage: 'booked',
  canCancel: true,
};

describe('useOpenOxygenConflictDialog', () => {
  it('opens the modal with the conflicting order and resolves with the selected choice', async () => {
    const { result } = renderHook(() => useOpenOxygenConflictDialog());
    expect(result.current.openOrder).toBeNull();

    let resolvedChoice: string | undefined;
    act(() => {
      void result.current.resolveConflict(OPEN_ORDER).then((choice) => {
        resolvedChoice = choice;
      });
    });

    expect(result.current.openOrder).toEqual(OPEN_ORDER);

    act(() => {
      result.current.handleChoose('cancel_and_continue');
    });

    await act(async () => {
      await Promise.resolve();
    });

    expect(result.current.openOrder).toBeNull();
    expect(resolvedChoice).toBe('cancel_and_continue');
  });

  it('settles any pending conflict promise as keep when superseded or unmounted', async () => {
    const { result, unmount } = renderHook(() => useOpenOxygenConflictDialog());

    let firstChoice: string | undefined;
    let secondChoice: string | undefined;
    act(() => {
      void result.current.resolveConflict(OPEN_ORDER).then((choice) => {
        firstChoice = choice;
      });
    });

    const secondOrder: OpenOxygenCheckoutOrder = {
      ...OPEN_ORDER,
      orderId: '22222222-2222-4222-8222-222222222222',
      orderNumber: 'ORD-261207-00QR-6',
    };

    act(() => {
      void result.current.resolveConflict(secondOrder).then((choice) => {
        secondChoice = choice;
      });
    });

    await act(async () => {
      await Promise.resolve();
    });
    expect(firstChoice).toBe('keep');
    expect(result.current.openOrder).toEqual(secondOrder);

    unmount();

    await act(async () => {
      await Promise.resolve();
    });
    expect(secondChoice).toBe('keep');
  });

  it('immediately resolves late resolveConflict calls as keep after unmount', async () => {
    const { result, unmount } = renderHook(() => useOpenOxygenConflictDialog());
    const resolveConflict = result.current.resolveConflict;

    unmount();

    await expect(resolveConflict(OPEN_ORDER)).resolves.toBe('keep');
  });
});
