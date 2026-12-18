import type { OxygenBookingHomeAddress } from '@baci/shared/oxygen';
import { useState } from 'react';
import { OxygenBookingAddressStep } from './OxygenBookingAddressStep';
import type { OxygenFields } from './oxygen-form-utils';

type DispatchBooking = (address: OxygenBookingHomeAddress) => void;

export function useOxygenBookingAddress(
  scope: string,
  version: number,
  disabled: boolean,
  prefill: OxygenFields | undefined
) {
  const [confirmed, setConfirmed] = useState<{
    scope: string;
    address: OxygenBookingHomeAddress;
  }>();
  const [request, setRequest] = useState<{
    scope: string;
    version: number;
    dispatch: DispatchBooking;
  }>();
  const address = confirmed?.scope === scope ? confirmed.address : undefined;
  const active =
    request?.scope === scope && request.version === version ? request : null;
  return {
    address,
    run(dispatch: DispatchBooking) {
      if (disabled) return;
      if (address) dispatch(address);
      else setRequest({ scope, version, dispatch });
    },
    prompt: active ? (
      <OxygenBookingAddressStep
        key={scope}
        prefill={prefill}
        disabled={disabled}
        onBack={() => setRequest(undefined)}
        onConfirm={(value) => {
          setConfirmed({ scope, address: value });
          setRequest(undefined);
          active.dispatch(value);
        }}
      />
    ) : null,
  };
}
