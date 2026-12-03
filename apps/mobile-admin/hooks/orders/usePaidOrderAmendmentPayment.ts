import { staffTopUpSchema } from '@baci/shared';
import { useState } from 'react';
import type { AmendmentPreview } from '@/lib/paid-order-amendment-api';

export function usePaidOrderAmendmentPayment(preview: AmendmentPreview | null) {
  const [evidenceId, setEvidenceId] = useState('');
  const [staffMethod, setStaffMethod] = useState<'cash' | 'pos' | null>(null);
  const [receiptReference, setReceiptReference] = useState('');
  const canRecordStaffTopUp = preview?.canRecordStaffTopUp === true;
  const requiresPayment = (preview?.adjustmentMinor ?? 0) > 0;
  const requiresEvidence =
    preview !== null &&
    preview.adjustmentMinor > 0 &&
    preview.bankEvidence !== undefined;
  const staffTopUp = staffTopUpSchema.safeParse(
    staffMethod === 'pos'
      ? { method: staffMethod, receiptReference }
      : { method: staffMethod }
  ).data;
  const paymentReady =
    !requiresPayment ||
    (!requiresEvidence && !canRecordStaffTopUp) ||
    Boolean(
      (requiresEvidence && evidenceId) || (canRecordStaffTopUp && staffTopUp)
    );
  const paymentFields =
    requiresPayment && requiresEvidence && evidenceId
      ? { bankEvidenceId: evidenceId }
      : requiresPayment && canRecordStaffTopUp && staffTopUp
        ? { staffTopUp }
        : {};

  function selectEvidence(id: string) {
    setStaffMethod(null);
    setReceiptReference('');
    setEvidenceId(id);
  }

  function selectStaffMethod(method: 'cash' | 'pos') {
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
