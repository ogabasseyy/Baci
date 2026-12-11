import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { OxygenRuntimeSnapshot } from '@/schemas/oxygen-runtime-view';
import { OxygenGuidedVerification } from './OxygenGuidedVerification';

const kycDone = {
  phone_status: 'DONE' as const,
  bvn_status: 'DONE' as const,
  nin_status: 'DONE' as const,
  selfie_status: 'DONE' as const,
  bank_status: 'NOT_DONE' as const,
  address_status: 'NOT_DONE' as const,
};

const baseSnapshot: OxygenRuntimeSnapshot = {
  workflowId: '60000000-0000-4000-8000-000000000001',
  stage: 'eligibility_required',
  version: 2,
  environment: 'staging',
  executionEnabled: true,
  state: {
    validated: true,
    kyc: kycDone,
  },
  checkoutPhone: '',
  checkoutAddress: {},
  approvalOtpReady: false,
  activationEnabled: false,
  settlementEnabled: false,
};

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

it('persists eligibility poll attempt counts across dialog close and reopen instead of restarting bursts', async () => {
  const submit = vi.fn().mockResolvedValue(true);
  const view = render(
    <OxygenGuidedVerification
      snapshot={baseSnapshot}
      busy={false}
      error=""
      submit={submit}
      enabled
    />
  );

  await act(async () => {
    await vi.advanceTimersByTimeAsync(0);
  });
  expect(submit).toHaveBeenCalledTimes(1);
  expect(submit).toHaveBeenLastCalledWith({ action: 'refresh_eligibility' });

  view.rerender(
    <OxygenGuidedVerification
      snapshot={{ ...baseSnapshot, version: 3 }}
      busy={false}
      error=""
      submit={submit}
      enabled={false}
    />
  );
  view.rerender(
    <OxygenGuidedVerification
      snapshot={{ ...baseSnapshot, version: 3 }}
      busy={false}
      error=""
      submit={submit}
      enabled
    />
  );

  await act(async () => {
    await vi.advanceTimersByTimeAsync(20_000);
  });
  expect(submit).toHaveBeenCalledTimes(2);
  view.rerender(
    <OxygenGuidedVerification
      snapshot={{
        ...baseSnapshot,
        version: 4,
        state: { ...baseSnapshot.state },
      }}
      busy={false}
      error=""
      submit={submit}
      enabled
    />
  );

  await act(async () => {
    await vi.advanceTimersByTimeAsync(20_000);
  });
  expect(submit).toHaveBeenCalledTimes(3);

  // Closing and reopening after exhausting the 3 checks must remain manual.
  view.rerender(
    <OxygenGuidedVerification
      snapshot={{ ...baseSnapshot, version: 5 }}
      busy={false}
      error=""
      submit={submit}
      enabled={false}
    />
  );
  view.rerender(
    <OxygenGuidedVerification
      snapshot={{ ...baseSnapshot, version: 5 }}
      busy={false}
      error=""
      submit={submit}
      enabled
    />
  );
  await act(async () => {
    await vi.advanceTimersByTimeAsync(60_000);
  });
  expect(submit).toHaveBeenCalledTimes(3);
  expect(
    screen.getByRole('button', { name: 'Check for an update' })
  ).toBeVisible();
});

it('does not auto-fire refresh_eligibility when eligibilityStatus is already pending on mount or reopen', async () => {
  const submit = vi.fn().mockResolvedValue(true);
  render(
    <OxygenGuidedVerification
      snapshot={{
        ...baseSnapshot,
        state: { ...baseSnapshot.state, eligibilityStatus: 'pending' },
      }}
      busy={false}
      error=""
      submit={submit}
      enabled
    />
  );

  await act(async () => {
    await vi.advanceTimersByTimeAsync(65_000);
  });
  expect(submit).not.toHaveBeenCalled();
  expect(
    screen.getByRole('button', { name: 'Check for an update' })
  ).toBeVisible();
});

it('runs a single manual refresh_eligibility check without triggering a +20s/+40s auto-poll burst', async () => {
  const submit = vi.fn().mockResolvedValue(true);
  render(
    <OxygenGuidedVerification
      snapshot={{
        ...baseSnapshot,
        state: { ...baseSnapshot.state, eligibilityStatus: 'pending' },
      }}
      busy={false}
      error=""
      submit={submit}
      enabled
    />
  );

  await act(async () => {
    fireEvent.click(
      screen.getByRole('button', { name: 'Check for an update' })
    );
    await Promise.resolve();
  });
  expect(submit).toHaveBeenCalledTimes(1);

  await act(async () => {
    await vi.advanceTimersByTimeAsync(120_000);
  });
  expect(submit).toHaveBeenCalledTimes(1);
});

it('renders non-blocking activity copy instead of a stuck spinner button while eligibility checking is active', () => {
  const submit = vi.fn().mockResolvedValue(true);
  render(
    <OxygenGuidedVerification
      snapshot={{
        ...baseSnapshot,
        state: { ...baseSnapshot.state, eligibilityStatus: 'pending' },
      }}
      busy
      error=""
      submit={submit}
      enabled
    />
  );

  expect(
    screen.getByRole('heading', { name: 'Checking your payment options' })
  ).toBeVisible();
  expect(
    screen.queryByRole('button', { name: /Checking your payment options/i })
  ).toBeNull();
});

it('never auto-fires selfie_link when selfieBlock is existing_bvn', async () => {
  const submit = vi.fn().mockResolvedValue(true);
  render(
    <OxygenGuidedVerification
      snapshot={{
        ...baseSnapshot,
        stage: 'kyc_required',
        selfieBlock: 'existing_bvn',
        state: {
          validated: true,
          kyc: { ...kycDone, selfie_status: 'NOT_DONE' },
        },
      }}
      busy={false}
      error=""
      submit={submit}
      enabled
    />
  );

  await act(async () => {
    await vi.advanceTimersByTimeAsync(30_000);
  });
  expect(submit).not.toHaveBeenCalled();
});

it('evicts retired workflowId attempt state when workflowId changes within one mount', async () => {
  const submit = vi.fn().mockResolvedValue(true);
  const firstWorkflow: OxygenRuntimeSnapshot = {
    ...baseSnapshot,
    state: { ...baseSnapshot.state, eligibilityStatus: 'pending' },
  };
  const secondWorkflow: OxygenRuntimeSnapshot = {
    ...baseSnapshot,
    workflowId: '60000000-0000-4000-8000-000000000002',
    state: { ...baseSnapshot.state },
  };
  const view = render(
    <OxygenGuidedVerification
      snapshot={firstWorkflow}
      busy={false}
      error=""
      submit={submit}
      enabled
    />
  );

  await act(async () => {
    fireEvent.click(
      screen.getByRole('button', { name: 'Check for an update' })
    );
    await Promise.resolve();
  });
  expect(submit).toHaveBeenCalledTimes(1);

  view.rerender(
    <OxygenGuidedVerification
      snapshot={secondWorkflow}
      busy={false}
      error=""
      submit={submit}
      enabled
    />
  );
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0);
  });
  expect(submit).toHaveBeenCalledTimes(2);

  // Returning to the first workflowId does not retain stale attempt counts.
  view.rerender(
    <OxygenGuidedVerification
      snapshot={{
        ...firstWorkflow,
        state: { ...baseSnapshot.state },
      }}
      busy={false}
      error=""
      submit={submit}
      enabled
    />
  );
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0);
  });
  expect(submit).toHaveBeenCalledTimes(3);
});
