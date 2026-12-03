'use client';

import { useState } from 'react';
import { OxygenResidentialFields } from './OxygenResidentialFields';
import { oxygenButtonClass } from './oxygen-checkout-styles';
import {
  type ResidentialAddress,
  residentialAddress,
  residentialKeys,
} from './oxygen-residential-address';

export function OxygenBookingAddress({
  address,
  pickup,
  disabled,
  onConfirm,
}: {
  address: Record<string, string>;
  pickup: boolean;
  disabled: boolean;
  onConfirm: (address: ResidentialAddress) => void;
}) {
  const canReuse =
    !pickup && Boolean(address.street && address.city && address.state);
  const [different, setDifferent] = useState(false);
  const [error, setError] = useState('');
  if (canReuse && !different)
    return (
      <section aria-label="Home address for Oxygen" className="space-y-3">
        <h3 className="font-bold">Confirm your home address</h3>
        <p>
          {[address.house_number, address.street, address.city, address.state]
            .filter(Boolean)
            .join(', ')}
        </p>
        <button
          type="button"
          className={oxygenButtonClass}
          disabled={disabled}
          onClick={() => onConfirm(residentialAddress(address))}
        >
          Use this as my home address
        </button>
        <button
          type="button"
          className="min-h-11 px-3 text-sm font-semibold text-store-primary"
          disabled={disabled}
          onClick={() => setDifferent(true)}
        >
          Use a different address
        </button>
      </section>
    );

  return (
    <form
      aria-label="Home address for Oxygen"
      className="space-y-3"
      onSubmit={(event) => {
        event.preventDefault();
        if (disabled) return;
        const values = new FormData(event.currentTarget);
        const entered = residentialAddress(
          Object.fromEntries(
            residentialKeys.map((key) => [
              key,
              String(values.get(`home_${key}`) ?? '').trim(),
            ])
          )
        );
        if (
          values.get('home_search_pending') === '1' ||
          !entered.street ||
          !entered.city ||
          !entered.state ||
          !entered.house_number ||
          !entered.lga
        ) {
          setError('Select or enter your full home address to continue.');
          return;
        }
        onConfirm(entered);
      }}
    >
      {pickup && (
        <p>
          You’ll still collect your order at your collection point. Enter your
          home address for Oxygen.
        </p>
      )}
      <OxygenResidentialFields collectProof={false} disabled={disabled} />
      {error && <p role="alert">{error}</p>}
      <button type="submit" className={oxygenButtonClass} disabled={disabled}>
        Continue to payment plan
      </button>
      {canReuse && (
        <button
          type="button"
          disabled={disabled}
          onClick={() => {
            setError('');
            setDifferent(false);
          }}
        >
          Back to delivery address
        </button>
      )}
    </form>
  );
}
