import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { oxygenExistingBvnMessage } from '@/lib/payments/oxygen/existing-bvn';
import type { OxygenRuntimeSnapshot } from '@/schemas/oxygen-runtime-view';
import { OxygenWorkflowError } from './OxygenWorkflowError';
import { oxygenBookedSnapshot } from './oxygen-booked-snapshot.test-support';

const kyc = {
  phone_status: 'DONE',
  bvn_status: 'DONE',
  selfie_status: 'DONE',
  nin_status: 'NOT_DONE',
  bank_status: 'NOT_DONE',
  address_status: 'NOT_DONE',
} as const;

const snapshot: OxygenRuntimeSnapshot = {
  workflowId: '60000000-0000-4000-8000-000000000091',
  stage: 'kyc_required',
  version: 12,
  environment: 'staging',
  executionEnabled: true,
  state: {
    validated: true,
    eligibilityStatus: 'failed',
    kyc,
  },
  checkoutPhone: '',
  checkoutAddress: {},
  approvalOtpReady: false,
  activationEnabled: false,
  settlementEnabled: false,
};

it('explains that Oxygen emailed bank-statement linking instructions', () => {
  render(
    <OxygenWorkflowError
      snapshot={snapshot}
      action="refresh_eligibility"
      activeLoan={false}
      error="Oxygen sent bank-statement linking instructions to the applicant’s email. Check your email, then return here to check your payment options. Your application is saved."
      busy={false}
      submit={vi.fn()}
      refresh={vi.fn()}
    />
  );
  expect(
    screen.getByRole('heading', { name: 'Check your email from Oxygen' })
  ).toBeVisible();
  expect(screen.getByRole('alert')).toHaveTextContent(
    'bank-statement linking instructions'
  );
  expect(
    screen.getByRole('button', { name: 'Check payment options again' })
  ).toBeEnabled();
});

it('retries a failed saved-plan offer refresh without changing the booking', () => {
  const submit = vi.fn().mockResolvedValue(false);
  render(
    <OxygenWorkflowError
      snapshot={{
        ...oxygenBookedSnapshot,
        state: {
          ...oxygenBookedSnapshot.state,
          applicationReference: oxygenBookedSnapshot.workflowId,
          validated: true,
          kyc,
        },
      }}
      action="refresh_eligibility"
      activeLoan={false}
      error="unavailable"
      busy={false}
      submit={submit}
      refresh={vi.fn()}
    />
  );
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
  expect(submit).toHaveBeenCalledExactlyOnceWith({
    action: 'refresh_eligibility',
  });
});

it('shows text loading immediately, blocks duplicate clicks and releases recovery after another failure', async () => {
  let finish: (value: boolean) => void = () => {};
  const submit = vi.fn(
    () =>
      new Promise<boolean>((resolve) => {
        finish = resolve;
      })
  );
  const refresh = vi.fn();
  render(
    <OxygenWorkflowError
      snapshot={snapshot}
      action="refresh_eligibility"
      activeLoan={false}
      error="unavailable"
      busy={false}
      submit={submit}
      refresh={refresh}
    />
  );
  const retry = screen.getByRole('button', { name: 'Try again' });
  fireEvent.click(retry);
  fireEvent.click(retry);
  expect(
    screen.getByRole('button', { name: 'Checking your payment options…' })
  ).toBeDisabled();
  expect(submit).toHaveBeenCalledExactlyOnceWith({
    action: 'refresh_eligibility',
  });
  expect(refresh).not.toHaveBeenCalled();
  await act(async () => finish(false));
  await waitFor(() =>
    expect(screen.getByRole('button', { name: 'Try again' })).toBeEnabled()
  );
  expect(screen.getByRole('alert')).toHaveTextContent(
    'Your details and verification are saved.'
  );
  expect(submit).toHaveBeenCalledTimes(1);
});

it.each([
  [
    'uncertain pending command',
    {
      pending: {
        action: 'book',
        status: 'indeterminate',
        idempotencyKey: snapshot.workflowId,
      },
    },
  ],
  [
    'queued command',
    {
      pending: {
        action: 'refresh_eligibility',
        status: 'queued',
        idempotencyKey: snapshot.workflowId,
      },
    },
  ],
  ['disabled execution', { executionEnabled: false }],
  [
    'existing booking',
    { state: { ...snapshot.state, bookingReference: snapshot.workflowId } },
  ],
  [
    'incomplete selfie',
    {
      state: {
        ...snapshot.state,
        kyc: { ...kyc, selfie_status: 'NOT_DONE' },
      },
    },
  ],
  ['confirmed eligibility', { state: { ...snapshot.state, eligible: true } }],
] satisfies [
  string,
  Partial<OxygenRuntimeSnapshot>,
][])('uses status-only recovery for %s', async (_name, changes) => {
  const submit = vi.fn();
  const refresh = vi.fn().mockResolvedValue(undefined);
  render(
    <OxygenWorkflowError
      snapshot={{ ...snapshot, ...changes }}
      action="refresh_eligibility"
      activeLoan={false}
      error="unavailable"
      busy={false}
      submit={submit}
      refresh={refresh}
    />
  );
  expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Check for an update' }));
  await waitFor(() => expect(refresh).toHaveBeenCalledOnce());
  expect(submit).not.toHaveBeenCalled();
});

it('renders terminal existing-BVN guidance without selfie retry or status update buttons', () => {
  const submit = vi.fn();
  const refresh = vi.fn();
  const onChooseAnotherPaymentMethod = vi.fn();
  render(
    <OxygenWorkflowError
      snapshot={{
        ...snapshot,
        stage: 'kyc_required',
        selfieBlock: 'existing_bvn',
      }}
      action="selfie_link"
      safeSelfieRetry={false}
      activeLoan={false}
      existingBvn
      error={oxygenExistingBvnMessage}
      merchantSlug="shop"
      busy={false}
      submit={submit}
      refresh={refresh}
      onChooseAnotherPaymentMethod={onChooseAnotherPaymentMethod}
    />
  );

  expect(screen.getByRole('alert')).toHaveTextContent(oxygenExistingBvnMessage);
  expect(
    screen.queryByRole('button', { name: 'Try selfie verification again' })
  ).toBeNull();
  expect(
    screen.queryByRole('button', { name: 'Check for an update' })
  ).toBeNull();
  expect(screen.getByRole('link', { name: 'Contact support' })).toHaveAttribute(
    'href',
    '/shop/contact'
  );
  fireEvent.click(
    screen.getByRole('button', { name: 'Choose another payment method' })
  );
  expect(onChooseAnotherPaymentMethod).toHaveBeenCalledTimes(1);
  expect(submit).not.toHaveBeenCalled();
  expect(refresh).not.toHaveBeenCalled();
});
