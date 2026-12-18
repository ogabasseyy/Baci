import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { z } from 'zod';
import type { amendmentPreviewResult } from '@/schemas/order-amendment';
import { OrderAmendmentAdjustmentSection } from './order-amendment-adjustment-section';

type Preview = z.infer<typeof amendmentPreviewResult>;

const basePreview: Preview = {
  previewId: '00000000-0000-4000-8000-000000000001',
  expiresAt: '2026-12-06T03:00:00.000Z',
  beforeLine: {
    name: 'iPhone 15',
    variantName: 'Black',
    condition: 'new',
    quantity: 1,
    unitPriceMinor: 50000000,
  },
  afterLine: {
    name: 'iPhone 16',
    variantName: 'Blue',
    condition: 'new',
    quantity: 1,
    unitPriceMinor: 55000000,
  },
  beforeTotalMinor: 50000000,
  afterTotalMinor: 55000000,
  adjustmentMinor: 5000000,
  canRecordMerchantDelta: true,
  canRecordStaffTopUp: false,
  bankEvidence: [],
};

const money = (minor: number) => `₦${(minor / 100).toLocaleString('en-NG')}`;

describe('OrderAmendmentAdjustmentSection', () => {
  it('renders merchant-recorded delta controls for positive balance due', () => {
    const onRecordedMethodChange = vi.fn();
    const onReceiptReferenceChange = vi.fn();

    render(
      <OrderAmendmentAdjustmentSection
        preview={basePreview}
        canRefund={true}
        requiresRecordedDelta={true}
        requiresBankEvidence={false}
        recordedMethod="bank_transfer"
        onRecordedMethodChange={onRecordedMethodChange}
        receiptReference=""
        onReceiptReferenceChange={onReceiptReferenceChange}
        bankEvidenceId=""
        onBankEvidenceChange={vi.fn()}
        money={money}
      />
    );

    expect(
      screen.getByText('Record the ₦50,000 payment received from the customer.')
    ).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Payment received'), {
      target: { value: 'pos' },
    });
    expect(onRecordedMethodChange).toHaveBeenCalledWith('pos');
    fireEvent.change(screen.getByLabelText('Bank transfer reference'), {
      target: { value: 'TX-1001' },
    });
    expect(onReceiptReferenceChange).toHaveBeenCalledWith('TX-1001');
  });

  it('hides recorded delta controls and warns when refund permission is missing', () => {
    render(
      <OrderAmendmentAdjustmentSection
        preview={{ ...basePreview, adjustmentMinor: -2500000 }}
        canRefund={false}
        requiresRecordedDelta={true}
        requiresBankEvidence={false}
        recordedMethod=""
        onRecordedMethodChange={vi.fn()}
        receiptReference=""
        onReceiptReferenceChange={vi.fn()}
        bankEvidenceId=""
        onBankEvidenceChange={vi.fn()}
        money={money}
      />
    );

    expect(screen.queryByLabelText('Refund sent')).not.toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent(
      'A staff member with refund permission must confirm this change.'
    );
  });

  it('renders settlement guidance for bank evidence and unchanged totals', () => {
    const { rerender } = render(
      <OrderAmendmentAdjustmentSection
        preview={{
          ...basePreview,
          canRecordMerchantDelta: false,
          bankEvidence: [
            {
              id: '00000000-0000-4000-8000-000000000002',
              amountMinor: 5000000,
              method: 'bank_transfer',
              occurredAt: '2026-12-05T10:00:00.000Z',
            },
          ],
        }}
        canRefund={true}
        requiresRecordedDelta={false}
        requiresBankEvidence={true}
        recordedMethod=""
        onRecordedMethodChange={vi.fn()}
        receiptReference=""
        onReceiptReferenceChange={vi.fn()}
        bankEvidenceId=""
        onBankEvidenceChange={vi.fn()}
        money={money}
      />
    );

    expect(
      screen.getByText('Select the verified payment of ₦50,000 to confirm.')
    ).toBeInTheDocument();

    rerender(
      <OrderAmendmentAdjustmentSection
        preview={{
          ...basePreview,
          adjustmentMinor: 0,
          canRecordMerchantDelta: false,
        }}
        canRefund={true}
        requiresRecordedDelta={false}
        requiresBankEvidence={false}
        recordedMethod=""
        onRecordedMethodChange={vi.fn()}
        receiptReference=""
        onReceiptReferenceChange={vi.fn()}
        bankEvidenceId=""
        onBankEvidenceChange={vi.fn()}
        money={money}
      />
    );

    expect(
      screen.getByText('The order total is unchanged.')
    ).toBeInTheDocument();
  });
});
