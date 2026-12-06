import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import {
  ShipmentFlowGiglMethod,
  type ShipmentFlowGiglShipping,
} from './ShipmentFlowGiglMethod';

vi.mock('./ShipmentFlowGiglPanel', () => ({
  ShipmentFlowGiglPanel: ({
    missingFields,
    onEditAddress,
    onRefreshQuote,
    onEnterAddressManually,
  }: {
    missingFields: string[];
    onEditAddress?: () => void;
    onRefreshQuote?: () => void;
    onEnterAddressManually?: () => void;
  }) => (
    <>
      <output aria-label="Address fields">{missingFields.join(', ')}</output>
      {onEditAddress ? (
        <button type="button" onClick={onEditAddress}>
          Edit
        </button>
      ) : null}
      {onRefreshQuote ? (
        <button type="button" onClick={onRefreshQuote}>
          Refresh
        </button>
      ) : null}
      {onEnterAddressManually ? (
        <button type="button" onClick={onEnterAddressManually}>
          Enter delivery address manually
        </button>
      ) : null}
    </>
  ),
}));

function fixture() {
  return {
    addressDraft: { address: 'Plot 14' },
    canEditPreviewAddress: true,
    beginAddressEdit: vi.fn(),
    quote: { id: 'quote-1' },
    missingFields: [],
    requestQuote: vi.fn(),
    state: 'ready',
  } as unknown as ShipmentFlowGiglShipping;
}

describe('ShipmentFlowGiglMethod', () => {
  it('defers an edit until selection succeeds and the selected mode renders', () => {
    const shipping = fixture();
    function SelectableMethod() {
      const [selected, setSelected] = useState(false);
      return (
        <ShipmentFlowGiglMethod
          shipping={
            selected ? shipping : { ...shipping, beginAddressEdit: undefined }
          }
          selected={selected}
          onSelect={() => {
            setSelected(true);
            return true;
          }}
        />
      );
    }
    render(<SelectableMethod />);
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    expect(shipping.beginAddressEdit).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
    expect(shipping.requestQuote).toHaveBeenCalledOnce();
  });

  it.each([
    false,
    true,
  ])('discards an edit when selection does not commit (%s)', (accepted) => {
    const shipping = fixture();
    const onSelect = vi.fn(() => accepted);
    const { rerender } = render(
      <ShipmentFlowGiglMethod
        shipping={shipping}
        selected={false}
        onSelect={onSelect}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    rerender(
      <ShipmentFlowGiglMethod
        shipping={shipping}
        selected
        onSelect={onSelect}
      />
    );
    expect(shipping.beginAddressEdit).not.toHaveBeenCalled();
  });

  it('keeps the quote bound when there is a booking charge to recover', () => {
    const shipping = {
      ...fixture(),
      refreshSavedAddressQuote: vi.fn(),
      wallet: {
        availableBalance: 0,
        canBook: true,
        shortfall: 0,
        boundChargeRecovery: true,
      },
    };
    render(
      <ShipmentFlowGiglMethod
        shipping={shipping}
        selected
        onSelect={() => true}
      />
    );
    expect(screen.queryByRole('button', { name: 'Refresh' })).toBeNull();
  });

  it('lets staff enter the address while the saved destination loads', () => {
    const shipping = { ...fixture(), waitingForSavedAddress: true };
    render(
      <ShipmentFlowGiglMethod
        shipping={shipping}
        selected
        onSelect={() => true}
      />
    );

    fireEvent.click(
      screen.getByRole('button', { name: 'Enter delivery address manually' })
    );
    expect(shipping.beginAddressEdit).toHaveBeenCalledOnce();
  });

  it('keeps fields mounted during a quote request from the address editor', () => {
    render(
      <ShipmentFlowGiglMethod
        shipping={{
          ...fixture(),
          isEditingAddress: true,
          missingFields: ['address', 'city'],
          state: 'loading',
        }}
        selected
        onSelect={() => true}
      />
    );
    expect(screen.getByLabelText('Address fields').textContent).toBe(
      'address, city'
    );
  });

  it('hides edit and manual entry affordances when selection is disabled', () => {
    const shipping = {
      ...fixture(),
      canEditPreviewAddress: true,
      waitingForSavedAddress: true,
    };
    render(
      <ShipmentFlowGiglMethod
        selectionDisabled
        shipping={shipping}
        selected={false}
        onSelect={() => true}
      />
    );
    expect(screen.queryByRole('button', { name: 'Edit' })).toBeNull();
    expect(
      screen.queryByRole('button', { name: 'Enter delivery address manually' })
    ).toBeNull();
  });

  it('hides quote refresh while the address editor is open', () => {
    render(
      <ShipmentFlowGiglMethod
        shipping={{ ...fixture(), isEditingAddress: true }}
        selected
        onSelect={() => true}
      />
    );
    expect(screen.queryByRole('button', { name: 'Refresh' })).toBeNull();
  });

  it.each([
    'funding',
    'funding_pending',
    'polling',
    'idle',
    'missing_address',
    'error',
  ] as const)('hides quote refresh while state is %s', (state) => {
    render(
      <ShipmentFlowGiglMethod
        shipping={{ ...fixture(), state }}
        selected
        onSelect={() => true}
      />
    );
    expect(screen.queryByRole('button', { name: 'Refresh' })).toBeNull();
  });

  it('keeps quote refresh mounted while loading when a quote is present, and hides it when absent', () => {
    const withQuote = render(
      <ShipmentFlowGiglMethod
        shipping={{ ...fixture(), state: 'loading' }}
        selected
        onSelect={() => true}
      />
    );
    expect(screen.getByRole('button', { name: 'Refresh' })).toBeDefined();
    withQuote.unmount();

    render(
      <ShipmentFlowGiglMethod
        shipping={{ ...fixture(), quote: null, state: 'loading' }}
        selected
        onSelect={() => true}
      />
    );
    expect(screen.queryByRole('button', { name: 'Refresh' })).toBeNull();
  });

  it('keeps saved-address preview refresh enabled when missing_address, and hides it when funding_pending', () => {
    const refreshSavedAddressQuote = vi.fn();
    const preview = render(
      <ShipmentFlowGiglMethod
        shipping={{
          ...fixture(),
          refreshSavedAddressQuote,
          state: 'missing_address',
        }}
        selected
        onSelect={() => true}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
    expect(refreshSavedAddressQuote).toHaveBeenCalledOnce();
    preview.unmount();

    render(
      <ShipmentFlowGiglMethod
        shipping={{
          ...fixture(),
          refreshSavedAddressQuote,
          state: 'funding_pending',
        }}
        selected
        onSelect={() => true}
      />
    );
    expect(screen.queryByRole('button', { name: 'Refresh' })).toBeNull();
  });
});
