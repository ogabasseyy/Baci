'use client';
import { useEffect } from 'react';
import type { OxygenRuntimeSnapshot } from '@/schemas/oxygen-runtime-view';
import { canChooseAnotherOxygenPaymentMethod } from './can-choose-another-payment-method';

export function useOxygenPaymentExit({
  busy,
  snapshot,
  onChooseAnotherPaymentMethod,
  onCanChooseAnotherPaymentMethodChange,
}: {
  busy: boolean;
  snapshot: OxygenRuntimeSnapshot | null | undefined;
  onChooseAnotherPaymentMethod?: () => void;
  onCanChooseAnotherPaymentMethodChange?: (canChoose: boolean) => void;
}) {
  const canChooseAnotherPaymentMethod =
    !busy && canChooseAnotherOxygenPaymentMethod(snapshot);
  const chooseAnotherPaymentMethod = canChooseAnotherPaymentMethod
    ? onChooseAnotherPaymentMethod
    : undefined;

  useEffect(() => {
    onCanChooseAnotherPaymentMethodChange?.(canChooseAnotherPaymentMethod);
  }, [canChooseAnotherPaymentMethod, onCanChooseAnotherPaymentMethodChange]);

  return {
    canChooseAnotherPaymentMethod,
    chooseAnotherPaymentMethod,
  };
}
