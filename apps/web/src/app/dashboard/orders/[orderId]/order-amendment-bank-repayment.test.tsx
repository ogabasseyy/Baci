import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { workspaceSchema } from '@/schemas/order-amendment';
import { OrderAmendmentBankRepayment } from './order-amendment-bank-repayment';

it('offers only bank transfers for repayment from a verified cancellation', () => {
  const entry = {
    amountMinor: 500_000,
    occurredAt: '2026-11-23T06:00:00Z',
    status: null,
    transactionId: null,
  };
  const workspace = workspaceSchema.parse({
    canStart: false,
    canEdit: true,
    canRefund: true,
    isVerifiedFunding: true,
    verifiedCancellationPending: true,
    customer: null,
    summary: null,
    events: [],
    refunds: [],
    bankEvidence: [
      {
        ...entry,
        id: 'a6bc20fe-fae1-4439-a228-e7317a31a1cb',
        method: 'bank_transfer',
      },
      { ...entry, id: '42bd8acc-2396-4be1-9c6e-ef95c35e55f7', method: 'pos' },
      {
        ...entry,
        id: '2fdf5fd3-a24d-49de-9cf2-9208363d4653',
        method: 'bank_transfer',
        status: 'top_up',
        transactionId: '9d165858-13b4-47d7-a4eb-38f97bb6c182',
      },
    ],
  });
  render(
    <OrderAmendmentBankRepayment
      workspace={workspace}
      currency="NGN"
      cancelled={false}
      submit={vi.fn()}
    />
  );
  expect(
    screen.getAllByRole('button', { name: /Prepare bank repayment/ })
  ).toHaveLength(1);
});

it('offers an allocated top-up only through the ordinary cancelled-order flow', () => {
  const workspace = workspaceSchema.parse({
    canStart: false,
    canEdit: true,
    canRefund: true,
    isVerifiedFunding: false,
    customer: null,
    summary: null,
    events: [],
    refunds: [],
    bankEvidence: [
      {
        id: 'a6bc20fe-fae1-4439-a228-e7317a31a1cb',
        amountMinor: 500_000,
        occurredAt: '2026-11-23T06:00:00Z',
        status: 'top_up',
        transactionId: '9d165858-13b4-47d7-a4eb-38f97bb6c182',
        method: 'bank_transfer',
      },
    ],
  });
  render(
    <OrderAmendmentBankRepayment
      workspace={workspace}
      currency="NGN"
      cancelled
      submit={vi.fn()}
    />
  );
  expect(
    screen.getByRole('button', { name: /Prepare bank repayment/ })
  ).toBeInTheDocument();
});

it('requires a UUID before submitting outgoing refund evidence', () => {
  const submit = vi.fn();
  const workspace = workspaceSchema.parse({
    canStart: false,
    canEdit: true,
    canRefund: true,
    isVerifiedFunding: true,
    customer: null,
    summary: null,
    events: [
      {
        id: 1,
        type: 'offline_disbursement_claimed',
        createdAt: '2026-11-23T06:00:00Z',
        details: { claimId: 'claim-1' },
      },
    ],
    refunds: [],
    bankEvidence: [],
  });
  render(
    <OrderAmendmentBankRepayment
      workspace={workspace}
      currency="NGN"
      cancelled={false}
      submit={submit}
    />
  );
  const input = screen.getByLabelText('Verified outgoing bank evidence ID');
  const button = screen.getByRole('button', { name: 'Verify bank repayment' });
  fireEvent.change(input, { target: { value: 'malformed' } });
  expect(button).toBeDisabled();
  fireEvent.change(input, {
    target: { value: '9d165858-13b4-47d7-a4eb-38f97bb6c182' },
  });
  expect(button).toBeEnabled();
  fireEvent.click(button);
  expect(submit).toHaveBeenCalledWith({
    action: 'record_offline_refund',
    claimId: 'claim-1',
    evidenceId: '9d165858-13b4-47d7-a4eb-38f97bb6c182',
  });
});

