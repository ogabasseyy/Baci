/** @vitest-environment jsdom */
import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { OxygenBookingAddress } from './OxygenBookingAddress';

vi.mock('@/components/address-autocomplete', () => ({
  AddressAutocomplete: () => <input aria-label="Address search" />,
}));

it('asks for a separate home address for pickup before continuing', () => {
  const onConfirm = vi.fn();
  render(
    <OxygenBookingAddress
      address={{}}
      pickup
      disabled={false}
      onConfirm={onConfirm}
    />
  );
  expect(screen.getByText(/still collect your order/i)).toBeTruthy();
  expect(
    screen.queryByRole('button', { name: 'Use this as my home address' })
  ).toBeNull();
  fireEvent.click(
    screen.getByRole('button', { name: 'Enter address manually' })
  );
  for (const [label, value] of Object.entries({
    'Street address': 'Olumo Street',
    'City / town': 'Ikeja',
    State: 'Lagos',
    'House / flat number': '12',
    'Local government area (LGA)': 'Ikeja',
  })) {
    fireEvent.change(screen.getByLabelText(label), { target: { value } });
  }
  fireEvent.submit(
    screen.getByRole('form', { name: 'Home address for Oxygen' })
  );
  expect(onConfirm).toHaveBeenCalledWith(
    expect.objectContaining({
      street: 'Olumo Street',
      house_number: '12',
    })
  );
});

it('lets delivery customers confirm their address without entering it again', () => {
  const onConfirm = vi.fn();
  render(
    <OxygenBookingAddress
      address={{
        street: '12 Olumo Street',
        city: 'Ikeja',
        state: 'Lagos',
        lga: 'Ikeja',
        house_number: '12',
      }}
      pickup={false}
      disabled={false}
      onConfirm={onConfirm}
    />
  );
  fireEvent.click(
    screen.getByRole('button', { name: 'Use this as my home address' })
  );
  expect(onConfirm).toHaveBeenCalledWith(
    expect.objectContaining({ street: '12 Olumo Street', city: 'Ikeja' })
  );
  expect(screen.queryByLabelText('Proof of address')).toBeNull();
  fireEvent.click(
    screen.getByRole('button', { name: 'Use a different address' })
  );
  fireEvent.click(
    screen.getByRole('button', { name: 'Enter address manually' })
  );
  expect(screen.getByLabelText('Street address')).toHaveValue('');
  expect(screen.getByLabelText('House / flat number')).toHaveValue('');
});

it('asks only for missing details when the delivery address is incomplete', () => {
  render(
    <OxygenBookingAddress
      address={{ street: 'Example Road', city: 'Ikeja', state: 'Lagos' }}
      pickup={false}
      disabled={false}
      onConfirm={vi.fn()}
    />
  );
  expect(
    screen.queryByRole('button', { name: 'Use this as my home address' })
  ).toBeNull();
  expect(screen.getByLabelText('House / flat number')).toBeVisible();
  expect(screen.getByLabelText('Local government area (LGA)')).toBeVisible();
});
