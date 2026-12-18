// The chat can open the Oxygen application over a recorded checkout page, as a
// one-question-at-a-time form. Values here are synthetic.
import { render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { findReplayExposures } from '@/lib/posthog/replay-exposure.test-support';

const api = vi.hoisted(() => ({ fetch: vi.fn() }));
vi.mock('@/lib/api-client', () => ({ fetchWithCsrf: api.fetch }));

import { CustomerFormFields } from './OxygenCustomerFormFields';
import { installOxygenOtpTestEnvironment } from './oxygen-otp-test-environment.test-support';

const secrets = [
  'SecretFirst',
  'SecretLast',
  'SecretMiddle',
  'secret@leak.test',
  '22912345678',
  '33912345678',
  '1987-02',
  '10/02/1987',
  '0123456789',
  'Secret Bank',
  '734519',
  'SecretEmployer',
  'SecretState',
  'SecretCity',
  'SecretStreet',
  'SecretLandmark',
];

afterEach(() => {
  api.fetch.mockReset();
});

// Fails the test if the form leaves a timer running after it unmounts. Keep it
// after the hook above so its cleanup runs first, with the mock in place.
installOxygenOtpTestEnvironment();

describe('chat Oxygen application in a checkout recording', () => {
  it.each([
    0, 1, 2,
  ] as const)('carries no answer or contact detail on step %i', async (step) => {
    api.fetch.mockImplementation(async () =>
      Response.json({
        banks: [{ name: 'Secret Bank', code: '058' }],
        accountName: 'SecretFirst SecretLast',
      })
    );

    render(
      <CustomerFormFields
        conversational
        workflowId="60000000-0000-4000-8000-000000000001"
        busy={false}
        phone="08030000000"
        submit={vi.fn()}
        prefill={{
          first_name: 'SecretFirst',
          last_name: 'SecretLast',
          email: 'secret@leak.test',
        }}
        initialDraft={{
          step,
          fields: {
            middle_name: 'SecretMiddle',
            bvn: '22912345678',
            nin: '33912345678',
            date_of_birth: '1987-02-10',
            bank_code: '058',
            account_number: '0123456789',
            employment_status: 'employed',
            name_of_employer: 'SecretEmployer',
            salary_amount: '734519',
            home_state: 'SecretState',
            home_city: 'SecretCity',
            home_street: 'SecretStreet',
            home_landmark: 'SecretLandmark',
          },
        }}
        saveDraft={vi.fn()}
        flushDraft={vi.fn(async () => true)}
        saveBlocked={false}
      />
    );
    // The saved bank only appears once the bank list has loaded.
    await waitFor(() => expect(screen.getByLabelText('Bank')).toBeEnabled());

    expect(
      screen.getByRole('form', { name: 'Oxygen customer details' })
    ).toBeInTheDocument();
    expect(findReplayExposures(document.body, secrets)).toEqual([]);
  });
});
