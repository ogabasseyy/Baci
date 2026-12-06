import { render, screen } from '@testing-library/react';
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
