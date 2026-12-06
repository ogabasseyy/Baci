'use client';

import { useContext, useState } from 'react';
import { OxygenBookingAddress } from './OxygenBookingAddress';
import { OxygenBookingHomeContext } from './oxygen-booking-home-context';
import type { ResidentialAddress } from './oxygen-residential-address';

/** Ask again on a reopened checkout before creating or resuming another quote. */
export function useOxygenAddressAction(workflowId: string | undefined) {
  const [address, confirm] = useContext(OxygenBookingHomeContext);
  const [pending, setPending] =
    useState<(address: ResidentialAddress) => void>();
  return {
    run(action: (address: ResidentialAddress) => void) {
      if (!workflowId) return;
      if (address) action(address);
      else setPending((current: typeof pending) => current ?? action);
    },
    prompt:
      workflowId && pending ? (
        <div className="space-y-4">
          <OxygenBookingAddress
            workflowId={workflowId}
            disabled={false}
            onConfirm={(value) => {
              confirm(value);
              setPending(undefined);
              pending(value);
            }}
          />
          <button
            type="button"
            className="min-h-11 text-sm font-semibold"
            onClick={() => setPending(undefined)}
          >
            Back to payment plans
          </button>
        </div>
      ) : null,
  };
}
