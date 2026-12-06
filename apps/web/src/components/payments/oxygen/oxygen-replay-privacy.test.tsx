// What a checkout recording may carry from the Oxygen application. Values here
// are synthetic; see replay-exposure.test-support for the recorder's rules.
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OtpVerificationField } from '@/components/ui/otp-verification/OtpVerificationField';
import {
  findReplayExposures,
  isMarkedReplayBlocked,
} from '@/lib/posthog/replay-exposure.test-support';

const api = vi.hoisted(() => ({ fetch: vi.fn() }));
vi.mock('@/lib/api-client', () => ({ fetchWithCsrf: api.fetch }));

import { OxygenBankFields } from './OxygenBankFields';
import { OxygenBirthDateField } from './OxygenBirthDateField';
import { OxygenContactFields } from './OxygenContactFields';
import { OxygenEmploymentFields } from './OxygenEmploymentFields';
import { OxygenHostedSelfie } from './OxygenHostedSelfie';
import { OxygenPhoneHandoff } from './OxygenPhoneHandoff';
import { OxygenResidentialFields } from './OxygenResidentialFields';
import { OxygenSignature } from './OxygenSignature';
import { OxygenVerificationForms } from './OxygenVerificationForms';
import { installOxygenOtpTestEnvironment } from './oxygen-otp-test-environment.test-support';

const workflowId = '60000000-0000-4000-8000-000000000001';

function expectAllMarked(selector: string) {
  const elements = [...document.body.querySelectorAll(selector)];
  expect(elements.length).toBeGreaterThan(0);
  expect(elements.filter((element) => !isMarkedReplayBlocked(element))).toEqual(
    []
  );
}

beforeEach(() => {
  HTMLElement.prototype.scrollIntoView = vi.fn();
  HTMLElement.prototype.hasPointerCapture = vi.fn(() => false);
  HTMLElement.prototype.releasePointerCapture = vi.fn();
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
});

afterEach(() => {
  vi.restoreAllMocks();
  api.fetch.mockReset();
});

// input-otp never cancels its 0/10/50 ms selection timers. This runs them while
// the DOM still exists, unmounts, and fails the test if any timer is left. Keep
// it after the hooks above so its cleanup runs first, with the mocks in place.
installOxygenOtpTestEnvironment();

describe('Oxygen application in a checkout recording', () => {
  it('keeps the chat-prefilled name and email hidden fields out', () => {
    render(
      <OxygenContactFields
        prefill={{
          first_name: 'SecretFirst',
          last_name: 'SecretLast',
          email: 'secret@leak.test',
        }}
        defaults={{ middle_name: 'SecretMiddle' }}
        fromConversation
      />
    );

    expect(
      findReplayExposures(document.body, [
        'SecretFirst',
        'SecretLast',
        'SecretMiddle',
        'secret@leak.test',
      ])
    ).toEqual([]);
    expectAllMarked('input[type="hidden"]');
  });

  it('keeps the salary hidden field out', () => {
    render(<OxygenEmploymentFields defaults={{ salary_amount: '734519' }} />);

    expect(findReplayExposures(document.body, ['734519'])).toEqual([]);
    expectAllMarked('input[type="hidden"]');
  });

  it('keeps the date of birth and its calendar out', () => {
    render(<OxygenBirthDateField defaultValue="1987-02-10" />);
    fireEvent.click(screen.getByLabelText('Date of birth'));

    expect(
      screen.getByRole('combobox', { name: 'Birth year' })
    ).toBeInTheDocument();
    expect(
      findReplayExposures(document.body, ['1987-02', 'February 10th, 1987'])
    ).toEqual([]);
    expectAllMarked('input[type="hidden"]');
  });

  it('keeps the chosen bank out, including its logo and list marker', async () => {
    api.fetch.mockImplementation(async () =>
      Response.json({ banks: [{ name: 'Secret Bank', code: '058' }] })
    );
    render(<OxygenBankFields workflowId={workflowId} busy={false} />);
    await waitFor(() => expect(screen.getByLabelText('Bank')).toBeEnabled());
    fireEvent.keyDown(screen.getByLabelText('Bank'), { key: 'Enter' });
    fireEvent.click(await screen.findByRole('option', { name: 'Secret Bank' }));

    expect(findReplayExposures(document.body, ['Secret Bank'])).toEqual([]);
    expectAllMarked('input[type="hidden"]');
    expectAllMarked('img');

    fireEvent.keyDown(screen.getByLabelText('Bank'), { key: 'Enter' });
    await screen.findByRole('option', { name: 'Secret Bank' });
    expectAllMarked('[role="option"]');
  });

  it('keeps the phone handoff QR out', async () => {
    api.fetch.mockResolvedValue(
      Response.json({
        qr: 'data:image/png;base64,SecretHandoffQr',
        expiresAt: Date.now() + 300_000,
      })
    );
    render(<OxygenPhoneHandoff workflowId={workflowId} onBack={vi.fn()} />);
    const qr = await screen.findByRole('img');

    expect(findReplayExposures(document.body, ['SecretHandoffQr'])).toEqual([]);
    expect(isMarkedReplayBlocked(qr)).toBe(true);
  });

  it('keeps the hosted selfie link out', () => {
    api.fetch.mockResolvedValue(Response.json({}));
    const origin = 'https://selfie.example';
    render(
      <OxygenHostedSelfie
        url={`${origin}/?token=SecretSelfieToken`}
        selfieOrigins={[origin]}
        workflowId={workflowId}
        onClose={vi.fn()}
      />
    );
    const link = screen.getByRole('link', { name: 'Open camera in a new tab' });

    expect(findReplayExposures(document.body, ['SecretSelfieToken'])).toEqual(
      []
    );
    expect(isMarkedReplayBlocked(link)).toBe(true);
  });

  it('keeps the signature pad and signature file out', () => {
    render(<OxygenSignature disabled={false} onChange={vi.fn()} />);
    expectAllMarked('canvas');

    fireEvent.click(screen.getByRole('button', { name: /upload/i }));
    expectAllMarked('input[type="file"]');
  });

  it('keeps proof-of-address and loan-offer file names out', () => {
    render(
      <>
        <OxygenResidentialFields file={null} onFile={vi.fn()} />
        <OxygenVerificationForms
          stage="approval_required"
          address={{}}
          approvalOtpReady
          busy={false}
          submit={vi.fn()}
        />
      </>
    );

    expectAllMarked('input[type="file"]');
  });

  it('records a typed one-time code only through masked fields', () => {
    render(
      <OtpVerificationField
        label="Verification code"
        value="770119"
        onChange={vi.fn()}
      />
    );

    expect(findReplayExposures(document.body, ['770119'])).toEqual([]);
  });
});