it('selects the newest open repayment claim by event time', () => {
  const submit = vi.fn();
  const workspace = workspaceSchema.parse({
    canStart: false,
    canEdit: true,
    canRefund: true,
    isVerifiedFunding: true,
    customer: null,
    summary: null,
    events: [
      {
        id: 1,
        type: 'offline_disbursement_claimed',
        createdAt: '2026-11-23T12:00:00Z',
        details: { claimId: 'newer-claim' },
      },
      {
        id: 2,
        type: 'offline_disbursement_claimed',
        createdAt: '2026-11-23T11:00:00Z',
        details: { claimId: 'older-claim' },
      },
    ],
    refunds: [],
    bankEvidence: [],
  });
  render(
    <OrderAmendmentBankRepayment
      workspace={workspace}
      currency="NGN"
      cancelled={false}
      submit={submit}
    />
  );
  fireEvent.change(
    screen.getByLabelText('Verified outgoing bank evidence ID'),
    {
      target: { value: '9d165858-13b4-47d7-a4eb-38f97bb6c182' },
    }
  );
  fireEvent.click(
    screen.getByRole('button', { name: 'Verify bank repayment' })
  );
  expect(submit).toHaveBeenCalledWith({
    action: 'record_offline_refund',
    claimId: 'newer-claim',
    evidenceId: '9d165858-13b4-47d7-a4eb-38f97bb6c182',
  });
});

it('clears outgoing evidence when a refreshed workspace exposes another claim', () => {
  const submit = vi.fn();
  const firstClaim = workspaceSchema.parse({
    canStart: false,
    canEdit: true,
    canRefund: true,
    isVerifiedFunding: true,
    customer: null,
    summary: null,
    events: [
      {
        id: 1,
        type: 'offline_disbursement_claimed',
        createdAt: '2026-11-23T12:00:00Z',
        details: { claimId: 'claim-1' },
      },
    ],
    refunds: [],
    bankEvidence: [],
  });
  const { rerender } = render(
    <OrderAmendmentBankRepayment
      workspace={firstClaim}
      currency="NGN"
      cancelled={false}
      submit={submit}
    />
  );
  const evidenceId = '9d165858-13b4-47d7-a4eb-38f97bb6c182';
  fireEvent.change(
    screen.getByLabelText('Verified outgoing bank evidence ID'),
    {
      target: { value: evidenceId },
    }
  );
  expect(
    screen.getByRole('button', { name: 'Verify bank repayment' })
  ).toBeEnabled();

  const nextClaim = workspaceSchema.parse({
    ...firstClaim,
    events: [
      ...firstClaim.events,
      {
        id: 2,
        type: 'offline_disbursement_verified',
        createdAt: '2026-11-23T13:00:00Z',
        details: { claimId: 'claim-1' },
      },
      {
        id: 3,
        type: 'offline_disbursement_claimed',
        createdAt: '2026-11-23T14:00:00Z',
        details: { claimId: 'claim-2' },
      },
    ],
  });
  rerender(
    <OrderAmendmentBankRepayment
      workspace={nextClaim}
      currency="NGN"
      cancelled={false}
      submit={submit}
    />
  );
  expect(
    screen.getByLabelText('Verified outgoing bank evidence ID')
  ).toHaveValue('');
  expect(
    screen.getByRole('button', { name: 'Verify bank repayment' })
  ).toBeDisabled();

  fireEvent.change(
    screen.getByLabelText('Verified outgoing bank evidence ID'),
    {
      target: { value: '42bd8acc-2396-4be1-9c6e-ef95c35e55f7' },
    }
  );
  fireEvent.click(
    screen.getByRole('button', { name: 'Verify bank repayment' })
  );
  expect(submit).toHaveBeenCalledWith({
    action: 'record_offline_refund',
    claimId: 'claim-2',
    evidenceId: '42bd8acc-2396-4be1-9c6e-ef95c35e55f7',
  });
});
