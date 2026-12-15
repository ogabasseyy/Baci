import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ConfirmInsuranceFormFields } from './confirm-insurance-form-fields';

vi.mock('@/components/ui/file-uploader', () => ({
  FileUploader: () => <div data-testid="file-uploader" />,
}));

describe('ConfirmInsuranceFormFields', () => {
  it('invokes deferred activation callback and forwards device KYC field updates', () => {
    const onDeferToCustomerActivation = vi.fn();
    const onImeiChange = vi.fn();
    const onSerialNumberChange = vi.fn();
    const onGenderChange = vi.fn();
    const onDateOfBirthChange = vi.fn();

    render(
      <ConfirmInsuranceFormFields
        loading={false}
        imei=""
        serialNumber=""
        gender=""
        dateOfBirth=""
        maxDateOfBirth="2026-12-13"
        deviceColor=""
        onDeferToCustomerActivation={onDeferToCustomerActivation}
        onImeiChange={onImeiChange}
        onSerialNumberChange={onSerialNumberChange}
        onGenderChange={onGenderChange}
        onDateOfBirthChange={onDateOfBirthChange}
        onDeviceColorChange={vi.fn()}
        onAboutFilesSelected={vi.fn()}
      />
    );

    fireEvent.click(
      screen.getByRole('button', {
        name: /confirm order \(customer activates after delivery\)/i,
      })
    );
    expect(onDeferToCustomerActivation).toHaveBeenCalledTimes(1);

    fireEvent.change(screen.getByLabelText(/imei number/i), {
      target: { value: '351234567890123' },
    });
    expect(onImeiChange).toHaveBeenCalledWith('351234567890123');

    fireEvent.change(screen.getByLabelText(/serial number/i), {
      target: { value: 'SN-123' },
    });
    expect(onSerialNumberChange).toHaveBeenCalledWith('SN-123');

    fireEvent.change(screen.getByLabelText(/gender/i), {
      target: { value: 'Female' },
    });
    expect(onGenderChange).toHaveBeenCalledWith('Female');

    fireEvent.change(screen.getByLabelText(/date of birth/i), {
      target: { value: '1998-05-10' },
    });
    expect(onDateOfBirthChange).toHaveBeenCalledWith('1998-05-10');
  });
});
