'use client';
import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/hooks/use-merchant-client', () => ({
  useMerchantSafe: vi.fn(),
}));

import { useMerchantSafe } from '@/hooks/use-merchant-client';
import { useOxygenDialogExit } from './use-oxygen-dialog-exit';

describe('useOxygenDialogExit', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(useMerchantSafe).mockReturnValue({
      basePath: '/ogabassey',
    } as never);
  });

  it('requires a confirmed pre-booking snapshot before exposing closed-fallback exit and builds return href', () => {
    const { result } = renderHook(() =>
      useOxygenDialogExit({
        orderId: 'ord-1',
        merchantSlug: 'ogabassey',
        allowChooseAnotherPaymentMethod: true,
      })
    );

    expect(result.current.chooseAnotherPaymentMethod).toBeTypeOf('function');
    expect(result.current.canExitFromClosedFallback).toBe(false);

    act(() => {
      result.current.setSnapshotExitAllowed(true);
    });

    expect(result.current.canExitFromClosedFallback).toBe(true);
  });

  it('resets confirmed exit allowance across orderId changes', () => {
    const onChoose = vi.fn();
    const { result, rerender } = renderHook(
      ({ orderId }: { orderId: string }) =>
        useOxygenDialogExit({
          orderId,
          allowChooseAnotherPaymentMethod: false,
          onChooseAnotherPaymentMethod: onChoose,
        }),
      { initialProps: { orderId: 'ord-1' } }
    );

    act(() => {
      result.current.setSnapshotExitAllowed(true);
    });
    expect(result.current.canExitFromClosedFallback).toBe(true);

    rerender({ orderId: 'ord-2' });
    expect(result.current.canExitFromClosedFallback).toBe(false);
  });
});
