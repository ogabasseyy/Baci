import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { SavedAddress } from '@/contexts/customer-auth-context';
import { AddressDialog } from './address-dialog';

type AddressFields = Omit<SavedAddress, 'id'>;

const emptyFormData: AddressFields = {
  label: 'Home',
  full_name: 'Ada Lovelace',
  phone: '+2348000000000',
  address: '10 Marina Road',
  city: 'Lagos',
  state: 'Lagos',
  postal_code: '100001',
  country: 'Nigeria',
  is_default: false,
};

describe('AddressDialog', () => {
  it('renders add mode headings and populates form inputs', () => {
    render(
      <AddressDialog
        open
        editing={false}
        isSaving={false}
        formData={emptyFormData}
        setFormData={vi.fn()}
        onOpenChange={vi.fn()}
        onSave={vi.fn()}
      />
    );

    expect(
      screen.getByRole('heading', { name: 'Add New Address' })
    ).toBeInTheDocument();
    expect(
      screen.getByText('Enter your shipping address details')
    ).toBeInTheDocument();
    expect(screen.getByLabelText('Full Name')).toHaveValue('Ada Lovelace');
    expect(screen.getByLabelText('City')).toHaveValue('Lagos');
    expect(
      screen.getByRole('checkbox', {
        name: 'Set as default shipping address',
      })
    ).not.toBeChecked();
  });

  it('renders edit mode headings and updates form fields via setFormData', () => {
    const setFormData = vi.fn();

    render(
      <AddressDialog
        open
        editing
        isSaving={false}
        formData={emptyFormData}
        setFormData={setFormData}
        onOpenChange={vi.fn()}
        onSave={vi.fn()}
      />
    );

    expect(
      screen.getByRole('heading', { name: 'Edit Address' })
    ).toBeInTheDocument();
    expect(
      screen.getByText('Update your shipping address details')
    ).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Label (optional)'), {
      target: { value: 'Office' },
    });
    expect(setFormData).toHaveBeenCalledWith({
      ...emptyFormData,
      label: 'Office',
    });

    fireEvent.click(
      screen.getByRole('checkbox', {
        name: 'Set as default shipping address',
      })
    );
    expect(setFormData).toHaveBeenCalledWith({
      ...emptyFormData,
      is_default: true,
    });
  });

  it('invokes onSave on form submission and onOpenChange(false) on Cancel', () => {
    const onSave = vi.fn();
    const onOpenChange = vi.fn();

    render(
      <AddressDialog
        open
        editing={false}
        isSaving={false}
        formData={emptyFormData}
        setFormData={vi.fn()}
        onOpenChange={onOpenChange}
        onSave={onSave}
      />
    );

    fireEvent.submit(
      screen.getByLabelText('Full Name').closest('form') as HTMLFormElement
    );
    expect(onSave).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('disables actions and shows Saving… label while saving', () => {
    render(
      <AddressDialog
        open
        editing
        isSaving
        formData={emptyFormData}
        setFormData={vi.fn()}
        onOpenChange={vi.fn()}
        onSave={vi.fn()}
      />
    );

    expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled();
    expect(screen.getByRole('button', { name: /Saving…/ })).toBeDisabled();
  });
});
