import { render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import type { OxygenRuntimeSnapshot } from '@/schemas/oxygen-runtime-view';
import { OxygenGuidedVerification } from './OxygenGuidedVerification';
import { OxygenSelfieConfirmedContext } from './OxygenPaymentSurfaceContext';

const base: OxygenRuntimeSnapshot = {
  workflowId: '60000000-0000-4000-8000-000000000001',
  stage: 'eligibility_required',
  version: 2,
  environment: 'staging',
  executionEnabled: true,
  state: { validated: true },
  approvalOtpReady: false,
  checkoutPhone: '',
  checkoutAddress: {},
  activationEnabled: false,
  settlementEnabled: false,
};
const kyc = {
  bvn_status: 'DONE',
  nin_status: 'DONE',
  bank_status: 'DONE',
  phone_status: 'DONE',
  selfie_status: 'NOT_DONE',
  address_status: 'NOT_DONE',
} as const;

it('does not show a running-check spinner after a failed check', () => {
  render(
    <OxygenGuidedVerification
      snapshot={base}
      busy={false}
      error="Unable to confirm"
      submit={vi.fn()}
    />
  );
  expect(screen.queryByRole('status')).toBeNull();
});

it('prepares the selfie before eligibility while selfie verification is missing', async () => {
  const submit = vi.fn().mockResolvedValue(true);
  render(
    <OxygenGuidedVerification
      snapshot={{ ...base, state: { validated: true, kyc } }}
      busy={false}
      error=""
      submit={submit}
    />
  );
  await waitFor(() =>
    expect(submit).toHaveBeenCalledWith({ action: 'selfie_link' })
  );
  expect(submit).not.toHaveBeenCalledWith({ action: 'refresh_eligibility' });
});

it('does not start background checks while the application popup is closed', async () => {
  const submit = vi.fn().mockResolvedValue(true);
  const view = render(
    <OxygenGuidedVerification
      snapshot={base}
      busy={false}
      error=""
      submit={submit}
      enabled={false}
    />
  );
  await new Promise((resolve) => setTimeout(resolve, 10));
  expect(submit).not.toHaveBeenCalled();
  view.rerender(
    <OxygenGuidedVerification
      snapshot={base}
      busy={false}
      error=""
      submit={submit}
      enabled
    />
  );
  await waitFor(() =>
    expect(submit).toHaveBeenCalledWith({ action: 'refresh_kyc' })
  );
});

it('shows a recoverable service error and retries only eligibility once on click', async () => {
  const submit = vi.fn(() => new Promise<boolean>(() => {}));
  render(
    <OxygenGuidedVerification
      snapshot={{
        ...base,
        state: {
          validated: true,
          kyc: { ...kyc, selfie_status: 'DONE' },
          eligibilityStatus: 'failed',
        },
      }}
      busy={false}
      error=""
      submit={submit}
    />
  );
  expect(
    screen.getByRole('heading', {
      name: 'We couldn’t finish checking your payment options',
    })
  ).toBeVisible();
  expect(screen.queryByText(/under review/i)).toBeNull();
  expect(screen.queryByText(/No installment plan/)).toBeNull();
  expect(screen.getByText(/Oxygen couldn’t complete the check/i)).toBeVisible();
  expect(screen.getByText(/contact support for help/i)).toBeVisible();
  expect(submit).not.toHaveBeenCalled();
  const retry = screen.getByRole('button', { name: 'Try again' });
  retry.click();
  retry.click();
  await waitFor(() => expect(submit).toHaveBeenCalledTimes(1));
  expect(submit).toHaveBeenCalledWith({ action: 'refresh_eligibility' });
});

it('explains the financial-details mismatch and asks the customer to check with their bank', () => {
  const submit = vi.fn();
  render(
    <OxygenGuidedVerification
      snapshot={{
        ...base,
        state: {
          validated: true,
          kyc: { ...kyc, selfie_status: 'DONE' },
          eligibilityStatus: 'failed',
          eligibilityFailureReason: 'financial_details_mismatch',
        },
      }}
      busy={false}
      error=""
      submit={submit}
    />
  );
  expect(
    screen.getByText(/Oxygen says your financial details do not match/i)
  ).toBeVisible();
  expect(screen.getByText(/contact your bank/i)).toBeVisible();
  expect(screen.getByRole('button', { name: 'Try again' })).toBeVisible();
  expect(screen.queryByText(/taking longer than expected/i)).toBeNull();
  expect(submit).not.toHaveBeenCalled();
});

it('shows identity loading after phone verification without claiming payment options are ready', () => {
  render(
    <OxygenGuidedVerification snapshot={base} busy error="" submit={vi.fn()} />
  );
  expect(
    screen.getByRole('heading', { name: 'Checking your BVN' })
  ).toBeVisible();
  expect(
    screen.queryByText(
      'We’re checking your available payment options with Oxygen.'
    )
  ).toBeNull();
});

it('keeps a confirmed selfie return in loading while the saved KYC snapshot catches up', () => {
  const submit = vi.fn();
  render(
    <OxygenSelfieConfirmedContext.Provider value={base.workflowId}>
      <OxygenGuidedVerification
        snapshot={{
          ...base,
          stage: 'kyc_required',
          state: {
            validated: true,
            kyc,
            selfieUrl: 'https://verify.example/selfie',
          },
        }}
        busy
        error=""
        submit={submit}
      />
    </OxygenSelfieConfirmedContext.Provider>
  );
  expect(
    screen.getByRole('heading', { name: 'Confirming your identity' })
  ).toBeVisible();
  expect(
    screen.queryByRole('link', { name: 'Continue to selfie verification' })
  ).toBeNull();
  expect(screen.queryByRole('button')).toBeNull();
  expect(submit).not.toHaveBeenCalled();
});

it('shows the reported statement review while eligibility is pending', () => {
  render(
    <OxygenGuidedVerification
      snapshot={{
        ...base,
        state: {
          ...base.state,
          kyc: { ...kyc, selfie_status: 'DONE' },
          eligibilityStatus: 'pending',
          eligibilityProgress: 'bank_statement',
        },
      }}
      busy
      error=""
      submit={vi.fn()}
    />
  );
  expect(
    screen.getByRole('heading', {
      name: 'Oxygen is checking your bank statement',
    })
  ).toBeVisible();
});

it('guides the customer to check email and spam/junk for bank-statement linking when eligibility is pending with bank_status NOT_DONE', async () => {
  vi.useFakeTimers();
  try {
    const submit = vi.fn().mockResolvedValue(true);
    const pendingBankSnapshot: OxygenRuntimeSnapshot = {
      ...base,
      state: {
        ...base.state,
        kyc: { ...kyc, selfie_status: 'DONE', bank_status: 'NOT_DONE' },
        eligibilityStatus: 'pending',
      },
    };
    const view = render(
      <OxygenGuidedVerification
        snapshot={pendingBankSnapshot}
        busy={false}
        error=""
        submit={submit}
      />
    );
    expect(
      screen.getByRole('heading', { name: 'Check your email from Oxygen' })
    ).toBeVisible();
    expect(screen.getByText(/spam or junk/i)).toBeVisible();
    expect(
      screen.getByText(/bank-statement linking instructions/i)
    ).toBeVisible();
    await vi.advanceTimersByTimeAsync(0);
    expect(submit).toHaveBeenCalledTimes(1);
    for (let i = 0; i < 2; i += 1) {
      view.rerender(
        <OxygenGuidedVerification
          snapshot={{
            ...pendingBankSnapshot,
            version: pendingBankSnapshot.version + i + 1,
            state: { ...pendingBankSnapshot.state },
          }}
          busy={false}
          error=""
          submit={submit}
        />
      );
      await vi.advanceTimersByTimeAsync(20_000);
    }
    view.rerender(
      <OxygenGuidedVerification
        snapshot={{
          ...pendingBankSnapshot,
          version: pendingBankSnapshot.version + 3,
          state: { ...pendingBankSnapshot.state },
        }}
        busy={false}
        error=""
        submit={submit}
      />
    );
    expect(submit).toHaveBeenCalledTimes(3);
    expect(
      screen.getByRole('heading', { name: 'Check your email from Oxygen' })
    ).toBeVisible();
    expect(screen.getByText(/spam or junk/i)).toBeVisible();
    expect(
      screen.getByRole('button', { name: 'Check for an update' })
    ).toBeVisible();
    expect(screen.queryByText('This is taking a little longer')).toBeNull();
  } finally {
    vi.useRealTimers();
  }
});

it('preserves specific eligibilityProgress labels even when bank_status is NOT_DONE', () => {
  render(
    <OxygenGuidedVerification
      snapshot={{
        ...base,
        state: {
          ...base.state,
          kyc: { ...kyc, selfie_status: 'DONE', bank_status: 'NOT_DONE' },
          eligibilityStatus: 'pending',
          eligibilityProgress: 'bank_statement',
        },
      }}
      busy={false}
      error=""
      submit={vi.fn()}
    />
  );
  expect(
    screen.getByRole('heading', {
      name: 'Oxygen is checking your bank statement',
    })
  ).toBeVisible();
});

it('defers competing refresh_kyc on mount and still polls after 20s if selfie_status remains PROCESSING', async () => {
  vi.useFakeTimers();
  try {
    const submit = vi.fn().mockResolvedValue(true);
    render(
      <OxygenSelfieConfirmedContext.Provider value={base.workflowId}>
        <OxygenGuidedVerification
          snapshot={{
            ...base,
            stage: 'kyc_required',
            state: {
              validated: true,
              kyc: { ...kyc, selfie_status: 'PROCESSING' },
              selfieUrl: 'https://verify.example/selfie',
            },
          }}
          busy={false}
          error=""
          submit={submit}
        />
      </OxygenSelfieConfirmedContext.Provider>
    );
    await vi.advanceTimersByTimeAsync(1_000);
    expect(submit).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(19_000);
    expect(submit).toHaveBeenCalledExactlyOnceWith({ action: 'refresh_kyc' });
  } finally {
    vi.useRealTimers();
  }
});

it('defers initial refresh_kyc by 20s when selfie is confirmed before kyc snapshot arrives', async () => {
  vi.useFakeTimers();
  try {
    const submit = vi.fn().mockResolvedValue(true);
    render(
      <OxygenSelfieConfirmedContext.Provider value={base.workflowId}>
        <OxygenGuidedVerification
          snapshot={base}
          busy={false}
          error=""
          submit={submit}
        />
      </OxygenSelfieConfirmedContext.Provider>
    );
    await vi.advanceTimersByTimeAsync(1_000);
    expect(submit).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(19_000);
    expect(submit).toHaveBeenCalledExactlyOnceWith({ action: 'refresh_kyc' });
  } finally {
    vi.useRealTimers();
  }
});
