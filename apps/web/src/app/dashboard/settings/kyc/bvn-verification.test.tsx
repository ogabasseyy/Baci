import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockFetchWithCsrf = vi.fn();
const mockToast = vi.fn();
vi.mock('@/lib/api-client', () => ({
  fetchWithCsrf: (...args: unknown[]) => mockFetchWithCsrf(...args),
}));
vi.mock('@/hooks/use-toast', () => ({
  useToast: () => ({ toast: mockToast }),
}));

import { BvnVerification } from './bvn-verification';

const baseProps = {
  merchantId: '11111111-1111-4111-8111-111111111111',
  verified: false,
  prefillBvn: null,
  prefillFirstName: null,
  prefillLastName: null,
  prefillDateOfBirth: null,
  prefillPhone: null,
  onVerified: vi.fn(),
};

describe('BvnVerification', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('shows verified alert when verified=true', () => {
    // Arrange & Act
    render(<BvnVerification {...baseProps} verified={true} />);

    // Assert
    expect(screen.getByText('Verified')).toBeInTheDocument();
    expect(screen.getByText('Your BVN has been verified.')).toBeInTheDocument();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
  });

  it('renders form fields including middle name and mobile number when verified=false', () => {
    // Arrange & Act
    render(<BvnVerification {...baseProps} />);

    // Assert
    expect(screen.getByLabelText(/bvn/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/first name/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/middle name/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/last name/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/date of birth/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/mobile number/i)).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: /verify bvn/i })
    ).toBeInTheDocument();
  });

  it('pre-fills form from props', () => {
    // Arrange
    const props = {
      ...baseProps,
      prefillBvn: '22345678901',
      prefillFirstName: 'John',
      prefillLastName: 'Smith',
      prefillDateOfBirth: '1985-12-01',
      prefillPhone: '08012345678',
    };

    // Act
    render(<BvnVerification {...props} />);

    // Assert
    expect(screen.getByLabelText(/bvn/i)).toHaveValue('22345678901');
    expect(screen.getByLabelText(/first name/i)).toHaveValue('John');
    expect(screen.getByLabelText(/last name/i)).toHaveValue('Smith');
    expect(screen.getByLabelText(/date of birth/i)).toHaveValue('1985-12-01');
    expect(screen.getByLabelText(/mobile number/i)).toHaveValue('08012345678');
  });

  it('submits the authorized merchant ID with the BVN verification payload', async () => {
    const user = userEvent.setup();
    mockFetchWithCsrf.mockResolvedValue({
      ok: true,
      status: 200,
      json: () => Promise.resolve({ verified: false }),
    });
    render(
      <BvnVerification
        {...baseProps}
        prefillBvn="22345678901"
        prefillDateOfBirth="1985-12-01"
        prefillFirstName="John"
        prefillLastName="Smith"
        prefillPhone="08012345678"
      />
    );

    await user.click(screen.getByRole('button', { name: /verify bvn/i }));

    await waitFor(() => expect(mockFetchWithCsrf).toHaveBeenCalledOnce());
    const [, request] = mockFetchWithCsrf.mock.calls[0] as [
      string,
      { body: string },
    ];
    expect(JSON.parse(request.body)).toMatchObject({
      merchantId: baseProps.merchantId,
      bvn: '22345678901',
    });
  });

  it('submits middle name when entered', async () => {
    const user = userEvent.setup();
    mockFetchWithCsrf.mockResolvedValue({
      ok: true,
      status: 200,
      json: () => Promise.resolve({ verified: true }),
    });
    render(
      <BvnVerification
        {...baseProps}
        prefillBvn="22345678901"
        prefillDateOfBirth="1985-12-01"
        prefillFirstName="John"
        prefillLastName="Smith"
        prefillPhone="08012345678"
      />
    );

    await user.type(screen.getByLabelText(/middle name/i), 'Emeka');
    await user.click(screen.getByRole('button', { name: /verify bvn/i }));

    await waitFor(() => expect(mockFetchWithCsrf).toHaveBeenCalledOnce());
    const [, request] = mockFetchWithCsrf.mock.calls[0] as [
      string,
      { body: string },
    ];
    expect(JSON.parse(request.body)).toMatchObject({
      middleName: 'Emeka',
    });
  });

  it('shows specific inline mismatch guidance for name and multi-field mismatches', async () => {
    const user = userEvent.setup();
    mockFetchWithCsrf
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: () =>
          Promise.resolve({ verified: false, mismatchFields: ['name'] }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: () =>
          Promise.resolve({
            verified: false,
            mismatchFields: ['name', 'mobile_number'],
          }),
      });

    render(
      <BvnVerification
        {...baseProps}
        prefillBvn="22345678901"
        prefillDateOfBirth="1985-12-01"
        prefillFirstName="John"
        prefillLastName="Smith"
        prefillPhone="08012345678"
      />
    );

    await user.click(screen.getByRole('button', { name: /verify bvn/i }));

    expect(
      await screen.findByText(
        "Your name doesn't match BVN records. Include your middle name if it appears on your BVN."
      )
    ).toBeInTheDocument();

    await user.type(screen.getByLabelText(/middle name/i), 'Emeka');
    await user.click(screen.getByRole('button', { name: /verify bvn/i }));

    expect(
      await screen.findByText(
        "Your name and mobile number don't match BVN records. Double-check your BVN details (including middle name and BVN-linked phone) before trying again."
      )
    ).toBeInTheDocument();
  });

  it('blocks identical resubmission after a failed check until a field is edited', async () => {
    const user = userEvent.setup();
    mockFetchWithCsrf.mockResolvedValue({
      ok: true,
      status: 200,
      json: () =>
        Promise.resolve({ verified: false, mismatchFields: ['name'] }),
    });
    render(
      <BvnVerification
        {...baseProps}
        prefillBvn="22345678901"
        prefillDateOfBirth="1985-12-01"
        prefillFirstName="John"
        prefillLastName="Smith"
        prefillPhone="08012345678"
      />
    );

    const submitButton = screen.getByRole('button', { name: /verify bvn/i });
    await user.click(submitButton);
    await waitFor(() => expect(mockFetchWithCsrf).toHaveBeenCalledTimes(1));

    await user.click(submitButton);
    expect(mockFetchWithCsrf).toHaveBeenCalledTimes(1);
    expect(mockToast).toHaveBeenLastCalledWith(
      expect.objectContaining({
        variant: 'destructive',
        description: 'Update the mismatched details before trying again.',
      })
    );

    await user.type(screen.getByLabelText(/middle name/i), 'Emeka');
    await user.click(submitButton);
    await waitFor(() => expect(mockFetchWithCsrf).toHaveBeenCalledTimes(2));
  });

  it('clears the displayed mismatch alert when editing a field', async () => {
    const user = userEvent.setup();
    mockFetchWithCsrf.mockResolvedValue({
      ok: true,
      status: 200,
      json: () =>
        Promise.resolve({ verified: false, mismatchFields: ['name'] }),
    });
    render(
      <BvnVerification
        {...baseProps}
        prefillBvn="22345678901"
        prefillDateOfBirth="1985-12-01"
        prefillFirstName="John"
        prefillLastName="Smith"
        prefillPhone="08012345678"
      />
    );

    await user.click(screen.getByRole('button', { name: /verify bvn/i }));
    const mismatchText =
      "Your name doesn't match BVN records. Include your middle name if it appears on your BVN.";
    expect(await screen.findByText(mismatchText)).toBeInTheDocument();

    await user.type(screen.getByLabelText(/middle name/i), 'Emeka');
    expect(screen.queryByText(mismatchText)).not.toBeInTheDocument();
  });

  it('keeps unreadable HTTP 200 JSON responses retryable without recording a failed signature', async () => {
    const user = userEvent.setup();
    mockFetchWithCsrf
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: () => Promise.reject(new SyntaxError('Unexpected end of JSON')),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: () => Promise.resolve({ verified: true }),
      });

    render(
      <BvnVerification
        {...baseProps}
        prefillBvn="22345678901"
        prefillDateOfBirth="1985-12-01"
        prefillFirstName="John"
        prefillLastName="Smith"
        prefillPhone="08012345678"
      />
    );

    const submitButton = screen.getByRole('button', { name: /verify bvn/i });
    await user.click(submitButton);
    await waitFor(() => expect(mockFetchWithCsrf).toHaveBeenCalledTimes(1));
    expect(mockToast).toHaveBeenLastCalledWith(
      expect.objectContaining({
        variant: 'destructive',
        description: 'Network error. Please try again.',
      })
    );

    await user.click(submitButton);
    await waitFor(() => expect(mockFetchWithCsrf).toHaveBeenCalledTimes(2));
  });
});
