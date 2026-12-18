import { oxygenBankNameUpdate } from '@baci/shared/oxygen';
import { act, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import type { OxygenRuntimeSnapshot } from '@/schemas/oxygen-runtime-view';
import { OxygenGuidedVerification } from './OxygenGuidedVerification';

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

it('avoids assuming email delivery for bank-statement linking when eligibility becomes pending with bank_status NOT_DONE', async () => {
  vi.useFakeTimers();
  try {
    const submit = vi.fn().mockResolvedValue(true);
    const initialBankSnapshot: OxygenRuntimeSnapshot = {
      ...base,
      state: {
        ...base.state,
        kyc: { ...kyc, selfie_status: 'DONE', bank_status: 'NOT_DONE' },
        eligibilityStatus: undefined,
      },
    };
    const pendingBankSnapshot: OxygenRuntimeSnapshot = {
      ...base,
      version: base.version + 1,
      state: {
        ...base.state,
        kyc: { ...kyc, selfie_status: 'DONE', bank_status: 'NOT_DONE' },
        eligibilityStatus: 'pending',
      },
    };
    const view = render(
      <OxygenGuidedVerification
        snapshot={initialBankSnapshot}
        busy={false}
        error=""
        submit={submit}
      />
    );
    await vi.advanceTimersByTimeAsync(0);
    expect(submit).toHaveBeenCalledTimes(1);
    view.rerender(
      <OxygenGuidedVerification
        snapshot={pendingBankSnapshot}
        busy={false}
        error=""
        submit={submit}
      />
    );
    expect(
      screen.getByRole('heading', { name: 'Bank confirmation is pending' })
    ).toBeVisible();
    expect(screen.queryByText(/spam or junk/i)).toBeNull();
    expect(
      screen.queryByText(/bank-statement linking instructions/i)
    ).toBeNull();
    for (let i = 0; i < 2; i += 1) {
      await vi.advanceTimersByTimeAsync(20_000);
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
    }
    expect(submit).toHaveBeenCalledTimes(3);
    expect(
      screen.getByRole('heading', { name: 'Bank confirmation is pending' })
    ).toBeVisible();
    expect(screen.queryByText(/spam or junk/i)).toBeNull();
    expect(
      screen.getByRole('button', { name: 'Check for an update' })
    ).toBeVisible();
    expect(screen.queryByText('This is taking a little longer')).toBeNull();

    submit.mockClear();
    view.unmount();
    render(
      <OxygenGuidedVerification
        snapshot={pendingBankSnapshot}
        busy={false}
        error=""
        submit={submit}
      />
    );
    await vi.advanceTimersByTimeAsync(60_000);
    expect(submit).not.toHaveBeenCalled();
    expect(
      screen.getByRole('button', { name: 'Check for an update' })
    ).toBeVisible();
  } finally {
    vi.useRealTimers();
  }
});

it('preserves specific eligibilityProgress labels and shows unconfirmed statement guidance when bank_status is NOT_DONE', () => {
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
  expect(
    screen.getByText(/bank statement is not confirmed yet/i)
  ).toBeVisible();
  expect(screen.queryByText(/spam or junk/i)).toBeNull();
});

it('restores actionable guidance for a saved failed check with no decision or explanation', () => {
  const submit = vi.fn();
  render(
    <OxygenGuidedVerification
      snapshot={{
        ...base,
        state: {
          validated: true,
          kyc: { ...kyc, selfie_status: 'DONE', bank_status: 'NOT_DONE' },
          eligibilityStatus: 'failed',
        },
      }}
      busy={false}
      error=""
      submit={submit}
    />
  );
  expect(screen.getByText(/bank account.*not.*confirmed/i)).toBeVisible();
  expect(screen.queryByText(/email/i)).toBeNull();
  expect(submit).not.toHaveBeenCalled();
});
it('offers a payment exit instead of retrying a rejected bank', () => {
  const change = vi.fn();
  render(
    <OxygenGuidedVerification
      snapshot={{
        ...base,
        state: {
          ...base.state,
          eligibilityStatus: 'failed',
          eligibilityFailureExplanation: 'Retry with another bank details',
        },
      }}
      busy={false}
      error=""
      submit={vi.fn()}
      onChooseAnotherPaymentMethod={change}
    />
  );
  expect(screen.queryByText('Try again')).toBeNull();
  screen.getByText('Choose another payment method').click();
  expect(change).toHaveBeenCalledOnce();
});
it('compares complete name tokens and keeps known surname-first ordering', () => {
  expect(oxygenBankNameUpdate('Ada', 'Okoro', 'OKORO ADA CHI')).toBeNull();
  expect(oxygenBankNameUpdate('Ad', 'Okoro', 'OKORO ADA CHI')).toEqual({
    first_name: 'ADA',
    last_name: 'OKORO',
  });
  expect(oxygenBankNameUpdate('Ada', 'Okoro', 'Ada')).toBeNull();
});
it('keeps the eligibility retry in progress without a second manual action', async () => {
  vi.useFakeTimers();
  try {
    render(
      <OxygenGuidedVerification
        snapshot={{
          ...base,
          state: {
            ...base.state,
            kyc: { ...kyc, selfie_status: 'DONE', bank_status: 'NOT_DONE' },
          },
        }}
        busy
        error=""
        submit={vi.fn()}
      />
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(40000);
    });
    expect(screen.getByText(/still checking your bank details/)).toBeVisible();
    expect(screen.queryByText('Try again')).toBeNull();
  } finally {
    vi.useRealTimers();
  }
});
