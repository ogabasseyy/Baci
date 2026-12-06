'use client';

import type { z } from 'zod';
import type { amendmentPreviewResult } from '@/schemas/order-amendment';
import { OrderAmendmentEvidenceSelect } from './order-amendment-evidence-select';
import { OrderAmendmentRecordedDelta } from './order-amendment-recorded-delta';

interface OrderAmendmentAdjustmentSectionProps {
  preview: z.infer<typeof amendmentPreviewResult>;
  canRefund: boolean;
  requiresRecordedDelta: boolean;
  requiresBankEvidence: boolean;
  recordedMethod: string;
  onRecordedMethodChange: (value: string) => void;
  receiptReference: string;
  onReceiptReferenceChange: (value: string) => void;
  bankEvidenceId: string;
  onBankEvidenceChange: (value: string) => void;
  money: (minor: number) => string;
}

export function OrderAmendmentAdjustmentSection({
  preview,
  canRefund,
  requiresRecordedDelta,
  requiresBankEvidence,
  recordedMethod,
  onRecordedMethodChange,
  receiptReference,
  onReceiptReferenceChange,
  bankEvidenceId,
  onBankEvidenceChange,
  money,
}: OrderAmendmentAdjustmentSectionProps) {
  return (
    <>
      {requiresRecordedDelta &&
      preview.adjustmentMinor < 0 &&
      !canRefund ? null : requiresRecordedDelta ? (
        <OrderAmendmentRecordedDelta
          isRefund={preview.adjustmentMinor < 0}
          amount={money(Math.abs(preview.adjustmentMinor))}
          method={recordedMethod}
          onMethodChange={onRecordedMethodChange}
          receiptReference={receiptReference}
          onReceiptReferenceChange={onReceiptReferenceChange}
        />
      ) : (
        <p className="text-sm">
          {requiresBankEvidence
            ? preview.canRecordStaffTopUp && !preview.bankEvidence?.length
              ? `Balance due ${money(preview.adjustmentMinor)}.`
              : `Select the verified payment of ${money(preview.adjustmentMinor)} to confirm.`
            : preview.adjustmentMinor > 0
              ? `Balance due ${money(preview.adjustmentMinor)}. Fulfillment will be held.`
              : preview.adjustmentMinor < 0
                ? `Refund owed ${money(-preview.adjustmentMinor)}. Fulfillment will be held.`
                : 'The order total is unchanged.'}
        </p>
      )}
      {requiresBankEvidence && (
        <OrderAmendmentEvidenceSelect
          entries={preview.bankEvidence}
          value={bankEvidenceId}
          onChange={onBankEvidenceChange}
          money={money}
          canRecordStaffTopUp={preview.canRecordStaffTopUp === true}
        />
      )}
      {preview.adjustmentMinor < 0 && !canRefund && (
        <p role="status" className="text-sm">
          A staff member with refund permission must confirm this change.
        </p>
      )}
    </>
  );
}
