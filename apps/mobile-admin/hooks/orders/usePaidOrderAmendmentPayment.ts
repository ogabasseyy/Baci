import { merchantRecordedDeltaSchema, staffTopUpSchema } from '@baci/shared';
import { useState } from 'react';
import type {
  AmendmentConfirmation,
  AmendmentPreview,
} from '@/lib/paid-order-amendment-api';

type RecordedMethod = NonNullable<
  AmendmentConfirmation['recordedDelta']
>['method'];

export function usePaidOrderAmendmentPayment(preview: AmendmentPreview | null) {
  const [evidenceId, setEvidenceId] = useState('');
  const [staffMethod, setStaffMethod] = useState<RecordedMethod | null>(null);
  const [receiptReference, setReceiptReference] = useState('');
  const adjustmentMinor = preview?.adjustmentMinor ?? 0;
  const canRecordMerchantDelta =
    preview?.canRecordMerchantDelta === true && adjustmentMinor !== 0;
  const canRecordStaffTopUp = preview?.canRecordStaffTopUp === true;
  const requiresPayment = adjustmentMinor > 0;
  const requiresEvidence =
    preview !== null &&
    preview.adjustmentMinor > 0 &&
    preview.bankEvidence !== undefined;
  const manualPayment =
    staffMethod === 'cash'
      ? { method: staffMethod }
      : { method: staffMethod, receiptReference };
  const staffTopUp = staffTopUpSchema.safeParse(manualPayment).data;
  const recordedDelta =
    merchantRecordedDeltaSchema.safeParse(manualPayment).data;
  const paymentReady = canRecordMerchantDelta
    ? Boolean(recordedDelta)
    : !requiresPayment ||
      (!requiresEvidence && !canRecordStaffTopUp) ||
      Boolean(
        (requiresEvidence && evidenceId) || (canRecordStaffTopUp && staffTopUp)
      );
  const paymentFields = canRecordMerchantDelta
    ? recordedDelta
      ? { recordedDelta }
      : {}
    : requiresPayment && requiresEvidence && evidenceId
      ? { bankEvidenceId: evidenceId }
      : requiresPayment && canRecordStaffTopUp && staffTopUp
        ? { staffTopUp }
        : {};

  function selectEvidence(id: string) {
    setStaffMethod(null);
    setReceiptReference('');
    setEvidenceId(id);
  }

  function selectStaffMethod(method: RecordedMethod) {
    setEvidenceId('');
    setReceiptReference('');
    setStaffMethod(method);
  }

  function reset() {
    setEvidenceId('');
    setStaffMethod(null);
    setReceiptReference('');
  }

  return {
    canRecordMerchantDelta,
    canRecordStaffTopUp,
    evidenceId,
    paymentFields,
    paymentReady,
    receiptReference,
    selectEvidence,
    selectStaffMethod,
    setReceiptReference,
    staffMethod,
    reset,
  };
}
