import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { SavedAddress } from '@/contexts/customer-auth-context';
import { OgabasseyV2AddressBook } from './address-book';

const addresses: SavedAddress[] = [
  {
    id: 'addr-1',
    label: 'Home',
    full_name: 'Ada Lovelace',
    phone: '+2348000000000',
    address: '12 Example Street',
    city: 'Lagos',
    state: 'Lagos',
    country: 'Nigeria',
    postal_code: '100001',
    is_default: false,
  },
  {
    id: 'addr-2',
    label: 'Office',
    full_name: 'Ada Lovelace',
    phone: '+2348111111111',
    address: '8 Business Avenue',
    city: 'Abuja',
    state: 'FCT',
    country: 'Nigeria',
    postal_code: '900001',
    is_default: true,
  },
];

describe('OgabasseyV2AddressBook', () => {
  it('renders the empty state and routes its add action through onAdd', () => {
    const onAdd = vi.fn();

    render(
      <OgabasseyV2AddressBook
        addresses={[]}
        onAdd={onAdd}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        onSetDefault={vi.fn()}
      />
    );

    expect(screen.getByText('No Addresses Found')).toBeInTheDocument();
    expect(
      screen.getByText("You haven't added any shipping addresses yet.")
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /set as default/i })
    ).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /add address/i }));

    expect(onAdd).toHaveBeenCalledTimes(1);
  });

  it('keeps action controls reachable by keyboard and gives them accessible names', () => {
    render(
      <OgabasseyV2AddressBook
        addresses={addresses}
        onAdd={vi.fn()}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        onSetDefault={vi.fn()}
      />
    );

    const editButton = screen.getByRole('button', {
      name: 'Edit Home address',
    });
    const deleteButton = screen.getByRole('button', {
      name: 'Remove Home address',
    });

    expect(editButton).toHaveAttribute('title', 'Edit Home address');
    expect(deleteButton).toHaveAttribute('title', 'Remove Home address');

    editButton.focus();

    expect(document.activeElement).toBe(editButton);
  });

  it('calls onAdd and onSetDefault from their visible actions', () => {
    const onAdd = vi.fn();
    const onSetDefault = vi.fn();

    render(
      <OgabasseyV2AddressBook
        addresses={addresses}
        onAdd={onAdd}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        onSetDefault={onSetDefault}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: /add address/i }));
    fireEvent.click(screen.getByRole('button', { name: /set as default/i }));

    expect(onAdd).toHaveBeenCalledTimes(1);
    expect(onSetDefault).toHaveBeenCalledWith('addr-1');
  });

  it('calls onEdit and onDelete with the expected address payloads', () => {
    const onEdit = vi.fn();
    const onDelete = vi.fn();

    render(
      <OgabasseyV2AddressBook
        addresses={addresses}
        onAdd={vi.fn()}
        onEdit={onEdit}
        onDelete={onDelete}
        onSetDefault={vi.fn()}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: 'Edit Home address' }));
    fireEvent.click(
      screen.getByRole('button', { name: 'Remove Home address' })
    );

    expect(onEdit).toHaveBeenCalledWith(addresses[0]);
    expect(onDelete).toHaveBeenCalledWith('addr-1');
  });
});
