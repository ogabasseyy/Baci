import { act, renderHook } from '@testing-library/react';
import type { AmendmentPreview } from '@/lib/paid-order-amendment-api';
import { usePaidOrderAmendmentPayment } from './usePaidOrderAmendmentPayment';

const evidenceId = 'f6ebc384-680e-4e0f-adeb-b3172d3c77ea';

function preview(overrides: Partial<AmendmentPreview> = {}): AmendmentPreview {
  return {
    previewId: '60c32596-860d-47e3-a828-d4c9381149c9',
    beforeLine: { name: 'Phone A', unitPriceMinor: 10000, quantity: 1 },
    afterLine: { name: 'Phone B', unitPriceMinor: 12000, quantity: 1 },
    beforeTotalMinor: 10000,
    afterTotalMinor: 12000,
    adjustmentMinor: 2000,
    ...overrides,
  };
}

describe('usePaidOrderAmendmentPayment', () => {
  it('does not require a tender when there is no positive adjustment', () => {
    const { result, rerender } = renderHook(
      ({ value }: { value: AmendmentPreview | null }) =>
        usePaidOrderAmendmentPayment(value),
      { initialProps: { value: null as AmendmentPreview | null } }
    );

    expect(result.current.paymentReady).toBe(true);
    expect(result.current.paymentFields).toEqual({});

    rerender({ value: preview({ adjustmentMinor: 0 }) });
    expect(result.current.paymentReady).toBe(true);
  });

  it('requires bank evidence and serializes its id for a positive adjustment', () => {
    const { result } = renderHook(() =>
      usePaidOrderAmendmentPayment(preview({ bankEvidence: [] }))
    );

    expect(result.current.paymentReady).toBe(false);
    act(() => result.current.selectEvidence(evidenceId));

    expect(result.current.paymentReady).toBe(true);
    expect(result.current.paymentFields).toEqual({
      bankEvidenceId: evidenceId,
    });
  });

  it('allows a standard positive adjustment without an evidence-backed payment', () => {
    const { result } = renderHook(() =>
      usePaidOrderAmendmentPayment(preview({ bankEvidence: undefined }))
    );

    expect(result.current.paymentReady).toBe(true);
    expect(result.current.paymentFields).toEqual({});
  });

  it('allows an enabled cash top-up and clears a prior evidence selection', () => {
    const { result } = renderHook(() =>
      usePaidOrderAmendmentPayment(
        preview({ canRecordStaffTopUp: true, bankEvidence: undefined })
      )
    );

    act(() => result.current.selectEvidence(evidenceId));
    act(() => result.current.selectStaffMethod('cash'));

    expect(result.current.evidenceId).toBe('');
    expect(result.current.paymentReady).toBe(true);
    expect(result.current.paymentFields).toEqual({
      staffTopUp: { method: 'cash' },
    });
  });

  it('validates POS references and serializes only a valid reference', () => {
    const { result } = renderHook(() =>
      usePaidOrderAmendmentPayment(
        preview({ canRecordStaffTopUp: true, bankEvidence: undefined })
      )
    );

    act(() => result.current.selectStaffMethod('pos'));
    act(() => result.current.setReceiptReference('POS1234'));
    expect(result.current.paymentReady).toBe(false);
    expect(result.current.paymentFields).toEqual({});

    act(() => result.current.setReceiptReference('POS12345'));
    expect(result.current.paymentReady).toBe(true);
    expect(result.current.paymentFields).toEqual({
      staffTopUp: { method: 'pos', receiptReference: 'POS12345' },
    });
  });

  it.each([
    { adjustmentMinor: 2000, method: 'cash', expected: { method: 'cash' } },
    {
      adjustmentMinor: 2000,
      method: 'bank_transfer',
      expected: { method: 'bank_transfer', receiptReference: 'BANK12345' },
    },
    {
      adjustmentMinor: -2000,
      method: 'pos',
      expected: { method: 'pos', receiptReference: 'POS12345' },
    },
  ] as const)('records a $method difference of $adjustmentMinor', ({
    adjustmentMinor,
    method,
    expected,
  }) => {
    const { result } = renderHook(() =>
      usePaidOrderAmendmentPayment(
        preview({ adjustmentMinor, canRecordMerchantDelta: true })
      )
    );

    expect(result.current.paymentReady).toBe(false);
    act(() => result.current.selectStaffMethod(method));
    if ('receiptReference' in expected) {
      act(() => result.current.setReceiptReference('INVALID'));
      expect(result.current.paymentReady).toBe(false);
      expect(result.current.paymentFields).toEqual({});

      act(() =>
        result.current.setReceiptReference(` ${expected.receiptReference} `)
      );
    }
    expect(result.current.paymentReady).toBe(true);
    expect(result.current.paymentFields).toEqual({ recordedDelta: expected });

    act(() => result.current.reset());
    expect(result.current.paymentReady).toBe(false);
    expect(result.current.paymentFields).toEqual({});
    expect(result.current.receiptReference).toBe('');
  });

  it('clears tender state when switching to evidence and on reset', () => {
    const { result } = renderHook(() =>
      usePaidOrderAmendmentPayment(
        preview({ canRecordStaffTopUp: true, bankEvidence: [] })
      )
    );

    act(() => result.current.selectStaffMethod('pos'));
    act(() => result.current.setReceiptReference('POS12345'));
    act(() => result.current.selectEvidence(evidenceId));

    expect(result.current.staffMethod).toBeNull();
    expect(result.current.receiptReference).toBe('');
    expect(result.current.paymentFields).toEqual({
      bankEvidenceId: evidenceId,
    });

    act(() => result.current.reset());
    expect(result.current.paymentReady).toBe(false);
    expect(result.current.paymentFields).toEqual({});
  });
});
